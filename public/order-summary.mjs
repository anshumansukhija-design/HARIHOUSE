import {escapeHtml as h} from './html.mjs';

const inr=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'});
const money=n=>inr.format(n/100);
const dates=new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'});

export function summaryMarkup(order){
 const when=dates.format(new Date(order.placedAt.replace(' ','T')+'Z'));
 return `<h1>Demo order summary</h1>
 <p class="summary-notice"><strong>No payment taken.</strong> Not a tax invoice, payment receipt or shipping label.</p>
 ${order.cancelled?'<p><strong>Cancelled.</strong> This order will not be packed. The amounts below are the original demo totals.</p>':''}
 ${order.itemCancellation?`<p>Approved item cancellation: ${h(order.itemCancellation.units)} × SKU ${h(order.itemCancellation.sku)}. Quantities and totals below show the original purchase. No refund was issued.</p>`:''}
 ${order.paymentDemo==='cod-demo'?'<p>Cash-on-delivery simulation only. No cash is due.</p>':''}
 <dl class="summary-meta"><dt>Order reference</dt><dd>${h(order.reference)}</dd><dt>Placed</dt><dd>${h(when)} IST</dd></dl>
 <h2>Items ordered</h2>
 <ul class="summary-lines">${order.items.map(i=>`<li><div><strong>${h(i.name)}</strong>
 <span>SKU ${h(i.sku)} · ${h(i.quantity)} × ${money(i.unitMinor)}</span></div><strong>${money(i.quantity*i.unitMinor)}</strong></li>`).join('')}</ul>
 <dl class="summary-totals"><dt>Item subtotal</dt><dd>${money(order.subtotalMinor)}</dd>
 <dt>Discount</dt><dd>${money(order.discountMinor)}</dd>
 <dt>Delivery charge</dt><dd>${order.shippingMinor===null?'Not saved':money(order.shippingMinor)}</dd>
 <dt><strong>Original order total</strong></dt><dd><strong>${order.totalMinor===null?'Not available':money(order.totalMinor)}</strong></dd></dl>`;
}
