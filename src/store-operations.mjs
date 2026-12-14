// Each link opens a GET screen. Its existing forms enforce mutation permissions.
export function storeOperations(user){
 const owner=user.role==='owner';
 const groups=[
  ['Catalogue and stock',owner?'Review private drafts before publishing. Record stock changes against the permanent SKU.':'Prepare product drafts and inspect stock. Publishing and stock movements require the owner.',[
   ['/admin','Edit an existing listing'],['/admin/new','Create a product draft'],['/admin/inventory',owner?'Receive or adjust stock':'Inspect SKU balances'],
   ...(owner?[['/admin/catalogue-setup','Catalogue setup'],['/admin/bulk-products','Import draft products'],['/admin/publish-drafts','Review drafts for publication']]:[])
  ]],
  ['Reusable templates and rules','Set up common information once. To reuse a product, open it in the catalogue and choose Copy as new draft.',[
   ['/admin/packaging-presets',owner?'Manage packaging presets':'Browse packaging presets'],
   ['/admin/care-templates',owner?'Manage growing care templates':'Browse growing care templates'],
   ...(owner?[['/admin/cancellation-conditions/rules','Manage product cancellation rules']]:[]),
   ['/admin/messages','Edit order-message templates'],
   ['/admin/support-replies',owner?'Manage saved support replies':'Browse saved support replies']
  ]],
  ['Delivery rules',owner?'Set coverage and fees for synthetic PINs, then publish the rules.':'Check published test coverage before answering delivery questions.',[
   ['/admin/delivery',owner?'Manage demo delivery rules':'View demo delivery rules']
  ]],
  ['Orders and support',owner?'Review pending cancellations and return proposals before recording a decision.':'Update packing, handle support cases and propose returns. The owner decides cancellations and returns.',[
   ['/admin/orders','Open demo orders'],['/admin/orders/batch-packed','Mark orders packed in batches'],['/admin/orders?pending=1','Review pending cancellation requests'],
   ['/admin/support','Work on support cases'],['/admin/returns','Review return cases'],
   ...(owner?[['/admin/reports/orders','Read order reports']]:[])
  ]],
  ['Storefront and search',owner?'Preview content before publishing it. Use the sitemap screen to review eligible public URLs.':'Draft content for owner publication. Review sitemap eligibility here and edit search details on the listing.',[
   ['/admin/storefront','Edit the homepage'],['/admin/help','Update Help &amp; Contact'],['/admin/policies','Edit store policies'],
   ['/admin/guides','Prepare growing guides'],['/admin/sitemap',owner?'Manage the sitemap':'Inspect the sitemap']
  ]],
  ['Promotions','Use sample offers. Live promotions remain off.',[
   ['/admin/coupons',owner?'Manage demo coupons':'View demo coupons']
  ]],
  ...(owner?[
   ['Integrations and checkout','Check local configuration and test policies. Live payment processing and customer verification still require production setup.',[
    ['/admin/sign-in-setup','Manage sign-in setup'],['/admin/integrations','Review integration settings'],['/admin/checkout-otp','Manage demo checkout verification'],['/admin/demo-payment','Manage simulated payment choices']
   ]],
   ['Backup and recovery','Download and check a private catalogue export or rehearse recovery in memory. Full-store restoration still needs a recovery workflow.',[
    ['/admin/catalogue-backup','Back up the catalogue'],['/admin/operations-backup','Back up demo orders and operations']
   ]]
  ]:[])
 ];
 return `<p>${owner?'Owner workspace':'Staff workspace'} · Local demo store</p>
 ${owner?'<p><a href="/admin/launch">Check launch readiness</a> for current local checks and production blockers. <a href="/admin/owner-access">Manage local owner passphrase</a> for routine sign-in. <a href="/admin/staff-access">Manage local staff access</a> after signing in again. Set up an offline recovery code there. Initial tickets and recovery without a saved code still require terminal access.</p>':''}
 <div class="operations-grid">${groups.map(([title,description,links])=>`<section><h2>${title}</h2><p>${description}</p><ul>${links.map(([href,label])=>`<li><a href="${href}">${label}</a></li>`).join('')}</ul></section>`).join('')}</div>`;
}
