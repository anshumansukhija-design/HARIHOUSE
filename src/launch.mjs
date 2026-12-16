import {fail,maxParcelWeightBatch,missingParcelWeightSql,publishedDeliveryVariantFromSql,publishedParcelWeightSql,reviewParcelWeightBatch,types} from './catalogue.mjs';
import {launchChecklistPath,launchGaps,launchPreparationPath,launchPreparationProgress} from './launch-preparation.mjs';
import {publishedStockCounts} from './inventory.mjs';
import {deliveryState} from './delivery.mjs';
import {makeReview,readReview} from './stock-review.mjs';
import {policyReviewSummary} from './policies.mjs';
import {sitemapReadiness} from './sitemap.mjs';
import {batchStartPath} from './batch-packed.mjs';
import {dispatchQueuePath,labels,recordedOrderProgress,requestStatus} from './orders.mjs';
import {csvCell} from './csv.mjs';
import {escapeHtml as h} from '../public/html.mjs';

function snapshot(db,{origin,smtpCapturePort,customerOtpEnabled}){
 const catalogue=db.prepare(`SELECT (SELECT count(*) FROM public_variants) AS variants,
   (SELECT count(*) FROM listings WHERE status='draft' OR published_version IS NOT NULL) AS drafts,
   (SELECT count(*) FROM public_variants v WHERE NOT EXISTS(SELECT 1 FROM stock_movements m WHERE m.sku=v.id)) AS untracked`).get();
 const contact=db.prepare(`SELECT (json_extract(published,'$.email')<>'' OR json_extract(published,'$.phone')<>'') AS listed,
   draft<>published AS pending FROM help_content WHERE id=1`).get();
 const rules=deliveryState(db).published.length;
 const sitemap=sitemapReadiness(db,origin);
 const policies=policyReviewSummary(db);
 const reviews=db.prepare(`SELECT
  (SELECT count(*) FROM (SELECT order_id FROM buyer_cancel_requests WHERE status='pending'
    UNION SELECT order_id FROM demo_item_requests WHERE status='pending')) AS cancellations,
  (SELECT count(*) FROM demo_return_reviews WHERE state='pending') AS returns`).get();
 const otp=db.prepare('SELECT enabled,scope FROM checkout_otp_settings WHERE id=1').get();
 return {catalogue,contact,rules,sitemap,policies,reviews,originConfigured:Boolean(origin),captureConfigured:smtpCapturePort!==null,
  customerOtpEnabled,checkoutOtp:otp.enabled===1,otpScope:otp.scope};
}

function cards(rows){
 return `<ul class="launch-cards">${rows.map(([title,status,description,path,link,preparation])=>`<li>
  <h3>${h(title)}</h3><p class="launch-status">${h(status)}</p><p>${h(description)}</p>
  ${preparation?`<p>Preparation: <strong>${h(preparation.label)}</strong> · <a href="${h(preparation.path)}" aria-label="Edit preparation for ${h(title)}">Edit preparation</a></p>`:''}
  <p><a href="${h(path)}">${h(link)}</a></p></li>`).join('')}</ul>`;
}

export function launchPanel(db,user,context){
 if(user.role!=='owner')throw fail(403,'Only the owner can view launch readiness.');
 const s=snapshot(db,context),preparation=launchPreparationProgress(db,user);
 const local=[
  ['Catalogue',s.catalogue.variants?'Sample catalogue available':'No published products',
    `${s.catalogue.variants} visible variant(s) and ${s.catalogue.drafts} listing(s) with private or unpublished revisions. Counts do not confirm real products or stock.`,'/admin/catalogue-setup','Catalogue setup'],
  ['Inventory tracking',s.catalogue.untracked?'Demo stock counts missing':s.catalogue.variants?'All visible variants tracked':'No visible variants to count',
    `${s.catalogue.untracked} visible variant(s) without a recorded stock count. This is not verification of real stock.`,'/admin/inventory?view=opening','Find SKUs needing an opening count'],
  ['Store policies','Publication only',
    s.policies.map(p=>`${p.label}: ${p.description.toLowerCase()}`).join(' · ')+'. Published text has not been reviewed by this check.',
    '/admin/policies','Review store policies'],
  ['Order review',s.reviews.cancellations?'Cancellation requests pending':'No pending demo cancellations',
    `${s.reviews.cancellations} demo order(s) with a pending cancellation request.`,'/admin/orders?pending=1','Review pending cancellations'],
  ['Return review',s.reviews.returns?'Return decisions pending':'No pending demo returns',
    `${s.reviews.returns} demo return proposal(s) awaiting owner review. No real refund or stock movement is performed here.`,'/admin/returns?state=pending','Review pending returns'],
  ['Published support details',s.contact.listed?'Contact details published':'No contact channel published',
    s.contact.pending?'There is an unpublished change. Verify the business contact channel before going live.':'Contact details are optional in the demo and have not been verified by this check.',
    '/admin/help','Open Help & Contact'],
  ['Delivery rules','Synthetic only',`${s.rules} published test rule(s). These cannot validate Indian postal PINs or carrier service.`,'/admin/delivery','Open demo delivery rules'],
  ['Sitemap',s.sitemap.label,
    `Canonical HTTPS setting: ${s.originConfigured?'present, not verified here':'missing'}. Public sitemap setting: ${s.sitemap.enabled?'on':'off'}. That is not proof of indexing.`,
    s.sitemap.ready?'/admin/sitemap#download-xml':'/admin/sitemap#generate-xml',
    s.sitemap.ready?'Open sitemap download':s.sitemap.needsRefresh?'Open sitemap refresh':'Open sitemap generation'],
  ['Sign-in and checkout verification','Local samples only',
    `Local customer OTP mode: ${s.customerOtpEnabled?'on':'off'}. Test email capture: ${s.captureConfigured?'configured, not tested here':'not configured'}. Checkout OTP policy: ${s.checkoutOtp?(s.customerOtpEnabled&&s.captureConfigured?(s.otpScope==='cod'?'on for COD simulation only':'on for all demo orders'):'selected, but local mode or capture is missing'):'off'}.`,
    '/admin/checkout-otp','Open demo checkout OTP']
 ];
 return `<p class="launch-banner"><strong>Not ready for real orders.</strong> This build can take demo orders only. This page cannot enable live selling.</p>
 <p>A read-only snapshot of local settings. It does not contact providers, check the public internet or record approval.</p>
 <p><a href="/admin/launch/pilot">Demo pilot walkthrough</a> · Rehearse checkout, batch packing, dispatch and cancellation with sample orders.</p>
 <h2>What you can review now</h2>${cards(local)}
 <h2>Required before launch</h2><p><a href="${launchPreparationPath}">Track launch preparation</a>. Preparation progress is your own tracking and does not clear any requirement.</p><p><a href="${launchChecklistPath}">Printable launch checklist</a></p>${cards(launchGaps.map(([key,title,desc,path,link])=>
  [title,'Outstanding',desc,path,link,{label:preparation.get(key),path:launchPreparationPath+'#prep-'+key}]))}`;
}

const pilotMoney=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'});
const pilotReturnState={pending:'Awaiting owner review',approved:'Approved in demo',rejected:'Declined in demo'};
function pilotAftercare(db,id){
 const record=db.prepare(`SELECT c.id,r.state,r.amount_minor-r.coupon_deduction_minor AS estimate
  FROM support_cases c JOIN demo_return_reviews r ON r.case_id=c.id AND r.order_id=c.order_id AND r.sku=c.sku
  WHERE c.order_id=? AND EXISTS(SELECT 1 FROM support_events e WHERE e.case_id=c.id AND trim(e.reply)<>'')
  ORDER BY r.proposed_at DESC,c.id DESC LIMIT 1`).get(id);
 if(!record)return '<p>Aftercare: No support case has both a shopper-visible reply and a saved return estimate.</p>';
 return `<p>Aftercare: Shopper-visible reply and saved return estimate recorded on the same case.
  Item-only estimate: ${pilotMoney.format(record.estimate/100)} · ${h(pilotReturnState[record.state])}. No money moved.
  <a href="/admin/support/${h(record.id)}">Open support case</a> · <a href="/admin/returns/${h(record.id)}">Open return review</a></p>`;
}

function pilotOrderCheck(db,req){
 const fields=[['first','First fulfilment order'],['second','Second fulfilment order'],['cancel','Cancellation order']];
 const params=new URL(req.url,'http://localhost').searchParams;
 const refs=fields.map(([key])=>(params.get(key)??'').trim().toUpperCase());
 const attempted=fields.some(([key])=>params.has(key));
 const valid=refs.every(ref=>/^[0-9A-F]{8}$/.test(ref))&&new Set(refs).size===refs.length&&fields.every(([key])=>params.getAll(key).length===1);
 const find=ref=>db.prepare(`SELECT a.order_id AS id,o.created_at,p.state FROM demo_account_orders a
  JOIN orders o ON o.id=a.order_id JOIN demo_order_states p ON p.order_id=o.id
  WHERE substr(a.order_id,1,8)=? ORDER BY a.order_id LIMIT 2`).all(ref.toLowerCase());
 const row=(ref,index)=>{
  const [order,duplicate]=find(ref);
  if(!order||duplicate)return `<li><strong>${ref}</strong>: ${duplicate?'More than one sample order matches.':'No signed-in demo order matches.'}</li>`;
  const events=recordedOrderProgress(db,order.id,order.created_at);
  const status=requestStatus(db,order.id);
  const expected=index===2
   ? order.state==='cancelled'&&status==='approved'
   : order.state==='delivered'&&events.map(e=>e.state).join(',')==='placed,packing,packed,dispatched,delivered';
  const result=index===2?(expected?'Approved whole-order cancellation recorded.':status==='pending'?'Whole-order cancellation still pending.':'Approved whole-order cancellation not recorded.')
   :(expected?'Full fulfilment history recorded.':'Full fulfilment history not yet recorded.');
  return `<li><strong><a href="/admin/orders/${h(order.id)}">${ref}</a> · ${h(labels[order.state])}</strong>
   <p>${h(result)} History: ${events.map(e=>h(e.label)).join(' → ')}.</p>
   ${index!==2&&order.state==='delivered'?pilotAftercare(db,order.id):''}</li>`;
 };
 return `<section aria-labelledby="pilot-order-check"><h2 id="pilot-order-check">Check your three demo order records</h2>
 <p>Use the eight-character references from My Orders. This checks saved history only. For aftercare, look for a reply and return estimate on the same support case on either delivered order. It does not prove the orders were packed together or approve a launch.</p>
 <form action="/admin/launch/pilot#pilot-order-check" method="get">
 ${fields.map(([key,label],i)=>`<label>${label}<input name="${key}" value="${h(refs[i].slice(0,8))}" maxlength="8" pattern="[A-Fa-f0-9]{8}" required spellcheck="false" autocomplete="off"></label>`).join('')}
 <button>Check demo order records</button></form>
 ${attempted?(valid?`<ul>${refs.map(row).join('')}</ul>`:'<p role="alert">Enter three different eight-character order references.</p>'):''}
 </section>`;
}

export function pilotPanel(db,req,user,{customerOtpEnabled,smtpCapturePort}){
 if(user.role!=='owner')throw fail(403,'Only the owner can view the demo pilot walkthrough.');
 const shopperReady=customerOtpEnabled&&smtpCapturePort!==null;
 return `<p><a href="/admin/launch">Back to Launch readiness</a></p>
 <p>Use a local store containing only synthetic records. Follow each check manually. Opening this guide creates no orders and records no pass or approval.</p>
 <ol>
 <li><h2>Choose the sample item</h2><p>Open the <a href="/admin">catalogue</a> and choose a published variant. Find that SKU in <a href="/admin/inventory">SKU inventory</a>. For three one-unit orders, choose a tracked SKU with at least three available units and conditions that allow cancellation before packing. Check its name and price in the <a href="/">storefront</a>.</p></li>
 <li><h2>Check synthetic delivery</h2><p>In <a href="/admin/delivery">Demo delivery rules</a>, inspect the published rule for test PIN 000000. Check that it allows the sample item's shipping class and parcel weight. In the storefront basket, compare the quoted fee with the published rule. A blocked quote stops the ordering steps.</p></li>
 <li><h2>Sign in as a sample shopper</h2><p>${shopperReady?
 'Local sample sign-in and a capture port are configured. Open <a href="/account">Demo account</a>, choose a sample profile and request a code. Read it in the local test inbox and verify that the account shows the selected profile. If the inbox is unavailable, pause the order steps.':
 'Sample sign-in or the local capture inbox is off. Skip the order-dependent steps until both are configured and the inbox is accessible.'} Checkout requires a shopper account. An Admin session cannot place a shopper order, and guest checkout is unavailable.</p></li>
 <li><h2>Place three separate demo orders</h2>
 <details${shopperReady?' open':''}><summary>Use the planting plan for the first order</summary>
 ${shopperReady?`<ol>
 <li>As the sample shopper, start with an empty <a href="/#cart">account cart</a>. Open <a href="/tree-plan">My planting plan</a> and create two clearly labelled demo spots, such as Sample yard and Sample terrace. Choose another sample profile if its cart already contains items you don’t want to change.</li>
 <li>Open the sample product from the storefront and choose <strong>Save as a planting idea</strong>. Save the same SKU to both demo spots. In <strong>Product ideas across your plan</strong>, check that it appears once and lists both spots. The cart should still be empty.</li>
 <li>Choose <a href="/account/planting-plan/cart">Choose ideas to add to your cart</a>. Enter <strong>1</strong> for the sample SKU. Leave all other quantities blank. Select <strong>Review selected ideas</strong>, then check the SKU, price and quantity before choosing <strong>Add reviewed items to my cart</strong>. The account cart should contain one unit, and the Admin stock count should not change yet.</li>
 <li>Open the cart and review checkout with test PIN <strong>000000</strong>. If the quote is blocked, stop. Use the demo payment option and the local inbox if a checkout code is requested. Confirm once and check the receipt in <a href="/account/orders">My Orders</a>: one unit, the published item price and the expected demo delivery fee.</li>
 <li>Back in the plan, check that the idea is still saved to both spots. Check <a href="/admin/inventory">SKU inventory</a> for one fewer tracked unit. These steps do not send a shipment or charge real money.</li>
 </ol>`:'<p>Skip this rehearsal until local sample sign-in and the capture inbox are available.</p>'}</details>
 <p>Make the second and third orders with one unit each from a new basket. If you did not use the planting plan, place all three from separate baskets. In ${shopperReady?'<a href="/account/orders">My Orders</a>':'My Orders'}, note the three references and check that they are Placed. Request whole-order cancellation for the third order, but leave it pending for now.</p></li>
 <li><h2>Rehearse batch packing and dispatch</h2>
 <ol>
 <li>Open <a href="${batchStartPath}">Start packing in batches</a>. Check that the order with a pending cancellation cannot be selected. Select only your first two references, review the list and confirm that packing has started.</li>
 <li>Choose <strong>Open packing sheet for this batch</strong>. Check two orders and two units, with one unit per order. When both sample orders are packed, use <strong>Review marking this batch packed</strong> on the sheet and confirm. Neither review nor printing changes an order.</li>
 <li>Open the <a href="${h(dispatchQueuePath)}">Dispatch queue</a>. Check the packed times in IST. Open each of your two packed orders and mark it Dispatched, then Delivered. Optionally enter a fake carrier and a test parcel reference on one order. Reopen both from My Orders to confirm progress. Nothing ships and no notification is sent.</li>
 </ol></li>
 <li><h2>Review the third order’s cancellation</h2><p>Find the third reference under <a href="/admin/orders?pending=1">Pending cancellation requests</a>. Verify it is still Placed before approving. Check that it leaves the pending list, My Orders shows Cancelled, and only the cancelled tracked unit is credited in SKU inventory.</p></li>
 <li><h2>Review a support case and return estimate</h2><p>On one delivered order in My Orders, open a damaged-item case for one unit using a synthetic description. In <a href="/admin/support">Order support</a>, start review, add a shopper-visible reply and propose a return for the eligible unit. Inspect the proposal in <a href="/admin/returns">Return reviews</a> and compare the item, quantity and saved estimate with the order. Check the public reply in My Orders. This preview moves no money.</p></li>
 <li><h2>Rehearse a private backup</h2><p>After a fresh owner sign-in, open <a href="/admin/operations-backup">Demo operations backup</a>. Download the synthetic backup, keep it offline, select that file and check it. Run the local recovery rehearsal and inspect its record summary. The rehearsal rebuilds temporary records and leaves the current store in place. It excludes accounts and photos.</p></li>
 <li><details id="pilot-storefront-content"><summary>Optional: rehearse Help, policies and sitemap</summary>
 <p>Use a disposable local demo store only. Do not replace existing shop content or enable public indexing. No shopper sign-in is needed. Check the public pages in a private browser window.</p>
 <ol>
 <li>In <a href="/admin/help">Help &amp; Contact settings</a>, save a draft with an example address such as help@example.invalid and a distinctive demo note. Check <a href="/admin/help/compare">Compare Help &amp; Contact changes</a> and confirm the note is absent from <a href="/help">public Help &amp; Contact</a>. Publish from the reviewed comparison and refresh the public page: both fields should now appear. Do not send a message to the address.</li>
 <li>In <a href="/admin/policies">Store policies</a>, choose an unpublished policy. Save distinctive sample wording, then verify its Admin preview shows it but the <a href="/">storefront</a> and public Help page do not link to it. Review and publish the draft; verify the links and read the sample wording as a shopper.</li>
 <li>In <a href="/admin/sitemap">Automatic sitemap</a>, keep the sitemap off and choose <strong>Generate sitemap XML</strong>, then <strong>Download sitemap XML</strong>. In the demo file, look for the Help page and the newly published policy URL. Check that Admin, account and tracking URLs are absent. The public sitemap at <code>/sitemap.xml</code> should still be unavailable; do not submit the demo file to a search engine.</li>
 <li>Save an empty draft for the same policy. The storefront and Help links should stay until you return to the policy editor, confirm that you want to hide the policy and choose <strong>Unpublish policy</strong>. After withdrawal, verify the policy no longer opens or appears in either set of links. Generate and download a fresh XML file: the policy URL should be gone and Help should remain.</li>
 </ol></details></li>
 </ol>${pilotOrderCheck(db,req)}<p>The pilot can demonstrate local workflows only. Real identity, message delivery, carrier service, payments, refunds and full production recovery require separate verification. Review the outstanding items in Launch readiness.</p>`;
}

const catalogueReviewPageSize=25;
function catalogueReviewSearch(req){
 const params=new URL(req.url,'http://localhost').searchParams;
 return {q:(params.get('q')??'').trim().slice(0,80),requested:params.get('page')??''};
}
function catalogueReviewPage(total,requested,size=catalogueReviewPageSize){
 const pages=Math.max(1,Math.ceil(total/size));
 const page=/^[1-9][0-9]{0,8}$/.test(requested)?Math.min(Number(requested),pages):1;
 return {page,pages,offset:(page-1)*size};
}
function catalogueReviewControls(path,q){
 return `<form method="get" action="${path}"><label>Find by SKU or product name <input name="q" maxlength="80" value="${h(q)}"></label><button>Search</button></form>
 ${q?`<p><a href="${path}">Clear search</a></p>`:''}`;
}
function catalogueReviewNavigation(path,q,{page,pages},label,extra={}){
 const url=n=>path+'?'+new URLSearchParams({...(q?{q}:{}),...extra,page:String(n)});
 return pages>1?`<nav aria-label="${h(label)}">${page>1?`<a href="${h(url(page-1))}">Previous page</a> · `:''}Page ${page} of ${pages}${page<pages?` · <a href="${h(url(page+1))}">Next page</a>`:''}</nav>`:'';
}
const catalogueReviewMatch="(?='' OR instr(lower(v.id),lower(?))>0 OR instr(lower(v.name),lower(?))>0)";

const cataloguePhotosPath='/admin/catalogue-setup/photos';
const photoReviewWhere='ph.published IS NULL OR ph.draft IS NULL';
const photoReviewFrom='FROM public_variants v LEFT JOIN product_photos ph ON ph.sku=v.id';
function photoReviewCount(db){
 return db.prepare(`SELECT count(*) AS total ${photoReviewFrom} WHERE ${photoReviewWhere}`).get().total;
}

export function cataloguePhotoReview(db,req,user){
 if(user.role!=='owner')throw fail(403,'Only the owner can review catalogue photo coverage.');
 const {q,requested}=catalogueReviewSearch(req),args=[q,q,q];
 const where=`WHERE (${photoReviewWhere}) AND ${catalogueReviewMatch}`;
 const {total}=db.prepare(`SELECT count(*) AS total ${photoReviewFrom} ${where}`).get(...args);
 const pager=catalogueReviewPage(total,requested);
 const rows=db.prepare(`SELECT v.id,v.listing_id,v.name,ph.published IS NOT NULL AS live_photo,
   ph.draft IS NOT NULL AS draft_photo ${photoReviewFrom} ${where} ORDER BY v.id LIMIT ? OFFSET ?`)
   .all(...args,catalogueReviewPageSize,pager.offset);
 return `<p><a href="/admin/catalogue-setup">Back to Catalogue setup</a></p>
 <p>Review published SKUs that are still using an illustration or have a photo removal saved in draft. A draft photo or removal never changes what shoppers see until you publish the listing.</p>
 ${catalogueReviewControls(cataloguePhotosPath,q)}
 <p><strong>${total}</strong> SKU(s) to review${q?' matching this search':''}.</p>
 ${rows.length?`<ul>${rows.map(r=>`<li><strong>${h(r.name)}</strong> · SKU ${h(r.id)} ·
 ${r.live_photo?'Removal saved in draft; shoppers still see the photo':r.draft_photo?'Photo saved in draft; shoppers still see an illustration':'No photo yet; shoppers see an illustration'}.
 <a href="/admin/listing/${h(r.listing_id)}#photo-${h(r.id)}" aria-label="Open photo editor for ${h(r.id)}">Open photo editor</a> ·
 <a href="/products/${h(r.id)}" aria-label="See storefront for ${h(r.id)}">See storefront</a></li>`).join('')}</ul>`:
 '<p>No published SKUs to review here.</p>'}
 ${catalogueReviewNavigation(cataloguePhotosPath,q,pager,'Photo review pages')}`;
}

const catalogueCarePath='/admin/catalogue-setup/growing-requirements';
const growingFields=[['light','Light'],['water','Watering'],['placement','Where to grow it'],['space','Space when mature']];
const growingMissing=(column,key)=>`trim(coalesce(json_extract(c.${column},'$.${key}'),''))=''`;
const growingReviewFilter=growingFields.map(([key])=>growingMissing('published',key)).join(' OR ');
const growingCandidates=`WITH candidates AS (
 SELECT v.listing_id,min(v.id) AS sku FROM public_variants v
 WHERE v.category IN ('${types.seeds}','${types.sapling}') AND ${catalogueReviewMatch} GROUP BY v.listing_id
 )`;
const growingReviewFrom=`FROM candidates m LEFT JOIN listing_care_profiles c ON c.listing_id=m.listing_id`;
function growingReviewCount(db,q=''){
 return db.prepare(`${growingCandidates} SELECT count(*) AS total ${growingReviewFrom} WHERE ${growingReviewFilter}`).get(q,q,q).total;
}
export function catalogueCareReview(db,req,user){
 if(user.role!=='owner')throw fail(403,'Only the owner can review catalogue growing requirements.');
 const {q,requested}=catalogueReviewSearch(req);
 const total=growingReviewCount(db,q),pager=catalogueReviewPage(total,requested);
 const rows=db.prepare(`${growingCandidates} SELECT m.listing_id,m.sku,p.name,
   ${growingFields.map(([key])=>growingMissing('published',key)+' AS '+key+'_missing').join(', ')},
   ${growingFields.map(([key])=>'NOT ('+growingMissing('draft',key)+')').join(' AND ')} AS draft_complete,
   c.draft IS NOT NULL AND c.draft IS NOT c.published AS draft_changed
   ${growingReviewFrom} JOIN public_variants p ON p.id=m.sku
   WHERE ${growingReviewFilter} ORDER BY m.listing_id LIMIT ? OFFSET ?`).all(q,q,q,catalogueReviewPageSize,pager.offset);
 return `<p><a href="/admin/catalogue-setup">Back to Catalogue setup</a></p>
 <p>Check the four structured growing fields on published seed and sapling listings. Variants share growing requirements, so each listing appears once. This checks for missing information, not whether the advice is correct, and does not block publication.</p>
 <p>Use a <a href="/admin/care-templates">reusable care template</a> where appropriate. Shoppers continue to see the published version until you publish the listing.</p>
 ${catalogueReviewControls(catalogueCarePath,q)}
 <p><strong>${total}</strong> listing(s) to review${q?' matching this search':''}.</p>
 ${rows.length?`<ul>${rows.map(r=>`<li><strong>${h(r.name)}</strong> · SKU ${h(r.sku)}<br>
 Missing from the storefront: ${growingFields.filter(([key])=>r[key+'_missing']).map(([,label])=>h(label)).join(', ')}.
 ${r.draft_changed?(r.draft_complete?'All four fields are filled in the draft.':'The draft still has missing fields.'):'No newer growing requirements draft.'}
 <a href="/admin/listing/${h(r.listing_id)}#growing-requirements" aria-label="Edit growing requirements for ${h(r.name)}">Edit growing requirements</a> ·
 <a href="/products/${h(r.sku)}" aria-label="See storefront for ${h(r.name)}">See storefront</a></li>`).join('')}</ul>`:
 '<p>No published seed or sapling listings with missing growing requirements here.</p>'}
 ${catalogueReviewNavigation(catalogueCarePath,q,pager,'Growing requirements review pages')}`;
}

const catalogueWeightsPath='/admin/catalogue-setup/parcel-weights';
export const parcelWeightBatchPath=catalogueWeightsPath+'/batch';
const weightReviewWhere=`${publishedParcelWeightSql} IS NULL OR p.parcel_g IS NULL`;
function weightReviewCount(db,q=''){
 return db.prepare(`SELECT count(*) AS total ${publishedDeliveryVariantFromSql}
   WHERE (${weightReviewWhere}) AND ${catalogueReviewMatch}`).get(q,q,q).total;
}

export function catalogueWeightReview(db,req,user){
 if(user.role!=='owner')throw fail(403,'Only the owner can review catalogue parcel weights.');
 const {q,requested}=catalogueReviewSearch(req),args=[q,q,q];
 const total=weightReviewCount(db,q),pager=catalogueReviewPage(total,requested);
 const rows=db.prepare(`SELECT v.id,v.name,v.listing_id,${publishedParcelWeightSql} AS published_g,p.parcel_g AS draft_g
   ${publishedDeliveryVariantFromSql} WHERE (${weightReviewWhere}) AND ${catalogueReviewMatch}
   ORDER BY v.id LIMIT ? OFFSET ?`).all(...args,catalogueReviewPageSize,pager.offset);
 return `<p><a href="/admin/catalogue-setup">Back to Catalogue setup</a></p>
 <p>Enter the measured weight of one packed unit, including its packaging. Demo delivery rules using a weight limit need a published weight; saving a draft does not change checkout.</p>
 <p><a href="${parcelWeightBatchPath}">Enter missing weights in batches</a>.</p>
 <p>Enter a weight directly, or reuse a <a href="/admin/packaging-presets">packaging preset</a> if it matches both the measured weight and shipping class.</p>
 ${catalogueReviewControls(catalogueWeightsPath,q)}
 <p><strong>${total}</strong> SKU(s) to review${q?' matching this search':''}.</p>
 ${rows.length?`<ul>${rows.map(r=>`<li><strong>${h(r.name)}</strong> · SKU ${h(r.id)} ·
 ${r.published_g!==null?`Removal saved in draft; demo checkout still uses ${r.published_g} g`:
 r.draft_g!==null?`${r.draft_g} g saved in draft; demo checkout still has no weight`:'No parcel weight recorded'}.
 <a href="/admin/listing/${h(r.listing_id)}#parcel-weight-${h(r.id)}" aria-label="Edit parcel weight for ${h(r.id)}">Edit parcel weight</a> ·
 <a href="/admin/listing/${h(r.listing_id)}#packaging-${h(r.id)}" aria-label="Open packaging presets for ${h(r.id)}">Apply a packaging preset</a></li>`).join('')}</ul>`:
 '<p>No published SKUs have missing parcel weights or a pending weight removal here.</p>'}
 ${catalogueReviewNavigation(catalogueWeightsPath,q,pager,'Parcel weight review pages')}`;
}

const parcelWeightScope='parcel-weight-batch';
const weightBatchBack=`<p><a href="${catalogueWeightsPath}">Back to Review parcel weights</a></p>`;
const batchWeightHidden=(name,value)=>`<input type="hidden" name="${h(name)}" value="${h(value)}">`;
const weightBatchList=rows=>`<ul>${rows.map(r=>`<li><a href="/admin/listing/${h(r.listing.id)}#parcel-weight-${h(r.sku)}">${h(r.listing.name)}</a> · SKU ${h(r.sku)} · ${r.grams} g</li>`).join('')}</ul>`;
export function parcelWeightBatchPage(db,req,user){
 if(user.role!=='owner')throw fail(403,'Only the owner can enter parcel weights in batches.');
 const {q,requested}=catalogueReviewSearch(req),args=[q,q,q];
 const where=`WHERE ${missingParcelWeightSql} AND ${catalogueReviewMatch}`;
 const {total}=db.prepare(`SELECT count(*) AS total ${publishedDeliveryVariantFromSql} ${where}`).get(...args);
 const pager=catalogueReviewPage(total,requested,maxParcelWeightBatch);
 const rows=db.prepare(`SELECT v.id,v.name,l.version ${publishedDeliveryVariantFromSql} ${where}
  ORDER BY v.id LIMIT ? OFFSET ?`).all(...args,maxParcelWeightBatch,pager.offset);
 return weightBatchBack+`<p>Enter measured grams for one packed unit, including packaging. Leave a field blank to skip it. Only published SKUs with no weight in either the published listing or its draft appear here.</p>
 ${catalogueReviewControls(parcelWeightBatchPath,q)}
 ${rows.length?`<form method="post" action="${parcelWeightBatchPath}">${batchWeightHidden('csrf',user.csrf)}
 <fieldset><legend>Missing parcel weights (up to ${maxParcelWeightBatch} per batch)</legend>
 ${rows.map(r=>`<label>${h(r.name)} · SKU ${h(r.id)} <input type="number" inputmode="numeric" name="grams:${h(r.id)}:${r.version}" min="1" max="1000000" step="1"></label>`).join('')}</fieldset>
 <button name="action" value="review">Review packed weights</button></form>`:'<p>No matching published SKUs need a first parcel weight.</p>'}
 ${catalogueReviewNavigation(parcelWeightBatchPath,q,pager,'Batch parcel weight pages')}`;
}
export function parcelWeightBatchAction(db,user,form,now){
 if(user.role!=='owner')throw fail(403,'Only the owner can enter parcel weights in batches.');
 if(form.get('action')==='review'){
  const rows=[];
  for(const [key,value] of form)if(key.startsWith('grams:')&&value!==''){
   const m=/^grams:([a-z][a-z0-9-]{0,39}):([1-9][0-9]{0,14})$/.exec(key);
   if(!m||!/^[1-9][0-9]{0,6}$/.test(value))throw fail(422,'Enter measured whole grams from 1 to 1,000,000.');
   rows.push({sku:m[1],version:Number(m[2]),grams:Number(value)});
  }
  const resolved=reviewParcelWeightBatch(db,user,rows);
  return {html:`<p>Check the measured weights. No changes have been saved.</p>${weightBatchList(resolved)}
   <form method="post" action="${parcelWeightBatchPath}">
   ${batchWeightHidden('csrf',user.csrf)}${batchWeightHidden('review',makeReview(user,parcelWeightScope,{rows},now))}
   <label><input type="checkbox" name="reviewed" required> I checked these packed weights.</label>
   <button name="action" value="confirm">Save weights to drafts</button></form>
   <p><a href="${parcelWeightBatchPath}">Start a new weight review</a></p>`};
 }
 if(form.get('action')!=='confirm'||form.get('reviewed')!=='on')throw fail(422,'Confirm that you checked the packed weights.');
 const {rows}=readReview(user,parcelWeightScope,form.get('review'),now);
 const saved=reviewParcelWeightBatch(db,user,rows,{save:true});
 return {saved:true,html:`<p><strong>Saved ${saved.length} parcel weight(s) to listing drafts.</strong> Checkout will not use them until you publish the listings.</p>
  ${weightBatchList(saved)}<p><a href="${parcelWeightBatchPath}">Enter another batch</a> · <a href="/admin/publish-updates">Review saved listing updates</a></p>${weightBatchBack}`};
}

export const catalogueChecksPath='/admin/catalogue-setup/checks';
export const catalogueChecksDownloadPath=catalogueChecksPath+'/download';
const catalogueChecksExportLimit=5000;
const checklistCareApplies=`v.category IN ('${types.seeds}','${types.sapling}')`;
const checklistCareFields=growingFields.map(([key])=>`(${growingMissing('published',key)}) AS ${key}_missing`).join(', ');
const checklistAnyMissingCare=growingFields.map(([key])=>`${key}_missing`).join(' OR ');
const checklistCandidates=`WITH candidates AS (
 SELECT v.id,v.name,v.listing_id,
  ph.published IS NOT NULL AS published_photo,ph.draft IS NOT NULL AS draft_photo,
  ${publishedParcelWeightSql} AS published_weight,p.parcel_g AS draft_weight,
  (SELECT m.balance FROM stock_movements m WHERE m.sku=v.id ORDER BY m.revision DESC LIMIT 1) AS on_hand,
  ${checklistCareApplies} AS care_applies,${checklistCareFields}
 ${publishedDeliveryVariantFromSql}
 LEFT JOIN product_photos ph ON ph.sku=v.id LEFT JOIN listing_care_profiles c ON c.listing_id=v.listing_id
 WHERE ${catalogueReviewMatch}
 )`;
const checklistGaps=`WHERE published_photo=0 OR draft_photo=0 OR published_weight IS NULL OR draft_weight IS NULL
 OR on_hand IS NULL OR on_hand=0 OR (care_applies AND (${checklistAnyMissingCare}))`;

function catalogueCheckRow(row){
 const sku=h(row.id),listing='/admin/listing/'+h(row.listing_id);
 const photo=row.published_photo?
  (row.draft_photo?'Published photo available':'Removal saved in draft; published photo still visible'):
  (row.draft_photo?'Photo saved in draft; storefront uses an illustration':'No photo yet; storefront uses an illustration');
 const stock=row.on_hand===null?'Opening count not recorded':
  row.on_hand===0?'0 units on hand (recorded count)':row.on_hand+' units on hand';
 const weight=row.published_weight===null?'No published weight':row.published_weight+' g published';
 const weightDraft=row.draft_weight===row.published_weight?'':row.draft_weight===null?
  '; removal saved in draft':'; '+row.draft_weight+' g saved in draft';
 const careMissing=growingFields.filter(([key])=>row[key+'_missing']).map(([,label])=>label);
 const care=!row.care_applies?'Not checked for this product type':careMissing.length?
  'Missing: '+careMissing.join(', '):'All four fields published';
 return `<li><h2><a href="${listing}">${h(row.name)}</a></h2><p>SKU ${sku}</p><ul>
  <li><strong>Photo:</strong> ${h(photo)}. <a href="${listing}#photo-${sku}">Photo editor</a></li>
  <li><strong>Stock:</strong> ${h(stock)}. <a href="/admin/inventory/${sku}">SKU inventory</a></li>
  <li><strong>Parcel weight:</strong> ${h(weight+weightDraft)}. <a href="${listing}#parcel-weight-${sku}">Weight editor</a></li>
  <li><strong>Growing requirements:</strong> ${h(care)}.${row.care_applies?` <a href="${listing}#growing-requirements">Care editor</a>`:''}</li>
 </ul></li>`;
}
function catalogueChecksFilter(req){
 const {q,requested}=catalogueReviewSearch(req);
 const gaps=new URL(req.url,'http://localhost').searchParams.get('gaps')==='1';
 return {q,requested,gaps,where:gaps?checklistGaps:'',args:[q,q,q]};
}
function catalogueCheckRows(db,filter,limit,offset=0){
 return db.prepare(`${checklistCandidates} SELECT * FROM candidates ${filter.where} ORDER BY id LIMIT ? OFFSET ?`)
  .all(...filter.args,limit,offset);
}
function ownerCatalogueChecks(user){
 if(user.role!=='owner')throw fail(403,'Only the owner can view catalogue preparation checks.');
}
export function catalogueChecksDownload(db,req,user,now){
 ownerCatalogueChecks(user);
 const rows=catalogueCheckRows(db,catalogueChecksFilter(req),catalogueChecksExportLimit+1);
 if(rows.length>catalogueChecksExportLimit)throw fail(422,'Narrow the catalogue check filters to download up to 5,000 SKUs.');
 const header='sku,product_name,photo_published,photo_in_draft,stock_status,units_on_hand,published_parcel_weight_g,draft_parcel_weight_g,growing_status,missing_growing_fields';
 const lines=rows.map(r=>{
  const missing=r.care_applies?growingFields.filter(([key])=>r[key+'_missing']).map(([,label])=>label):[];
  return [csvCell(r.id),csvCell(r.name),r.published_photo?'yes':'no',r.draft_photo?'yes':'no',
   r.on_hand===null?'not_recorded':r.on_hand===0?'counted_zero':'recorded',r.on_hand??'',
   r.published_weight??'',r.draft_weight??'',
   !r.care_applies?'not_checked':missing.length?'missing':'complete',csvCell(missing.join('; '))].join(',');
 });
 return {filename:'hari-house-demo-catalogue-checks-'+new Date(now).toISOString().slice(0,10)+'.csv',
  csv:[header,...lines,''].join('\r\n')};
}
export function catalogueChecksPanel(db,req,user){
 ownerCatalogueChecks(user);
 const filter=catalogueChecksFilter(req),{q,requested,gaps,where,args}=filter,base=catalogueChecksPath;
 const {total}=db.prepare(`${checklistCandidates} SELECT count(*) AS total FROM candidates ${where}`).get(...args);
 const pager=catalogueReviewPage(total,requested);
 const rows=catalogueCheckRows(db,filter,catalogueReviewPageSize,pager.offset);
 const exportQuery=new URLSearchParams({...(q?{q}:{}),...(gaps?{gaps:'1'}:{})}).toString();
 const download=catalogueChecksDownloadPath+(exportQuery?'?'+exportQuery:'');
 return `<p><a href="/admin/catalogue-setup">Back to Catalogue setup</a></p>
 <p>Check what is published, what is still a draft, and which SKUs have no recorded stock. Stock means physical units on hand, before checkout holds. These demo checks do not verify real stock or approve a launch.</p>
 <form method="get" action="${base}"><label>Find by SKU or product name <input name="q" maxlength="80" value="${h(q)}"></label>
  <label><input type="checkbox" name="gaps" value="1"${gaps?' checked':''}> Show only SKUs with gaps</label><button>Search catalogue checks</button></form>
 ${q||gaps?`<p><a href="${base}">Clear search and filters</a></p>`:''}
 <p><strong>${total}</strong> published SKU(s)${gaps?' with gaps':''}${q?' matching this search':''}.</p>
 ${total>catalogueChecksExportLimit?'<p>Narrow the filters to download up to 5,000 SKUs.</p>':
 total?`<p><a href="${h(download)}">Download catalogue checks CSV</a> for all matching SKUs, not just this page.</p>`:''}
 ${rows.length?`<ul class="launch-cards">${rows.map(catalogueCheckRow).join('')}</ul>`:'<p>No published SKUs match this view.</p>'}
 ${catalogueReviewNavigation(base,q,pager,'Catalogue check pages',gaps?{gaps:'1'}:{})}`;
}

export function catalogueSetup(db,user){
 if(user.role!=='owner')throw fail(403,'Only the owner can view catalogue setup.');
 const {drafts}=db.prepare("SELECT count(*) AS drafts FROM listings WHERE status='draft' AND retired=0").get();
 const {missing,tracked,zero}=publishedStockCounts(db);
 return `<p>Set up products for the demo storefront. Import creates private drafts. Publication makes the selected SKUs visible. Recording stock sets their first balances. Completing setup does not enable live selling.</p>
 <p><a href="${catalogueChecksPath}">Check photos, stock, weights and care per SKU</a>.</p>
 <ol>
 <li><h2>Import private drafts</h2><p>Create one private listing per new product row. <a href="/admin/bulk-products">Import draft products</a>.</p></li>
 <li><h2>Review and publish</h2><p><strong>${drafts}</strong> private, non-retired listings await publication. Each listing can contain several SKUs. <a href="/admin/publish-drafts">Review draft listings</a> and confirm which variants to show in the demo storefront. For items already shown, <a href="/admin/publish-updates">review saved listing updates</a>.</p></li>
 <li><h2>Review storefront photos</h2><p><strong>${photoReviewCount(db)}</strong> published SKUs use an illustration or have a photo removal in draft. <a href="${cataloguePhotosPath}">Review product photos</a>.</p></li>
 <li><h2>Review growing requirements</h2><p><strong>${growingReviewCount(db)}</strong> published seed or sapling listings have missing growing fields. <a href="${catalogueCarePath}">Review growing requirements</a>.</p></li>
 <li><h2>Record opening stock</h2><p><strong>${missing}</strong> published SKUs need an opening count. <a href="/admin/inventory?view=opening">Find SKUs needing an opening count</a> or <a href="/admin/inventory/batch/opening/csv">upload opening counts</a>.</p>
 <p><strong>${tracked}</strong> published SKUs have recorded stock, including <strong>${zero}</strong> with a current balance of zero. A counted zero is tracked. <a href="/admin/inventory">Inspect SKU balances</a>.</p></li>
 <li><h2>Review parcel weights</h2><p><strong>${weightReviewCount(db)}</strong> published SKUs have no published parcel weight or have a removal in draft. <a href="${catalogueWeightsPath}">Review parcel weights</a>.</p></li>
 <li><h2>Check launch readiness</h2><p><a href="/admin/launch">Open Launch readiness</a> to review local settings and outstanding requirements for real orders.</p></li>
 </ol>`;
}
