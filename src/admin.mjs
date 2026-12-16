import {launchChecklistPage,launchChecklistPath,launchPreparationPanel,launchPreparationPath,saplingPilotPanel,saplingPilotPath,saveLaunchPreparation} from './launch-preparation.mjs';
import {adminCatalogueListings,catalogueReturnHref,listingCatalogueContext} from './admin-catalogue.mjs';
import {worksheetPath,stocktakeWorksheet} from './stocktake-worksheet.mjs';
import {countPath,csvCountPath,countAction} from './counted-stock.mjs';
import {receiptHistory,receiptHistoryPath} from './receipt-history.mjs';
import {csvReceiptPage,readReceiptUpload} from './receipt-csv.mjs';
import {csvReceiptPath,receiptPath,receiptPage,receiptAction} from './receipt-batch.mjs';
import {openingCsvPage,openingCsvPath,openingBatchPath,openingBatchPage,openingBatchAction} from './opening-batch.mjs';
import {cancellationReport} from './cancellation-report.mjs';
import {couponReport,couponReportDownload,couponReportPath} from './coupon-report.mjs';
import {decideItem} from './item-cancellation.mjs';
import {packagingPresetsPath,packagingPresetPanel,packagingPresetPicker,availablePackagingPresets,changePackagingPreset} from './packaging-presets.mjs';
import {batchPackedPath,batchStartPath,batchPackedPanel,batchPackedReview,batchPackedResult} from './batch-packed.mjs';
import {savedRepliesPath,savedRepliesPanel,editSavedReply} from './saved-support-replies.mjs';
import {cancellationRulePanel,cancellationRuleSelector,editCancellationRule,skuCancellationRule} from './product-cancellation.mjs';
import {cancellationSettingsPath,cancellationConditionsPanel,saveCancellationConditions} from './cancellation-conditions.mjs';
import {exportOperationsBackup,operationsBackupPanel} from './operations-backup.mjs';
import {manageStaff,staffPanel,staffCodePanel} from './staff-access.mjs';
import {issueSession,enroll,enrollmentOpen,passphraseLogin,recoverOwner,aliasSettings,saveOwnerAlias} from './owner-access.mjs';
import {storeOperations} from './store-operations.mjs';
import {photoBytes,photoPanel,receivePhoto} from './product-photo.mjs';
import {packingList,pickListPanel} from './pick-list.mjs';
import {demoPaymentPanel,saveDemoPaymentSettings} from './demo-payment.mjs';
import {exportPolicyBackup,policyBackupPanel,policyBackupPath} from './policy-backup.mjs';
import {changePolicy,comparePolicy,policyHistory,policyPage,policyPanel} from './policies.mjs';
import {confirmDraftPublication,draftPublicationPanel,listingUpdatesPath,previewDraftPublication} from './publish-drafts.mjs';
import {bulkFormBytes,bulkCreate,bulkPreview,importPanel} from './bulk-products.mjs';
import {adminRehearsal} from './admin-rehearsal.mjs';
import {exportProductPhotos} from './photo-backup.mjs';
import {backupPanel,currentCatalogueSkus,exportCatalogue} from './catalogue-backup.mjs';
import {catalogueCareReview,catalogueChecksDownload,catalogueChecksDownloadPath,catalogueChecksPanel,catalogueChecksPath,cataloguePhotoReview,catalogueSetup,catalogueWeightReview,launchPanel,parcelWeightBatchAction,parcelWeightBatchPage,parcelWeightBatchPath,pilotPanel} from './launch.mjs';
import {changeHelp,compareHelp,helpHistory,helpPage,helpPanel} from './help.mjs';
import {seoEditor} from './product-seo.mjs';
import {careBatchAction,careBatchPage,careBatchPath,careDetails,careEditor,careTemplatesPath,careTemplatePanel} from './plant-care.mjs';
import {adminOrderSummary} from './order-summary.mjs';
import {reportPanel,reportDownload} from './reports.mjs';
import {checkoutOtpPanel,saveCheckoutOtp} from './checkout-otp.mjs';
import {changeIntegration,integrationPanel} from './integrations.mjs';
import {messagesPanel,saveMessage,testMessage} from './messages.mjs';
import {browseCoupons,compareCouponDraft,couponComparisonPath,couponPreviewPanel,couponPreviewPath,couponsPanel,openCouponPreview,saveCoupon} from './coupons.mjs';
import {editGuide,guideEditor,guidePage,guidesQueue} from './guides.mjs';
import {adminSitemapDownload,generateAdminSitemap,saveSitemapSettings,sitemapPanel} from './sitemap.mjs';
import {changeStorefront,renderHome,storefrontPanel} from './storefront.mjs';
import {returnDecision,returnPanel,returnsQueue} from './returns.mjs';
import {supportDetail,supportQueue,updateSupport} from './support.mjs';
import {advanceOrder,addDemoParcel,correctDemoParcel,cancelOrder,declineRequest,dispatchQueueQuery,orderDetails,ordersPanel,reviewPackedBatch,markBatchPacked} from './orders.mjs';
import {compareDeliveryTestBaskets,deliveryBasketsPanel,deliveryBasketsPath,deleteDeliveryTestBasket,loadDeliveryTestBasket,saveDeliveryBasketExpectation,saveDeliveryTestBasket,deliveryHistory,restoreDeliveryDraft,deliveryPublicationReview,deliveryPreview,testBasket,deliveryPanel,deliveryLines,quoteDelivery,updateDelivery} from './delivery.mjs';
import {recordMovement,inventoryOverview,stockDetail,saveReorderLevel,restockDownload} from './inventory.mjs';
import {escapeHtml as h} from '../public/html.mjs';
import {careTemplates,careTemplate,editCareTemplate,draftCopySource,copyProductDraft,digest,transaction,fail,save,careProfile,productSeo,variantPhotoInfo,saveVariantPhoto,listingState,types,shippingClasses} from './catalogue.mjs';
import {productPage} from './product-page.mjs';

const passphraseFields=`<label>New passphrase<input name="passphrase" type="password" required minlength="15" maxlength="256" autocomplete="new-password"></label>
  <label>Confirm passphrase<input name="confirm" type="password" required maxlength="256" autocomplete="new-password"></label>`;

function recoverySaved(code){
  return screen('Save your local recovery code',`<p>Your passphrase was saved and existing owner sessions were signed out.</p>
  <p>Keep this one-time code offline in a safe place. It will not be shown again. Anyone with your operator name and this code can reset your local passphrase.</p>
  <p><code class="recovery-code">${h(code)}</code></p><p><a href="/admin/login">Continue to local sign-in</a></p>`);
}

function screen(title,content){
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${h(title)} | Hari House</title><link rel="stylesheet" href="/shop.css"></head><body><main class="wrap admin"><a href="/admin">Hari House catalogue</a><h1>${h(title)}</h1>${content}</main></body></html>`;
}
const hidden=(name,value)=>`<input type="hidden" name="${name}" value="${h(value)}">`;
function input(label,name,value='',attrs='required'){
  return `<label>${label}<input name="${name}" value="${h(value??'')}" ${attrs}></label>`;
}
function select(label,name,values,current){
  return `<label>${label}<select name="${name}">${values.map(v=>`<option ${v===current?'selected':''}>${h(v)}</option>`).join('')}</select></label>`;
}
function editor(db,user,listing,variant,context=''){
  const [pack,...note]=(variant?.details??'').split(' · ');
  const action=variant?'edit':listing?'variant':'create';
  return `<form method="post" action="/admin/${listing?listing.id+'/':''}${action}${h(context)}">
    ${hidden('csrf',user.csrf)}${hidden('version',listing?.version??0)}
    ${input('SKU','sku',variant?.id,variant?'readonly':'required maxlength="40"')}
    ${input('Variant name','name',variant?.name)}
    ${select('Listing type','type',Object.keys(types),listing?.type)}
    ${input('Listing care notes','care',listing?.care,'maxlength="400"')}
    ${input('Unit or pack size','pack',pack)}
    ${input('Example use or material','note',note.join(' · '),'maxlength="200"')}
    ${input('Price (INR paise)','price',variant?.price_minor,'type="number" required min="0" step="1"')}
    ${input('Parcel weight (grams, optional)','weight',variant?.parcel_g,`type="number" min="1" step="1"${variant?` id="parcel-weight-${h(variant.id)}"`:''}`)}
    ${select('Shipping class','shipping',shippingClasses,variant?.shipping)}
    ${cancellationRuleSelector(db,variant?.id)}
    <button>Save draft</button></form>`;
}

function signInSetup(db,user,hash,{customerOtpEnabled,smtpCapturePort}){
 const cfg=aliasSettings(db,user,hash);
 const aliasForm=cfg.fresh&&cfg.enrolled?`<form method="post" action="/admin/sign-in-setup">
  ${hidden('csrf',user.csrf)}${hidden('revision',cfg.revision)}
  <label>Admin email label<input type="email" name="email" maxlength="254" autocomplete="off" value="${h(cfg.email??'')}"></label>
  <p>Leave it blank to remove the label. A change signs out your other Admin sessions.</p><button>Save Admin email label</button></form>`:
  cfg.enrolled?'<p><a href="/admin/login">Sign in again as owner</a> to change the label.</p>':
  '<p><a href="/admin/owner-access">Set an owner passphrase first</a> before adding a label.</p>';
 return `<p><a href="/admin/operations">Back to Store operations</a></p><div class="operations-grid">
 <section><h2>Customer sign-in</h2><p>New orders require a shopper account. Guest checkout is off.</p>
 <ul><li>Local sample sign-in: ${customerOtpEnabled&&smtpCapturePort!==null?'enabled with local test inbox':'off or test inbox missing'}.</li>
 <li><a href="/admin/integrations/google-signin">Google sign-in setup</a>: not connected.</li>
 <li>Phone OTP: not connected. The local inbox test sends no SMS.</li></ul></section>
 <section><h2>Separate Admin sign-in</h2><p>Use your local owner passphrase with either the operator name or your private Admin email label. The label is not a verified mailbox, Google sign-in, or passwordless access. Nothing is emailed.</p>
 <p><strong>Current label:</strong> ${cfg.email?h(cfg.email):'Not set'}.</p>${aliasForm}
 <p>Keep your operator name for the local recovery-code flow. Staff still use separate access codes.</p></section></div>`;
}

function copyListingEditor(source,user){
 const sku=h(source.id), target='/admin/copy-listing/'+sku;
 const price=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(source.price_minor/100);
 return `<p><a href="/admin/listing/${h(source.listing_id)}">Back to source listing</a></p>
 <p>Copy one product variant from its working revision into a separate, unpublished listing. The source stays unchanged.</p>
 <section><h2>What this copies</h2>
 <p><strong>${h(source.name)}</strong> · SKU ${sku} · ${h(types[source.type])}</p>
 <p>${h(source.details)} · ${h(price)} · Shipping class: ${h(source.shipping)}${source.parcel_g?` · ${source.parcel_g} g`:''}</p>
 ${source.care?`<p>Care notes: ${h(source.care)}</p>`:''}${careDetails(source.profile)}
 <p>Cancellation rule: ${h(source.cancellationRule?.title??'Store default')}.</p></section>
 <p>Stock, photos, search overrides, other variants and order history aren’t copied. Review the new draft before publishing.</p>
 <form method="post" action="${target}">
 ${hidden('csrf',user.csrf)}${hidden('version',source.version)}${hidden('rule_version',source.cancellationRule?.revision??'')}
 ${input('New SKU','sku','','required maxlength="40" pattern="[a-z][a-z0-9\\-]*"')}
 ${input('New product name','name','','required maxlength="100"')}
 <button>Create separate draft</button></form>`;
}

async function readForm(req,maxBytes=16384){
  if(req.headers['content-type']?.split(';')[0]!=='application/x-www-form-urlencoded')throw fail(415,'Expected a form.');
  const chunks=[];let size=0;
  for await(const chunk of req){
    size+=chunk.length;
    if(size>maxBytes)throw fail(413,'Form too large.');
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString());
}

export async function admin(db,req,res,path,headers,{origin=null,now=Date.now,smtpCapturePort=null,integrationRefs={},customerOtpEnabled=false}={}){
  const host=req.headers.host??'';
  const local=/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)&&['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
  const reply=(status,html)=>res.writeHead(status,{...headers,'Content-Type':'text/html; charset=utf-8','Referrer-Policy':'same-origin','X-Robots-Tag':'noindex, nofollow'}).end(html);
  const redirect=location=>res.writeHead(303,{...headers,Location:location}).end();
  if(!local)return reply(404,screen('Page unavailable',''));
  try{
    const post=req.method==='POST';
    if(!post && req.method!=='GET')throw fail(405,'Method unavailable.');
    if(post && req.headers.origin!==(req.socket.encrypted?'https://':'http://')+host)throw fail(403,'Open the local admin form.');
    if(path==='/admin/owner-recovery'){
      if(!post)return reply(200,screen('Recover local owner access',`<p>Use the one-time code you saved when setting up local owner access. This does not send email or SMS.</p>
        <form method="post"><label>Operator name<input name="name" required maxlength="32" autocomplete="username"></label>
        <label>Recovery code<input name="code" type="password" required minlength="64" maxlength="64" autocomplete="off" spellcheck="false"></label>
        ${passphraseFields}<button>Reset local passphrase</button></form><p><a href="/admin/login">Back to local sign-in</a></p>`));
      const code=await recoverOwner(db,await readForm(req));
      res.setHeader('Set-Cookie','__Host-hari=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0');
      return reply(200,recoverySaved(code));
    }
    if(path==='/admin/login'||path==='/admin/passphrase-login'){
      if(!post)return reply(200,screen('Local sign-in','<form method="post" action="/admin/login"><label>One-time code<input name="code" type="password" required autocomplete="off"></label><button>Sign in</button></form><h2>Enrolled owner</h2><form method="post" action="/admin/passphrase-login"><label>Operator name or Admin email label<input name="name" required maxlength="254" autocomplete="username" autocapitalize="none" spellcheck="false"></label><label>Passphrase<input type="password" name="passphrase" required maxlength="256" autocomplete="current-password"></label><button>Sign in with passphrase</button></form><p><a href="/admin/owner-recovery">Forgot your owner passphrase?</a></p>'));
      const form=await readForm(req);
      const session=path==='/admin/passphrase-login'?await passphraseLogin(db,form):transaction(db,()=>{
        const ticket=db.prepare('DELETE FROM tickets WHERE hash=? AND expires>? RETURNING actor').get(digest(form.get('code')??''),Date.now());
        if(!ticket||db.prepare('SELECT 1 FROM staff_access WHERE actor=? AND disabled=1').get(ticket.actor))
          throw fail(401,'Code invalid or expired.');
        return issueSession(db,ticket.actor,true);
      });
      res.setHeader('Set-Cookie','__Host-hari='+session+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=3600');
      return redirect('/admin');
    }
    const cookie=/(?:^|;\s*)__Host-hari=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie??'');
    const user=cookie&&db.prepare('SELECT o.*,s.csrf FROM sessions s JOIN operators o ON o.name=s.actor WHERE s.hash=? AND s.expires>? AND NOT EXISTS (SELECT 1 FROM staff_access a WHERE a.actor=o.name AND a.disabled=1)').get(digest(cookie[1]),Date.now());
    if(!user) return reply(401,screen('Sign-in required','<a href="/admin/login">Sign in locally</a>'));
    if(path==='/admin/catalogue-backup/rehearse')return await adminRehearsal(req,res,headers,user);
    if(path==='/admin/operations-backup/rehearse'||path==='/admin/operations-backup/recovered-copy')
      return await adminRehearsal(req,res,headers,user,{db,hash:digest(cookie[1]),downloadCopy:path.endsWith('/recovered-copy')});
    const query=new URL(req.url,'http://localhost').searchParams,context=listingCatalogueContext(query);
    const photo=/^\/admin\/photos\/([a-z][a-z0-9-]{0,39})(?:\/(upload|remove))?$/.exec(path);
    if(photo&&post&&photo[2]==='upload'){
      const listing=await receivePhoto(db,req,user,photo[1]);
      return res.writeHead(200,{...headers,'Content-Type':'application/json; charset=utf-8','X-Robots-Tag':'noindex'})
        .end(JSON.stringify({location:'/admin/listing/'+listing}));
    }
    if(photo&&!post&&!photo[2]){
      const image=photoBytes(db,photo[1],true);
      if(!image)throw fail(404,'Draft photo not found.');
      return res.writeHead(200,{...headers,'Content-Type':'image/jpeg','X-Robots-Tag':'noindex'}).end(image);
    }
    if(path===worksheetPath||path===worksheetPath+'/download'||path===worksheetPath+'/protected-download'){
      if(post)throw fail(405,'Open the worksheet using GET.');
      if(path===worksheetPath)return reply(200,screen('Stocktake worksheets',stocktakeWorksheet(db,req,user,false)));
      const file=stocktakeWorksheet(db,req,user,path.endsWith('/protected-download')?'protected':true,now());
      return res.writeHead(200,{...headers,'Content-Type':'text/csv; charset=utf-8',
        'Content-Disposition':'attachment; filename="'+file.filename+'"','X-Robots-Tag':'noindex, nofollow','Cache-Control':'private, no-store'}).end(file.csv);
    }
    const csvOpening=path===openingCsvPath,openingSample=path===openingCsvPath+'/sample';
    const protectedCount=path===csvCountPath+'/protected';
    const csvReceipt=path===csvReceiptPath,csvCount=path===csvCountPath||protectedCount,csvStock=csvReceipt||csvCount||csvOpening;
    const countSample=path===csvCountPath+'/sample';
    if(csvStock||openingSample||countSample||path===csvReceiptPath+'/sample'){
      if(user.role!=='owner')throw fail(403,'Owner access required.');
      if(path.endsWith('/sample')){
        if(post)throw fail(405,'Download the sample using GET.');
        let filename='receipt-sample.csv',sample='sku,quantity\r\nbasil,5\r\npot,2\r\n';
        if(openingSample||countSample){
          filename=openingSample?'opening-stock-sample.csv':'physical-count-sample.csv';
          sample=(openingSample?'sku,opening_units':'sku,counted_units')+'\r\nbasil,0\r\npot,2\r\n';
        }
        return res.writeHead(200,{...headers,'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="'+filename+'"','X-Robots-Tag':'noindex'}).end(sample);
      }
      if(csvOpening&&!post)return reply(200,screen('Upload opening stock CSV',openingCsvPage(user)));
      if(!post)return reply(200,screen(protectedCount?'Upload protected worksheet':csvCount?'Upload physical stock counts':'Upload stock receipt CSV',csvReceiptPage(user,csvCount,protectedCount)));
    }
    const upload=csvStock&&req.headers['content-type']?.split(';')[0]==='multipart/form-data';
    const bulkImport=path==='/admin/bulk-products/preview'||path==='/admin/bulk-products/create';
    if(bulkImport&&user.role!=='owner')throw fail(403,'Only the owner can import draft products.');
    const form=post?(upload?await readReceiptUpload(req):await readForm(req,bulkImport?bulkFormBytes:csvStock?65536:16384)):null;
    if(csvStock&&!upload&&form.get('action')!=='confirm')throw fail(415,'Upload a CSV file before confirmation.');
    const parts=path.split('/').slice(2);
    const orderRoute=/^\/admin\/orders\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(\/(?:packing-slip|summary|parcel-add|parcel-correction|cancel|item-decision|approve-request|decline-request))?$/.exec(path);
    const cancellationRuleRoute=/^\/admin\/cancellation-conditions\/rules(?:\/([1-9][0-9]{0,8})(?:\/(save|publish))?)?$/.exec(path);
    const packagingPresetRoute=/^\/admin\/packaging-presets\/([1-9][0-9]{0,8})(?:\/(save|archive|restore))?$/.exec(path);
    const careTemplateRoute=/^\/admin\/care-templates\/([1-9][0-9]{0,8})(?:\/(save|archive|restore))?$/.exec(path);
    const copyRoute=/^\/admin\/copy-listing\/([a-z][a-z0-9-]{0,39})$/.exec(path);
    const savedReplyRoute=/^\/admin\/support-replies\/([1-9][0-9]{0,8})(?:\/(save|archive|restore))?$/.exec(path);
    const caseRoute=/^\/admin\/support\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.exec(path);
    const returnRoute=/^\/admin\/returns\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.exec(path);
    const guideRoute=/^\/admin\/guides\/([a-z][a-z0-9-]{0,59})(?:\/(save|publish|unpublish|preview))?$/.exec(path);
    const messageRoute=/^\/admin\/messages\/([a-z]+)(?:\/(save|test))?$/.exec(path);
    const integrationRoute=/^\/admin\/integrations\/([a-z0-9-]+)(?:\/(save|check))?$/.exec(path);
    const policyRoute=/^\/admin\/policies\/([a-z]+)(?:\/(save|publish|unpublish|preview|compare|history|restore))?$/.exec(path);
    const integrationContext={origin,refs:integrationRefs,smtpCapturePort};
    if(post){
      if(form.get('csrf')!==user.csrf)throw fail(403,'Invalid form token.');
      if(path===launchPreparationPath){
        const key=saveLaunchPreparation(db,user,form,now());
        return redirect(launchPreparationPath+'#prep-'+key);
      }
      if(csvCount||path===countPath){
        const result=countAction(db,user,form,now(),csvCount,protectedCount);
        return reply(200,screen(result.saved?'Physical counts confirmed':'Review physical counts',result.html));
      }
      if(csvReceipt||path===receiptPath){
        const result=receiptAction(db,user,form,now(),csvReceipt);
        return reply(200,screen(result.saved?'Receipt recorded':'Review batch receipt',result.html));
      }
      if(path===parcelWeightBatchPath){
        const result=parcelWeightBatchAction(db,user,form,now());
        return reply(200,screen(result.saved?'Parcel weights saved to drafts':'Review packed weights',result.html));
      }
      if(path===openingBatchPath||csvOpening){
        const result=openingBatchAction(db,user,form,now(),csvOpening);
        return reply(200,screen(result.saved?'Opening counts saved':'Review opening counts',result.html));
      }
      if(copyRoute){
        const id=copyProductDraft(db,user,copyRoute[1],form);
        return redirect('/admin/listing/'+id);
      }
      if(path===packagingPresetsPath+'/create'||packagingPresetRoute?.[2]){
        const id=changePackagingPreset(db,user,packagingPresetRoute?.[1],form,packagingPresetRoute?.[2]??'create');
        return redirect(packagingPresetsPath+'/'+id);
      }
      if(path===careBatchPath){
        const result=careBatchAction(db,user,form,now());
        return reply(200,screen(result.saved?'Growing requirements saved':'Review care template batch',result.html));
      }
      if(path===careTemplatesPath+'/create'||careTemplateRoute?.[2]){
        const id=editCareTemplate(db,user,careTemplateRoute?.[1],form,careTemplateRoute?.[2]??'create');
        return redirect(careTemplatesPath+'/'+id);
      }
      if(path===cancellationSettingsPath+'/rules/new'||cancellationRuleRoute?.[2]){
        const id=editCancellationRule(db,user,cancellationRuleRoute?.[1],cancellationRuleRoute?.[2]??'new',form);
        return redirect(cancellationSettingsPath+'/rules/'+id);
      }
      if([cancellationSettingsPath+'/save',cancellationSettingsPath+'/publish'].includes(path)){
        saveCancellationConditions(db,user,form,parts[1]);
        return redirect(cancellationSettingsPath);
      }
      if(path==='/admin/sign-in-setup'){
        saveOwnerAlias(db,user,digest(cookie[1]),form);
        return redirect(path);
      }
      if(path==='/admin/staff-access'){
        const issued=manageStaff(db,user,digest(cookie[1]),form);
        return issued?reply(200,screen('Local staff sign-in code',staffCodePanel(issued))):redirect(path);
      }
      if(path==='/admin/owner-access'){
        const recovery=await enroll(db,user,digest(cookie[1]),form);
        res.setHeader('Set-Cookie','__Host-hari=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0');
        return recovery?reply(200,recoverySaved(recovery)):redirect('/admin/login');
      }
      if(photo?.[2]==='remove'){
        const listing=saveVariantPhoto(db,user,photo[1],form.get('version'),null,null);
        return redirect('/admin/listing/'+listing+context);
      }
      if(path==='/admin/logout'){
        db.prepare('DELETE FROM sessions WHERE hash=?').run(digest(cookie[1]));
        res.setHeader('Set-Cookie','__Host-hari=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0');
        return redirect('/admin/login');
      }
      if(parts.length===3&&parts[0]==='inventory'&&parts[2]==='threshold'){
        saveReorderLevel(db,user,parts[1],form);
        return redirect('/admin/inventory/'+encodeURIComponent(parts[1]));
      }
      if(parts.length===2&&parts[0]==='inventory'){
        recordMovement(db,user,parts[1],form);
        return redirect(path);
      }
      if(returnRoute){
        returnDecision(db,user,returnRoute[1],form);
        return redirect(path);
      }
      if(path===savedRepliesPath+'/create'||savedReplyRoute?.[2]){
        const id=editSavedReply(db,user,savedReplyRoute?.[1],form,savedReplyRoute?.[2]??'create');
        return redirect(savedRepliesPath+'/'+id);
      }
      if(caseRoute){
        updateSupport(db,user,caseRoute[1],form);
        return redirect(path);
      }
      if(path===batchPackedPath||path===batchStartPath){
        const start=path===batchStartPath,action=form.get('action');
        try{
          if(start&&action==='sheet')return reply(200,packingList(db,user,form,{packingOnly:true}));
          if(action==='review')return reply(200,screen('Review packing update',batchPackedReview(user,reviewPackedBatch(db,user,form,start),start)));
          if(action==='confirm')return reply(200,screen('Packing updated',batchPackedResult(markBatchPacked(db,user,form,start),start,user)));
          throw fail(422,'Choose review or confirm.');
        }catch(error){
          if(!error.status)throw error;
          if(start&&action==='sheet')return reply(error.status,screen('Packing list not generated',`<p role="alert">${h(error.message)}</p><a href="/admin/orders/pick-list?skip_pending=1">Open packing list</a>`));
          return reply(error.status,screen('Packing was not updated',`<p role="alert">${h(error.message)}</p><a href="${path}">Choose orders again</a>`));
        }
      }
      if(path==='/admin/orders/pick-list'){
        try{return reply(200,packingList(db,user,form));}
        catch(error){
          if(error.status!==409)throw error;
          const retry=path+(form.get('skip_pending')==='1'?'?skip_pending=1':'');
          return reply(409,screen('Packing list not generated',`<p role="alert">${h(error.message)}</p><a href="${retry}">Choose orders again</a>`));
        }
      }
      if(['/parcel-add','/parcel-correction'].includes(orderRoute?.[2])){
        const location='/admin/orders/'+orderRoute[1];
        try{(orderRoute[2]==='/parcel-add'?addDemoParcel:correctDemoParcel)(db,user,orderRoute[1],form);}
        catch(error){
          if(!error.status)throw error;
          return reply(error.status,screen('Parcel details not changed',`<p role="alert">${h(error.message)}</p><a href="${location}">Reopen order</a>`));
        }
        return redirect(location);
      }
      if(orderRoute?.[2]==='/item-decision'){
        decideItem(db,user,orderRoute[1],form);
        return redirect('/admin/orders/'+orderRoute[1]);
      }
      if(orderRoute?.[2]==='/decline-request'){
        declineRequest(db,user,orderRoute[1],form);
        return redirect('/admin/orders/'+orderRoute[1]);
      }
      if(['/approve-request','/cancel'].includes(orderRoute?.[2])){
        cancelOrder(db,user,orderRoute[1],form,orderRoute[2]==='/approve-request');
        return redirect('/admin/orders/'+orderRoute[1]);
      }
      if(orderRoute&&!orderRoute[2]){
        const queue=dispatchQueueQuery(req);
        try{advanceOrder(db,user,orderRoute[1],form);}
        catch(error){
          if(!queue||![409,422].includes(error.status))throw error;
          return reply(error.status,screen('Order not updated',`<p role="alert">${h(error.message)}</p>
           <a href="${path}${h(queue)}">Reopen order</a> · <a href="/admin/orders${h(queue)}">Back to dispatch queue</a>`));
        }
        return redirect(path+queue);
      }
      const action=parts.at(-1);
      if(path==='/admin/demo-payment/save'){
        saveDemoPaymentSettings(db,user,form);
        return redirect('/admin/demo-payment');
      }
      if(path==='/admin/checkout-otp/save'){
        saveCheckoutOtp(db,user,form,customerOtpEnabled&&smtpCapturePort!==null);
        return redirect('/admin/checkout-otp');
      }
      if(integrationRoute?.[2]){
        changeIntegration(db,user,integrationRoute[1],form,integrationRoute[2],integrationContext);
        return redirect('/admin/integrations/'+integrationRoute[1]);
      }
      if(messageRoute?.[2]==='save'){
        saveMessage(db,user,messageRoute[1],form);
        return redirect('/admin/messages/'+messageRoute[1]);
      }
      if(messageRoute?.[2]==='test'){
        await testMessage(db,user,messageRoute[1],form,smtpCapturePort,now);
        return redirect('/admin/messages/'+messageRoute[1]);
      }
      if([couponPreviewPath+'/quote',couponPreviewPath+'/search'].includes(path))
        return reply(200,screen('Preview a demo coupon',couponPreviewPanel(db,user,form,now(),path.endsWith('/quote'))));
      if(path===couponComparisonPath)return reply(200,screen('Compare demo coupon edits',compareCouponDraft(db,user,form,now())));
      if(path==='/admin/coupons/save'){
        const code=saveCoupon(db,user,form);
        return redirect('/admin/coupons/'+encodeURIComponent(code));
      }
      if(path==='/admin/guides/create'||(guideRoute&&['save','publish','unpublish'].includes(guideRoute[2]))){
        const slug=editGuide(db,user,path==='/admin/guides/create'?null:guideRoute[1],form,path==='/admin/guides/create'?'create':guideRoute[2]);
        return redirect('/admin/guides/'+encodeURIComponent(slug));
      }
      if(path==='/admin/sitemap-save'){
        saveSitemapSettings(db,user,form,origin);
        return redirect('/admin/sitemap');
      }
      if(path==='/admin/sitemap-rebuild'){
        generateAdminSitemap(db,user,form,origin,now());
        return redirect('/admin/sitemap');
      }
      if(path===listingUpdatesPath+'/preview')return reply(200,screen('Review listing updates',previewDraftPublication(db,user,form,now(),true)));
      if(path===listingUpdatesPath+'/confirm')return reply(200,screen('Listing updates published',confirmDraftPublication(db,user,form,now(),true)));
      if(path==='/admin/publish-drafts/preview')return reply(200,screen('Review draft publication',previewDraftPublication(db,user,form,now())));
      if(path==='/admin/publish-drafts/confirm')return reply(200,screen('Draft listings published',confirmDraftPublication(db,user,form,now())));
      if(path==='/admin/bulk-products/preview')return reply(200,screen('Preview draft products',bulkPreview(db,user,form,now())));
      if(path==='/admin/bulk-products/create')return reply(201,screen('Draft products created',bulkCreate(db,user,form,now())));
      if(path==='/admin/operations-backup'){
        const file=exportOperationsBackup(db,user,digest(cookie[1]),now());
        return res.writeHead(200,{...headers,'Content-Type':'application/json; charset=utf-8',
          'Content-Disposition':'attachment; filename="'+file.filename+'"','Content-Length':file.bytes,
          'X-Robots-Tag':'noindex, nofollow'}).end(file.content);
      }
      if(path==='/admin/catalogue-backup/photos'){
        const file=exportProductPhotos(db,user,now());
        return res.writeHead(200,{...headers,'Content-Type':'application/zip','Content-Length':file.content.length,
          'Content-Disposition':'attachment; filename="'+file.filename+'"','X-Robots-Tag':'noindex, nofollow'}).end(file.content);
      }
      if(path==='/admin/catalogue-backup/download'){
        const file=exportCatalogue(db,user,now());
        return res.writeHead(200,{...headers,'Content-Type':'application/json; charset=utf-8',
          'Content-Disposition':'attachment; filename="'+file.filename+'"','X-Robots-Tag':'noindex, nofollow'}).end(file.content);
      }
      if(path===policyBackupPath){
        const file=exportPolicyBackup(db,user,digest(cookie[1]),now());
        return res.writeHead(200,{...headers,'Content-Type':'application/json; charset=utf-8','Content-Length':file.bytes,
          'Content-Disposition':'attachment; filename="'+file.filename+'"','X-Robots-Tag':'noindex, nofollow'}).end(file.content);
      }
      if(policyRoute&&['save','publish','unpublish','restore'].includes(policyRoute[2])){
        changePolicy(db,user,policyRoute[1],form,policyRoute[2]);
        return redirect('/admin/policies/'+policyRoute[1]);
      }
      if(['/admin/help/save','/admin/help/publish','/admin/help/restore'].includes(path)){
        changeHelp(db,user,form,parts[1]);
        return redirect('/admin/help');
      }
      if(parts.length===1&&['storefront-save','storefront-publish','storefront-restore'].includes(action)){
        changeStorefront(db,user,form,action);
        return redirect('/admin/storefront');
      }
      if(parts.length===1&&['delivery-preview-setup','delivery-compare'].includes(action))
        return reply(200,screen('Preview delivery rule',deliveryPreview(db,user,form,action==='delivery-compare')));
      if(parts.length===1&&['delivery-review-search','delivery-review-compare'].includes(action))
        return reply(200,screen('Review delivery changes',deliveryPublicationReview(db,user,now(),form,action==='delivery-review-compare')));
      if(action==='delivery-search'&&parts.length===1)return reply(200,screen('Demo delivery',deliveryPanel(db,user,null,form)));
      if(action==='delivery-test'&&parts.length===1){
        const items=testBasket(form);
        return reply(200,screen('Demo delivery',deliveryPanel(db,user,quoteDelivery(db,form.get('pin'),deliveryLines(db,items),{draft:true}),form)));
      }
      if(path===deliveryBasketsPath+'/compare')return reply(200,screen('Compare saved delivery baskets',compareDeliveryTestBaskets(db,user,form)));
      if(path===deliveryBasketsPath+'/expectation'){
        saveDeliveryBasketExpectation(db,user,form);
        return redirect(deliveryBasketsPath);
      }
      if(path===deliveryBasketsPath+'/save'){
        const id=saveDeliveryTestBasket(db,user,form);
        return redirect('/admin/delivery-review?basket='+id+'#saved-basket');
      }
      if(path===deliveryBasketsPath+'/remove'){
        deleteDeliveryTestBasket(db,user,form);
        return redirect(deliveryBasketsPath);
      }
      if(path==='/admin/delivery-restore'){
        restoreDeliveryDraft(db,user,form,now());
        return redirect('/admin/delivery-review');
      }
      if(parts.length===1&&['delivery-save','delivery-delete','delivery-publish'].includes(action)){
        updateDelivery(db,user,form,action,now());
        return redirect('/admin/delivery');
      }
      if(!(path==='/admin/create'||(parts.length===2&&/^[a-z][a-z0-9-]{0,39}$/.test(parts[0])&&['edit','variant','publish','unpublish','care-profile','apply-care-template','apply-packaging-preset','product-seo'].includes(action))))throw fail(404,'Action not found.');
      const id=save(db,user,parts.length===2?parts[0]:null,form,action);
      const sku=encodeURIComponent(form.get('sku'));
      const focus=['care-profile','apply-care-template'].includes(action)?'#growing-requirements':
        action==='apply-packaging-preset'?'#packaging-'+sku:action==='product-seo'?'#seo-'+sku:'';
      const suffix=action==='product-seo'?context+(context?'&':'?')+'seo='+sku:context;
      return redirect('/admin/listing/'+id+suffix+focus);
    }
    if(path===receiptHistoryPath)return reply(200,screen('Incoming stock receipt history',receiptHistory(db,req,user,now())));
    if(path===receiptHistoryPath+'/download'){
      const file=receiptHistory(db,req,user,now(),true);
      return res.writeHead(200,{...headers,'Content-Type':'text/csv; charset=utf-8',
        'Content-Disposition':'attachment; filename="'+file.filename+'"','X-Robots-Tag':'noindex, nofollow'}).end(file.csv);
    }
    if(path===couponReportPath+'/download'){
      const file=couponReportDownload(db,req,user,now());
      return res.writeHead(200,{...headers,'Content-Type':'text/csv; charset=utf-8',
        'Content-Disposition':'attachment; filename="'+file.filename+'"','X-Robots-Tag':'noindex, nofollow'}).end(file.csv);
    }
    if(path===couponReportPath)return reply(200,screen('Demo coupon redemption report',couponReport(db,req,user,now())));
    if(path==='/admin/reports/cancellations')return reply(200,screen('Demo cancellation report',cancellationReport(db,req,user,now())));
    if(path==='/admin/reports/orders/download'||path==='/admin/reports/cancellations/download'){
      const file=path==='/admin/reports/orders/download'?reportDownload(db,req,user,now()):cancellationReport(db,req,user,now(),true);
      return res.writeHead(200,{...headers,'Content-Type':'text/csv; charset=utf-8',
        'Content-Disposition':'attachment; filename="'+file.filename+'"','X-Robots-Tag':'noindex, nofollow'}).end(file.csv);
    }
    if(path==='/admin/reports/orders')return reply(200,screen('Demo order report',reportPanel(db,req,user,now())));
    if(path==='/admin/sitemap/download'){
      const file=adminSitemapDownload(db,origin);
      return res.writeHead(200,{...headers,'Content-Type':'application/xml; charset=utf-8',
        'Content-Disposition':'attachment; filename="'+file.filename+'"','X-Robots-Tag':'noindex, nofollow'}).end(file.xml);
    }
    if(path==='/admin/catalogue-backup/current-skus'){
      const skus=currentCatalogueSkus(db,user);
      return res.writeHead(200,{...headers,'Content-Type':'application/json; charset=utf-8',
        'X-Robots-Tag':'noindex, nofollow'}).end(JSON.stringify({skus}));
    }
    if(path===listingUpdatesPath)return reply(200,screen('Publish listing updates',draftPublicationPanel(db,req,user,true)));
    if(path==='/admin/publish-drafts')return reply(200,screen('Publish draft listings',draftPublicationPanel(db,req,user)));
    if(path==='/admin/bulk-products')return reply(200,screen('Bulk draft products',importPanel(user)));
    if(path==='/admin/catalogue-backup')return reply(200,screen('Catalogue backup',backupPanel(user)));
    if(path==='/admin/launch/pilot')return reply(200,screen('Demo pilot walkthrough',pilotPanel(db,req,user,{customerOtpEnabled,smtpCapturePort})));
    if(path===catalogueChecksDownloadPath){
      const file=catalogueChecksDownload(db,req,user,now());
      return res.writeHead(200,{...headers,'Content-Type':'text/csv; charset=utf-8','Cache-Control':'private, no-store',
       'Content-Disposition':'attachment; filename="'+file.filename+'"','X-Robots-Tag':'noindex, nofollow'}).end(file.csv);
    }
    if(path===catalogueChecksPath)return reply(200,screen('Catalogue preparation checks',catalogueChecksPanel(db,req,user)));
    if(path==='/admin/catalogue-setup/growing-requirements')return reply(200,screen('Review growing requirements',catalogueCareReview(db,req,user)));
    if(path===parcelWeightBatchPath)return reply(200,screen('Enter missing parcel weights',parcelWeightBatchPage(db,req,user)));
    if(path==='/admin/catalogue-setup/parcel-weights')return reply(200,screen('Review parcel weights',catalogueWeightReview(db,req,user)));
    if(path==='/admin/catalogue-setup/photos')return reply(200,screen('Review product photos',cataloguePhotoReview(db,req,user)));
    if(path==='/admin/catalogue-setup')return reply(200,screen('Catalogue setup',catalogueSetup(db,user)));
    if(path===saplingPilotPath)return reply(200,screen('Sapling delivery pilot checklist',saplingPilotPanel(user)));
    if(path===launchChecklistPath)return reply(200,launchChecklistPage(db,user,now()));
    if(path===launchPreparationPath)return reply(200,screen('Launch preparation notes',launchPreparationPanel(db,user)));
    if(path==='/admin/launch')return reply(200,screen('Launch readiness',launchPanel(db,user,{origin,smtpCapturePort,customerOtpEnabled})));
    if(path===policyBackupPath)return reply(200,screen('Private store policy backup',policyBackupPanel(db,user,digest(cookie[1]))));
    if(path==='/admin/policies')return reply(200,screen('Store policies',policyPanel(db,user)));
    if(policyRoute?.[2]==='history')return reply(200,screen('Published policy history',policyHistory(db,user,policyRoute[1],query)));
    if(policyRoute?.[2]==='compare')return reply(200,screen('Compare store policy wording',comparePolicy(db,user,policyRoute[1])));
    if(policyRoute?.[2]==='preview')return reply(200,policyPage(db,policyRoute[1],true));
    if(policyRoute&&!policyRoute[2])return reply(200,screen('Edit store policy',policyPanel(db,user,policyRoute[1])));
    if(path==='/admin/help')return reply(200,screen('Help & Contact settings',helpPanel(db,user)));
    if(path==='/admin/help/history')return reply(200,screen('Published Help & Contact history',helpHistory(db,user,query)));
    if(path==='/admin/help/compare')return reply(200,screen('Compare Help & Contact changes',compareHelp(db,user)));
    if(path==='/admin/help/preview')return reply(200,helpPage(db,true));
    if(path==='/admin/demo-payment')return reply(200,screen('Demo payment settings',demoPaymentPanel(db,user)));
    if(path==='/admin/checkout-otp')return reply(200,screen('Demo checkout OTP policy',checkoutOtpPanel(db,user,customerOtpEnabled&&smtpCapturePort!==null,customerOtpEnabled)));
    if(path==='/admin/integrations')return reply(200,screen('Integration settings',integrationPanel(db,user,null,integrationContext)));
    if(integrationRoute&&!integrationRoute[2])return reply(200,screen('Integration settings',integrationPanel(db,user,integrationRoute[1],integrationContext)));
    if(path==='/admin/messages')return reply(200,screen('Order-message templates',messagesPanel(db,user,null,smtpCapturePort)));
    if(messageRoute&&!messageRoute[2])return reply(200,screen('Demo message template',messagesPanel(db,user,messageRoute[1],smtpCapturePort)));
    if(path===couponPreviewPath)return reply(200,screen('Preview a demo coupon',openCouponPreview(db,user,query,now())));
    if(path==='/admin/coupons')return reply(200,screen('Demo coupons',couponsPanel(db,user,null,null,browseCoupons(db,query,now()))));
    const couponRoute=/^\/admin\/coupons\/([A-Z0-9][A-Z0-9-]{2,23})$/.exec(path);
    if(couponRoute)return reply(200,screen('Demo coupon',couponsPanel(db,user,couponRoute[1])));
    if(path==='/admin/sitemap')return reply(200,screen('Automatic sitemap',sitemapPanel(db,user,origin)));
    if(path==='/admin/guides')return reply(200,screen('Growing guide editor',guidesQueue(db)));
    if(path==='/admin/guides/new')return reply(200,screen('New growing guide',guideEditor(db,user)));
    if(guideRoute?.[2]==='preview')return reply(200,guidePage(db,guideRoute[1],true));
    if(guideRoute&&!guideRoute[2])return reply(200,screen('Edit growing guide',guideEditor(db,user,guideRoute[1])));
    if(path==='/admin/storefront')return reply(200,screen('Storefront editor',storefrontPanel(db,user)));
    if(path==='/admin/storefront/preview')return reply(200,renderHome(db,{preview:true}));
    if(path==='/admin/returns')return reply(200,screen('Demo return reviews',returnsQueue(db,req)));
    if(returnRoute)return reply(200,screen('Demo return review',returnPanel(db,user,returnRoute[1])));
    if(path==='/admin/support')return reply(200,screen('Demo order support',supportQueue(db,req)));
    if(path===savedRepliesPath||savedReplyRoute&&!savedReplyRoute[2])
      return reply(200,screen('Saved support replies',savedRepliesPanel(db,user,savedReplyRoute?.[1]??null)));
    if(caseRoute)return reply(200,screen('Demo support case',supportDetail(db,user,caseRoute[1])));
    if(path===batchStartPath)return reply(200,screen('Start packing in batches',batchPackedPanel(db,req,user,true)));
    if(path===batchPackedPath)return reply(200,screen('Mark orders packed',batchPackedPanel(db,req,user)));
    if(path==='/admin/orders/pick-list')return reply(200,screen('Build a packing list',pickListPanel(db,req,user)));
    if(cancellationRuleRoute&&!cancellationRuleRoute[2])return reply(200,screen('Product cancellation rules',cancellationRulePanel(db,user,cancellationRuleRoute[1]??null)));
    if(path===cancellationSettingsPath)return reply(200,screen('Cancellation conditions',cancellationConditionsPanel(db,user)));
    if(path==='/admin/orders')return reply(200,screen('Demo orders',ordersPanel(db,req,user)));
    if(['/parcel-add','/parcel-correction'].includes(orderRoute?.[2]))throw fail(405,'Use the parcel form on the order page.');
    if(['/item-decision','/approve-request','/decline-request','/cancel'].includes(orderRoute?.[2]))throw fail(405,'Use the cancellation form on the order page.');
    if(orderRoute?.[2]==='/summary')return reply(200,adminOrderSummary(db,orderRoute[1]));
    if(orderRoute)return reply(200,screen(orderRoute[2]?'Packing slip':'Order '+orderRoute[1].slice(0,8).toUpperCase(),orderDetails(db,user,orderRoute[1],!!orderRoute[2],dispatchQueueQuery(req))));
    if(path==='/admin/delivery-history')return reply(200,screen('Published rule history',deliveryHistory(db,user,req,now())));
    if(path===deliveryBasketsPath)return reply(200,screen('Saved delivery test baskets',deliveryBasketsPanel(db,user)));
    if(path==='/admin/delivery-review'){
      const raw=new URL(req.url,'http://localhost').searchParams.get('basket');
      const saved=raw===null?null:loadDeliveryTestBasket(db,user,raw);
      return reply(200,screen('Review delivery changes',deliveryPublicationReview(db,user,now(),saved?.form,Boolean(saved),saved?.name)));
    }
    if(path==='/admin/delivery')return reply(200,screen('Demo delivery',(user.role==='owner'?`<p><a href="${saplingPilotPath}">Sapling delivery pilot checklist</a></p>`:'')+deliveryPanel(db,user)));
    if(path==='/admin/inventory/restock.csv'){
      const file=restockDownload(db,req,user,now());
      return res.writeHead(200,{...headers,'Content-Type':'text/csv; charset=utf-8',
        'Content-Disposition':'attachment; filename="'+file.filename+'"','X-Robots-Tag':'noindex, nofollow'}).end(file.csv);
    }
    if(path===countPath)return reply(200,screen('Review counted stock',receiptPage(db,req,user,true)));
    if(path===receiptPath)return reply(200,screen('Receive a batch of stock',receiptPage(db,req,user)));
    if(path===openingBatchPath)return reply(200,screen('Batch opening stock counts',openingBatchPage(db,req,user)));
    if(path==='/admin/inventory')return reply(200,screen('SKU inventory',inventoryOverview(db,req,user)));
    if(parts.length===2&&parts[0]==='inventory')return reply(200,screen('Stock for '+parts[1],stockDetail(db,user,parts[1])));
    if(path==='/admin/owner-access'){
      const fresh=enrollmentOpen(db,user,digest(cookie[1]));
      const configured=db.prepare('SELECT 1 FROM owner_passphrases WHERE actor=?').get(user.name);
      const hasCode=db.prepare('SELECT 1 FROM owner_recovery WHERE actor=?').get(user.name);
      return reply(200,screen('Local owner access',`<p>Passphrase sign-in is ${configured?'enabled':'off'} for ${h(user.name)}.</p>
        <p>Recovery code is ${hasCode?'set':'not set'}.</p>
        ${fresh?`<form method="post">${hidden('csrf',user.csrf)}<p>Saving signs out all your sessions and replaces any previous recovery code. Use at least 15 characters and at most 256 UTF-8 bytes.</p>
        ${passphraseFields}
        <label><input name="recovery" type="checkbox" value="1"> Generate a one-time recovery code</label>
        <button>Save local passphrase</button></form>`:
        '<p>To enroll or rotate, sign in with a new local owner ticket and open this page within five minutes.</p><a href="/admin/login">Open local sign-in</a>'}`));
    }
    if(path==='/admin/sign-in-setup')return reply(200,screen('Sign-in setup',signInSetup(db,user,digest(cookie[1]),{customerOtpEnabled,smtpCapturePort})));
    if(path==='/admin/staff-access')return reply(200,screen('Staff access',staffPanel(db,user,digest(cookie[1]))));
    if(path==='/admin/operations-backup')return reply(200,screen('Demo operations backup',operationsBackupPanel(db,user,digest(cookie[1]))));
    if(path===packagingPresetsPath||packagingPresetRoute&&!packagingPresetRoute[2]){
      const from=new URL(req.url,'http://localhost').searchParams.get('from');
      const source=path===packagingPresetsPath&&user.role==='owner'&&/^[a-z][a-z0-9-]{0,39}$/.test(from??'')?
        db.prepare('SELECT id,parcel_g AS weight,shipping FROM products WHERE id=?').get(from):null;
      return reply(200,screen('Packaging presets',packagingPresetPanel(db,user,packagingPresetRoute?.[1]??null,source)));
    }
    if(path===careBatchPath)return reply(200,screen('Apply a care template to multiple listings',careBatchPage(db,req,user)));
    if(path===careTemplatesPath||careTemplateRoute&&!careTemplateRoute[2]){
      const row=careTemplateRoute?careTemplate(db,careTemplateRoute[1]):null;
      if(row?.archived&&user.role!=='owner')throw fail(404,'Care template not found.');
      const from=new URL(req.url,'http://localhost').searchParams.get('from');
      const profile=!row&&user.role==='owner'&&/^[a-z][a-z0-9-]{0,39}$/.test(from??'')?careProfile(db,from,true):null;
      return reply(200,screen('Growing care templates',careTemplatePanel(user,careTemplates(db,user.role==='owner'),row,profile?{id:from,profile}:null)));
    }
    if(path==='/admin/operations')return reply(200,screen('Store operations',storeOperations(user)));
    if(path==='/admin'){
      const history=db.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT 40').all();
      return reply(200,screen('Catalogue',`<p>Signed in as ${h(user.name)} · ${h(user.role)}</p>
        <p><a class="pill" href="/admin/operations">Store operations</a></p>
        ${user.role==='owner'?'<a href="/admin/catalogue-setup">Catalogue setup</a> · <a href="/admin/launch">Launch readiness</a> · <a href="/admin/catalogue-backup">Catalogue backup</a> · <a href="/admin/bulk-products">Bulk draft products</a> · <a href="/admin/publish-drafts">Publish draft listings</a> · ':''}<a href="/admin/storefront">Storefront editor</a> · <a href="/admin/help">Help &amp; Contact</a> · <a href="/admin/policies">Store policies</a> · <a href="/admin/guides">Growing guides</a> · <a href="/admin/sitemap">Sitemap</a> · <a href="/admin/coupons">Coupons</a> · <a href="/admin/messages">Order messages</a> · <a href="/admin/integrations">Integrations</a> · <a href="/admin/checkout-otp">Checkout OTP</a> · <a href="/admin/demo-payment">Demo payment</a> · <a href="/admin/orders">Demo orders</a>${user.role==='owner'?' · <a href="/admin/reports/orders">Order report</a>':''} · <a href="/admin/support">Order support</a> · <a href="/admin/returns">Return reviews</a> · <a href="/admin/inventory">SKU inventory</a> · <a href="/admin/delivery">Demo delivery rules</a> · <a href="/admin/new">Create draft</a>${adminCatalogueListings(db,req)}
        <h2>Recent activity</h2><ol>${history.map(r=>`<li>${h(r.at)} UTC · ${h(r.actor)} · ${h(r.action)} · ${h(r.target)}${r.sku?` / ${h(r.sku)}`:''} · v${r.version}</li>`).join('')}</ol>
        <form method="post" action="/admin/logout">${hidden('csrf',user.csrf)}<button>Sign out</button></form>`));
    }
    if(copyRoute)return reply(200,screen('Copy product as draft',copyListingEditor(draftCopySource(db,copyRoute[1]),user)));
    if(path==='/admin/new')return reply(200,screen('Create draft',editor(db,user)));
    if(parts.length===2&&parts[0]==='preview'){
      const p=db.prepare('SELECT p.*,l.care FROM products p JOIN listings l ON l.id=p.listing_id WHERE p.id=?').get(parts[1]);
      if(!p)throw fail(404,'Variant not found.');
      return reply(200,productPage(p,db.prepare('SELECT id,name FROM products WHERE listing_id=?').all(p.listing_id),true,null,careProfile(db,p.listing_id,true),productSeo(db,p.id,true),variantPhotoInfo(db,p.id,true),skuCancellationRule(db,p.id,true)));
    }
    if(parts.length!==2||parts[0]!=='listing')throw fail(404,'Page not found.');
    const l=db.prepare('SELECT * FROM listings WHERE id=?').get(parts[1]);
    if(!l)throw fail(404,'Listing not found.');
    const packagingPresets=availablePackagingPresets(db);
    const variants=db.prepare('SELECT * FROM products WHERE listing_id=? ORDER BY rowid').all(l.id);
    const actions=l.status==='active'?['unpublish']:['publish'];
    if(l.published_version!==null)actions.unshift('publish');
    const openedSeo=query.get('seo');
    const actionLabel={publish:l.retired?'Restore and publish':l.status==='active'?'Publish revision':'Publish listing',unpublish:'Retire listing'};
    return reply(200,screen(l.id,`<p><a href="${h(catalogueReturnHref(context))}">Back to catalogue results</a></p><p>${h(listingState(l))} · Working revision ${l.version}</p>
      ${variants.map(v=>`<section><h2>${h(v.name)}</h2><a href="/admin/preview/${h(v.id)}">Preview ${h(v.id)}</a> · <a href="/admin/copy-listing/${h(v.id)}">Copy as new draft</a>${editor(db,user,l,v,context)}${packagingPresetPicker(user,l,v,packagingPresets,context)}${photoPanel(db,l,v,user,context)}${seoEditor(l,v,user,productSeo(db,v.id,true),v.id===openedSeo,context)}</section>`).join('')}
      ${careEditor(l,user,careProfile(db,l.id,true),careTemplates(db),context)}
      <script src="/product-photo.js" type="module"></script>
      <details><summary>Add variant</summary>${editor(db,user,l,undefined,context)}</details>
      ${user.role==='owner'?actions.map(action=>`<form method="post" action="/admin/${h(l.id)}/${action}${h(context)}">${hidden('csrf',user.csrf)}${hidden('version',l.version)}<button>${actionLabel[action]}</button></form>`).join(''):''}`));
  }catch(error){
    if(!error.status)throw error;
    const recovery=path===launchPreparationPath&&error.status===409?'<a href="/admin/launch/preparation">Reopen launch preparation notes</a>':[deliveryBasketsPath+'/compare',deliveryBasketsPath+'/expectation'].includes(path)&&error.status===409?
      '<a href="/admin/delivery-baskets">Reopen saved test baskets</a>':path==='/admin/delivery-restore'&&error.status===409?
      '<a href="/admin/delivery-history">Reopen published rule history</a>':['/admin/delivery-publish','/admin/delivery-review-compare','/admin/delivery-review-search'].includes(path)&&error.status===409?
      '<a href="/admin/delivery-review">Review the current delivery changes</a>':'<a href="/admin">Reopen catalogue</a>';
    return reply(error.status,screen('Request could not be completed',`<p>${h(error.message)}</p>${recovery}`));
  }
}
