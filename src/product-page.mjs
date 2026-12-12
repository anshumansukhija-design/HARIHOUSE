import {cancellationConditionsText} from './cancellation-conditions.mjs';
import {careDetails} from './plant-care.mjs';
import {escapeHtml} from '../public/html.mjs';

function page(title, content, canonical = '', allowAdd = false, checkDelivery = false, description = '') {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)} | Hari House</title><link rel="stylesheet" href="/shop.css">${canonical}${description?`<meta name="description" content="${escapeHtml(description)}">`:''}${allowAdd?'<script src="/product-cart.js" type="module"></script>':''}${checkDelivery?'<script src="/product-delivery.js" type="module"></script><script src="/saved.js" type="module"></script>':''}</head>
<body><a class="skip" href="#detail">Skip to product information</a>
<header class="wrap mast"><a class="brand" href="/">Hari House</a><a href="/#shop">Garden essentials</a></header>
<main id="detail" class="wrap product-detail">${content}</main></body></html>`;
}

export function missingProduct() {
  return page('Product not found', '<h1>Product not found</h1><p>This link does not match a product in our sample catalogue.</p><a class="pill" href="/#shop">Browse garden essentials</a>');
}

export function productPage(product, variants=[], preview=false, recordedBalance, profile=null, seo={}, photo=null, cancellationRule=null) {
  const [pack, ...notes] = product.details.split(' · ');
  const noteLabel = product.id === 'pot' ? 'Material and design' : 'Example use';
  const price = new Intl.NumberFormat('en-IN', {style: 'currency', currency: 'INR'}).format(product.price_minor / 100);
  const canonical = `<link rel="canonical" href="/products/${encodeURIComponent(product.id)}">`;
  const allowAdd=!preview&&recordedBalance!==0;
  const productAttr=allowAdd?`data-cart-product="${escapeHtml(product.id)}"`:'';
  const stockAttr=allowAdd&&recordedBalance!=null?`data-available="${recordedBalance}"`:'';
  return page(seo.title||product.name, `
    <p class="eyebrow">Sample catalogue · ${escapeHtml(product.category)}</p>
    <h1>${escapeHtml(product.name)}</h1>
    ${photo?`<img class="product-photo" src="${preview?'/admin/photos/'+encodeURIComponent(product.id):'/media/products/'+encodeURIComponent(product.id)+'.jpg'}" alt="${escapeHtml(photo.alt)}">`:''}
    <p>Sample price <strong>${price}</strong></p>
    ${recordedBalance==null?'':`<p>Sample inventory count: ${recordedBalance} units.</p>`}
    ${preview?'':`<div class="product-actions" ${productAttr} ${stockAttr}>
      ${allowAdd?'<button type="button" class="pill" hidden>Add to cart</button><a href="/account" data-cart-signin hidden>Sign in to add to cart</a>':'<p>Currently out of stock.</p>'}
      <a class="pill outline" href="/#cart">View cart</a>
      ${allowAdd?'<p role="status"></p><noscript>Enable JavaScript to use the demo cart.</noscript>':''}</div>`}
    ${preview?'':`<p><a href="/tree-plan#idea=${encodeURIComponent(product.id)}">Save as a planting idea</a></p>`}
    ${preview?'':`<div class="saved-product-actions" data-save-product="${escapeHtml(product.id)}" hidden>
      <button type="button" class="pill outline" aria-pressed="false">Save for later</button>
      <a href="/saved">Saved items</a><a href="/account" data-saved-signin hidden>Sign in to save this item</a><p role="status"></p></div>`}
    ${preview?'':`<section class="product-delivery" data-delivery-product="${escapeHtml(product.id)}" hidden aria-labelledby="product-delivery-title">
      <h2 id="product-delivery-title">Check demo delivery</h2>
      <p id="product-delivery-help">Use a six-digit test PIN starting with 0, such as 000000. Do not enter your real PIN.</p>
      <form>
        <label for="product-delivery-pin">Test PIN</label>
        <div><input id="product-delivery-pin" name="pin" inputmode="numeric" value="000000"
          required pattern="0[0-9]{5}" maxlength="6" autocomplete="off" aria-describedby="product-delivery-help">
        <button type="submit" class="pill outline">Check delivery</button></div>
      </form>
      <p role="status"></p>
      <p class="muted">Checks one unit. The cart rechecks all items and calculates the final demo delivery fee.</p>
    </section>`}
    <dl><dt>What’s included</dt><dd>${escapeHtml(pack)}</dd>
    ${notes.length ? `<dt>${noteLabel}</dt><dd>${escapeHtml(notes.join(' · '))}</dd>` : ''}</dl>
    ${cancellationRule?`<details><summary>Cancellation conditions · ${escapeHtml(cancellationRule.title)}</summary>
      ${cancellationConditionsText(cancellationRule,true)}
      <p>For whole-order requests with multiple products, the earliest cutoff applies.</p></details>`:''}
    ${careDetails(profile)}
    ${product.care ? `<h2>Care notes</h2><p>${escapeHtml(product.care)}</p>` : ''}
    ${variants.length>1 ? `<nav aria-label="Product variants"><h2>Choose a variant</h2><ul>${variants.map(v=>`<li><a href="${preview?'/admin/preview/':'/products/'}${encodeURIComponent(v.id)}">${escapeHtml(v.name)}</a></li>`).join('')}</ul></nav>` : ''}
    ${preview?'<p>Private catalogue preview</p><a href="/admin">Back to catalogue</a>':'<a class="pill" href="/#shop">Back to shop</a>'}`, preview?'':canonical,allowAdd,!preview,seo.description);
}
