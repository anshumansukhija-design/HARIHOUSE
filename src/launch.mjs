import {fail} from './catalogue.mjs';
import {deliveryState} from './delivery.mjs';
import {sitemapReadiness} from './sitemap.mjs';
import {escapeHtml as h} from '../public/html.mjs';

const launchGaps=[
 ['Real catalogue and stock','Replace sample data with approved product descriptions, images, prices and opening stock.','/admin','Open catalogue'],
 ['Live payments and refunds','No real payment, cash on delivery, refund or reconciliation is implemented in this build.','/admin/integrations/payments','Open payment setup'],
 ['Live delivery and returns','Only synthetic PIN rules exist. Real service areas, carrier fulfilment and return operations are not verified.','/admin/delivery','Open demo delivery rules'],
 ['Customer sign-in and notifications','Local OTP and SMTP capture are not live customer authentication, email or SMS.','/admin/integrations','Open integrations'],
 ['Store policies and support','Review and approve real delivery, returns and privacy wording and verify the support contact. A published demo page does not confirm approval.','/admin/policies','Review store policies'],
 ['Hosting and recovery','Verify production hosting, domain, staff access, monitoring, and a tested backup and restore before opening. The local backup rehearsal is not a production restore.','/admin/operations-backup','Open demo operations backup']
];

function snapshot(db,{origin,smtpCapturePort,customerOtpEnabled}){
 const catalogue=db.prepare(`SELECT (SELECT count(*) FROM public_variants) AS variants,
   (SELECT count(*) FROM listings WHERE status='draft' OR published_version IS NOT NULL) AS drafts,
   (SELECT count(*) FROM public_variants v WHERE NOT EXISTS(SELECT 1 FROM stock_movements m WHERE m.sku=v.id)) AS untracked`).get();
 const contact=db.prepare(`SELECT (json_extract(published,'$.email')<>'' OR json_extract(published,'$.phone')<>'') AS listed,
   draft<>published AS pending FROM help_content WHERE id=1`).get();
 const rules=deliveryState(db).published.length;
 const sitemap=sitemapReadiness(db,origin);
 const policies=db.prepare(`SELECT slug,published IS NOT NULL AS published,
   draft<>coalesce(published,'') AS pending FROM store_policies ORDER BY slug`).all();
 const reviews=db.prepare(`SELECT
  (SELECT count(*) FROM (SELECT order_id FROM buyer_cancel_requests WHERE status='pending'
    UNION SELECT order_id FROM demo_item_requests WHERE status='pending')) AS cancellations,
  (SELECT count(*) FROM demo_return_reviews WHERE state='pending') AS returns`).get();
 const otp=db.prepare('SELECT enabled,scope FROM checkout_otp_settings WHERE id=1').get();
 return {catalogue,contact,rules,sitemap,policies,reviews,originConfigured:Boolean(origin),captureConfigured:smtpCapturePort!==null,
  customerOtpEnabled,checkoutOtp:otp.enabled===1,otpScope:otp.scope};
}

function cards(rows){
 return `<ul class="launch-cards">${rows.map(([title,status,description,path,link])=>`<li>
  <h3>${h(title)}</h3><p class="launch-status">${h(status)}</p><p>${h(description)}</p>
  <p><a href="${h(path)}">${h(link)}</a></p></li>`).join('')}</ul>`;
}

export function launchPanel(db,user,context){
 if(user.role!=='owner')throw fail(403,'Only the owner can view launch readiness.');
 const s=snapshot(db,context);
 const policyLabel={delivery:'Delivery',returns:'Returns',privacy:'Privacy'};
 const local=[
  ['Catalogue',s.catalogue.variants?'Sample catalogue available':'No published products',
    `${s.catalogue.variants} visible variant(s) and ${s.catalogue.drafts} listing(s) with private or unpublished revisions. Counts do not confirm real products or stock.`,'/admin','Open catalogue'],
  ['Inventory tracking',s.catalogue.untracked?'Demo stock counts missing':s.catalogue.variants?'All visible variants tracked':'No visible variants to count',
    `${s.catalogue.untracked} visible variant(s) without a recorded stock count. This is not verification of real stock.`,'/admin/inventory?view=opening','Find SKUs needing an opening count'],
  ['Store policies','Publication only',
    s.policies.map(p=>`${policyLabel[p.slug]??'Policy'}: ${p.published?'published':'not published'}${p.pending?' (unpublished draft)':''}`).join(' · ')+'. Published text has not been reviewed by this check.',
    '/admin/policies','Review store policies'],
  ['Order review',s.reviews.cancellations?'Cancellation requests pending':'No pending demo cancellations',
    `${s.reviews.cancellations} demo order(s) with a pending cancellation request.`,'/admin/orders?pending=1','Review pending cancellations'],
  ['Return review',s.reviews.returns?'Return decisions pending':'No pending demo returns',
    `${s.reviews.returns} demo return proposal(s) awaiting owner review. No real refund or stock movement is performed here.`,'/admin/returns?state=pending','Review pending returns'],
  ['Published support details',s.contact.listed?'Contact details published':'No contact channel published',
    s.contact.pending?'There is an unpublished change. Verify the business contact channel before going live.':'Contact details are optional in the demo and have not been verified by this check.',
    '/admin/help','Open Help & Contact'],
  ['Delivery rules','Synthetic only',`${s.rules} published test rule(s). These cannot validate Indian postal PINs or carrier service.`,'/admin/delivery','Open demo delivery rules'],
  ['Sitemap',s.sitemap.downloadable?'Current XML available':'Generate XML in Admin',
    `Canonical HTTPS setting: ${s.originConfigured?'present, not verified here':'missing'}. Public sitemap setting: ${s.sitemap.enabled?'on':'off'}. That is not proof of indexing.`,'/admin/sitemap','Open sitemap settings'],
  ['Sign-in and checkout verification','Local samples only',
    `Local customer OTP mode: ${s.customerOtpEnabled?'on':'off'}. Test email capture: ${s.captureConfigured?'configured, not tested here':'not configured'}. Checkout OTP policy: ${s.checkoutOtp?(s.customerOtpEnabled&&s.captureConfigured?(s.otpScope==='cod'?'on for COD simulation only':'on for all demo orders'):'selected, but local mode or capture is missing'):'off'}.`,
    '/admin/checkout-otp','Open demo checkout OTP']
 ];
 return `<p class="launch-banner"><strong>Not ready for real orders.</strong> This build can take demo orders only. This page cannot enable live selling.</p>
 <p>A read-only snapshot of local settings. It does not contact providers, check the public internet or record approval.</p>
 <h2>What you can review now</h2>${cards(local)}
 <h2>Required before launch</h2>${cards(launchGaps.map(([title,desc,path,link])=>[title,'Outstanding',desc,path,link]))}`;
}
