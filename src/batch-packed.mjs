import {fail} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';
import {maxPackedBatch,pendingCancellationOrdersSql,dispatchQueuePath} from './orders.mjs';

export const batchPackedPath='/admin/orders/batch-packed';
export const batchStartPath='/admin/orders/batch-start';
const pageSize=25;
const label=id=>'Demo '+id.slice(0,8).toUpperCase();
const csrf=user=>`<input type="hidden" name="csrf" value="${h(user.csrf)}">`;
const back=`<p><a href="/admin/orders">Back to Demo orders</a></p>`;

export function batchPackedPanel(db,req,user,start=false){
 const path=start?batchStartPath:batchPackedPath;
 const raw=new URL(req.url,'http://localhost').searchParams.get('page')??'1';
 if(!/^[1-9]\d{0,4}$/.test(raw))throw fail(422,'Choose a valid page.');
 const page=Number(raw);
 const rows=db.prepare(`SELECT o.id,datetime(o.created_at,'+330 minutes') AS placed_ist,p.version FROM orders o JOIN demo_order_states p ON p.order_id=o.id
  WHERE p.state=? ${start?`AND NOT EXISTS(SELECT 1 FROM (${pendingCancellationOrdersSql}) cr WHERE cr.order_id=o.id)`:''}
  ORDER BY o.created_at,o.id LIMIT ? OFFSET ?`).all(start?'placed':'packing',pageSize+1,(page-1)*pageSize);
 return `${back}${start?`<p>Select up to ${maxPackedBatch} placed demo orders. Orders with a pending item or whole-order cancellation are excluded.</p><p><a href="/admin/orders?pending=1">Review pending cancellations</a></p>`:`<p>Use this only after you’ve packed the items. Select up to ${maxPackedBatch} demo orders that are currently in <strong>Packing</strong>.</p>`}
 ${rows.length?`<form action="${path}" method="post">${csrf(user)}<fieldset><legend>${start?'Placed orders ready for packing':'Orders currently packing'}</legend>
 ${rows.slice(0,pageSize).map(r=>`<label class="pick-order"><span><input type="checkbox" name="order" value="${h(r.id)}:${r.version}"> ${h(label(r.id))}</span>
  <span>${h(r.placed_ist)} IST</span></label>`).join('')}</fieldset><button name="action" value="review">Review selected orders</button></form>`:start?'<p>No placed orders without pending cancellations on this page.</p>':'<p>No demo orders are in Packing on this page.</p>'}
 <nav aria-label="Batch pages">${page>1?`<a href="${path}?page=${page-1}">Previous page</a> · `:''}Page ${page}
 ${rows.length>pageSize?` · <a href="${path}?page=${page+1}">Next page</a>`:''}</nav>`;
}

const list=rows=>`<ul>${rows.map(r=>`<li><a href="/admin/orders/${h(r.id)}">${h(label(r.id))}</a> · ${r.units} unit(s)</li>`).join('')}</ul>`;

export function batchPackedReview(user,rows,start=false){
 const path=start?batchStartPath:batchPackedPath;
 return `<p><a href="${path}">Choose different orders</a></p><p>The following ${rows.length} order(s) will move from <strong>${start?'Placed':'Packing'}</strong> to <strong>${start?'Packing':'Packed'}</strong>. This does not dispatch anything, move stock, or take payment.</p>
 ${start?'<p>Starting packing closes the customer cancellation window for these orders.</p>':''}
 ${list(rows)}<form action="${path}" method="post">${csrf(user)}
 ${rows.map(r=>`<input type="hidden" name="order" value="${h(r.id)}:${r.version}${start?':'+r.units:''}">`).join('')}
 <label class="policy-confirm"><input type="checkbox" name="reviewed" required> ${start?'Start packing these orders now.':'I’ve packed the items for all selected orders.'}</label>
 <button name="action" value="confirm">${start?'Start packing selected orders':'Mark selected orders packed'}</button></form>`;
}

export function batchPackedResult(rows,start=false,user){
 return `<p><strong>${rows.length} order(s) ${start?'moved to Packing.':'marked Packed.'}</strong> No orders were dispatched.</p>${list(rows)}
 ${start?`<form action="${batchStartPath}" method="post">${csrf(user)}
 ${rows.map(r=>`<input type="hidden" name="order" value="${h(r.id)}">`).join('')}
 <button name="action" value="sheet">Open packing sheet for this batch</button></form>`:''}
 ${start?'':`<p><a href="${h(dispatchQueuePath)}">Open dispatch queue</a></p>`}
 <p><a href="${start?batchStartPath:batchPackedPath}">Update another batch</a></p>${back}`;
}

