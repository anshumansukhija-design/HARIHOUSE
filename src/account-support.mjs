import {randomUUID} from 'node:crypto';
import {escapeHtml as h} from '../public/html.mjs';

const inr=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'});
const dates=new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'});
const time=value=>dates.format(new Date(value.replace(' ','T')+'Z'))+' IST';
const safeRequest=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export function orderSupportPage(id,csrf,{items,reasons,cases},{problem='',draft={},query=''}={}){
 const url='/account/orders/'+encodeURIComponent(id);
 const names=new Map(items.map(x=>[x.sku,x.name]));
 const key=safeRequest.test(draft.requestKey??'')?draft.requestKey:randomUUID();
 return `<nav class="order-summary-controls" aria-label="Order support navigation"><a href="${url}${h(query)}">Back to order</a><a href="/account/orders${h(query)}">My Orders</a></nav>
 <h1>Order support</h1><p>Demo order ${h(id.slice(0,8).toUpperCase())}. Use sample details only. Do not include contact or payment information.</p>
 ${problem?`<p role="alert">${h(problem)}</p>`:''}
 <section aria-labelledby="support-history"><h2 id="support-history">Your support cases</h2>
 ${cases.length?cases.map(c=>`<article id="case-${h(c.id)}" class="support-case">
 <h3>${h(names.get(c.sku)??c.sku)} · ${h(c.reason)}</h3>
 <p><strong>${h(c.status)}</strong> · Quantity ${c.quantity} · ${h(time(c.createdAt))}</p>
 <p class="support-message">${h(c.message)}</p>
 ${c.replies.length?`<h4>Replies from Hari House</h4><ol>${c.replies.map(r=>`<li><p>${h(time(r.createdAt))}</p>
 <p class="support-message">${h(r.reply)}</p></li>`).join('')}</ol>`:'<p>No replies yet.</p>'}
 ${c.returnReview?`<h4>Demo return review</h4><p>${h(c.returnReview.status)} · Quantity ${c.returnReview.quantity}
 ${c.returnReview.previewMinor===null?'':' · Preview '+inr.format(c.returnReview.previewMinor/100)}. No refund has been issued.</p>
 ${c.returnReview.decision?`<p class="support-message">${h(c.returnReview.decision)}</p>`:''}`:''}
 </article>`).join(''):'<p>No support cases on this order yet.</p>'}</section>
 ${items.length&&cases.length<24?`<section aria-labelledby="support-new"><h2 id="support-new">Ask about an item</h2>
 <form method="post" action="${url}/support${h(query)}">
 <input type="hidden" name="csrf" value="${h(csrf)}"><input type="hidden" name="requestKey" value="${h(key)}">
 <label for="support-item">Item</label><select id="support-item" name="sku" required><option value="">Choose an item</option>
 ${items.map(x=>`<option value="${h(x.sku)}"${x.sku===draft.sku?' selected':''}>${h(x.name)} · ${x.quantity} ordered${x.remaining<x.quantity?' · '+x.remaining+' for delivery':''}</option>`).join('')}</select>
 <label for="support-reason">Reason</label><select id="support-reason" name="reason" required><option value="">Choose a reason</option>
 ${reasons.map(r=>`<option value="${h(r.key)}"${r.key===draft.reason?' selected':''}>${h(r.label)}</option>`).join('')}</select>
 <label>Quantity affected<input name="quantity" type="number" min="1" max="99" required value="${draft.quantity??1}"></label>
 <label>What happened?<textarea name="message" maxlength="500" rows="4" required>${h((draft.message??'').slice(0,500))}</textarea></label>
 <button type="submit">Send support request</button></form></section>`:''}`;
}

