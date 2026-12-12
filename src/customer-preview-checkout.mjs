import {escapeHtml as h} from '../public/html.mjs';
import {cartShell,previewCartPath} from './customer-preview-cart.mjs';

export const previewCheckoutPath='/auth/customer/checkout';
export const previewReceiptPath='/auth/customer/receipt';
const money=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'});
const dates=new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'});
const format=n=>money.format(n/100);
const link=id=>previewReceiptPath+'?'+new URLSearchParams({id});
const notice='<p><strong>Test only.</strong> No payment, packing, shipment or stock reservation. This receipt is not an invoice.</p>';

function snapshotMarkup(s){
 return `<ul class="summary-lines">${s.lines.map(i=>`<li><div><strong>${h(i.name)}</strong><span>${i.quantity} × ${format(i.unitMinor)}</span></div><strong>${format(i.unitMinor*i.quantity)}</strong></li>`).join('')}</ul>
 <dl class="summary-totals"><dt>Item subtotal</dt><dd>${format(s.subtotalMinor)}</dd><dt>Test delivery</dt><dd>${format(s.shippingMinor)}</dd>
 <dt><strong>Preview total</strong></dt><dd><strong>${format(s.totalMinor)}</strong></dd></dl>`;
}
export function previewCheckoutPage(session,{cart,review,recent},problem=''){
 const csrf=`<input type="hidden" name="csrf" value="${h(session.csrf)}">`;
 return cartShell(`<nav class="order-summary-controls"><a href="${previewCartPath}">Back to cart</a><a href="/auth/customer">Sign-in preview</a></nav>
 <h1>Test checkout</h1>${notice}${problem?`<p role="alert">${h(problem)}</p>`:''}
 ${review&&!review.expired&&!review.stale?`<h2>Review your items and totals</h2>${snapshotMarkup(review.snapshot)}
  <p>Review expires at ${h(dates.format(review.expiresAt))} IST. Nothing is held while you review.</p>
  <form action="${previewCheckoutPath}" method="post">${csrf}<input type="hidden" name="review" value="${h(review.id)}">
  <button name="action" value="confirm">Save test receipt</button></form>`:
  review?`<p>${review.expired?'This review expired.':'Your cart changed.'} Get a new preview before confirming.</p>`:''}
 ${cart.items.length?`<h2>Check test delivery</h2><form action="${previewCheckoutPath}" method="post">${csrf}
   <input type="hidden" name="revision" value="${cart.revision}">
   <label>Test PIN (not your real postal PIN)<input name="pin" value="000000" required inputmode="numeric" pattern="0[0-9]{5}" maxlength="6"></label>
   <button name="action" value="review">Review test checkout</button></form>`:'<p>Your preview cart is empty.</p>'}
 <section><h2>Recent test receipts</h2>${recent.length?`<ul>${recent.map(r=>`<li><a href="${h(link(r.id))}">Test receipt ${h(r.id.slice(0,8).toUpperCase())}</a> · ${h(dates.format(r.createdAt))} IST</li>`).join('')}</ul>`:'<p>No test receipts yet.</p>'}</section>`);
}

export function previewReceiptPage(receipt){
 return cartShell(`<nav class="order-summary-controls"><a href="${previewCheckoutPath}">Back to test checkout</a><a href="${previewCartPath}">Open preview cart</a></nav>
 <h1>Test receipt</h1>${notice}<p>Reference ${h(receipt.id.slice(0,8).toUpperCase())} · ${h(dates.format(receipt.createdAt))} IST</p>${snapshotMarkup(receipt.snapshot)}`);
}

