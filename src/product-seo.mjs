import {escapeHtml as h} from '../public/html.mjs';

export function seoEditor(listing,variant,user,seo={},open=false,context=''){
 const id='seo-'+variant.id;
 return `<details class="product-seo" id="${h(id)}"${open?' open':''}><summary>Search settings for ${h(variant.name)}</summary>
 <p>These settings apply to this variant only. The owner must publish the listing before changes go live.</p>
 <form method="post" action="/admin/${h(listing.id)}/product-seo${h(context)}">
 <input type="hidden" name="csrf" value="${h(user.csrf)}">
 <input type="hidden" name="version" value="${listing.version}">
 <input type="hidden" name="sku" value="${h(variant.id)}">
 <label>Search title<input name="seo_title" maxlength="70" value="${h(seo.title??'')}" placeholder="${h(variant.name)}"></label>
 <label>Search description<textarea name="seo_description" maxlength="160" rows="2">${h(seo.description??'')}</textarea></label>
 <label class="seo-check"><input type="checkbox" name="seo_noindex" ${seo.noindex?'checked':''}> Ask search engines not to index this product page and leave it out of the sitemap</label>
 <p>Buyers can still open the product page. The site-wide sitemap settings still apply.</p>
 <button>Save search settings draft</button></form>
 <section class="seo-preview" aria-label="Saved draft search preview">
 <h3>Saved draft search preview</h3>
 <p><strong>${h(seo.title||variant.name)} | Hari House</strong></p>
 <p>${h('/products/'+variant.id)}</p>
 ${seo.description?`<p>${h(seo.description)}</p>`:'<p>No custom description.</p>'}
 <p>${seo.noindex?'Excluded from the sitemap when published.':'Eligible for the sitemap if product pages are enabled.'}</p>
 </section></details>`;
}
