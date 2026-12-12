import {fail} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';
import {maxPackedBatch} from './orders.mjs';

export const batchPackedPath='/admin/orders/batch-packed';
const pageSize=25;
const label=id=>'Demo '+id.slice(0,8).toUpperCase();
const csrf=user=>`<input type="hidden" name="csrf" value="${h(user.csrf)}">`;
const back=`<p><a href="/admin/orders">Back to Demo orders</a></p>`;

export function batchPackedPanel(db,req,user){
 const raw=new URL(req.url,'http://localhost').searchParams.get('page')??'1';
 if(!/^[1-9]\d{0,4}$/.test(raw))throw fail(422,'Choose a valid page.');
 const page=Number(raw);
 const rows=db.prepare(`SELECT o.id,o.created_at,p.version FROM orders o JOIN demo_order_states p ON p.order_id=o.id
  WHERE p.state='packing' ORDER BY o.created_at,o.id LIMIT ? OFFSET ?`).all(pageSize+1,(page-1)*pageSize);
 return `${back}<p>Use this only after you’ve packed the items. Select up to ${maxPackedBatch} demo orders that are currently in <strong>Packing</strong>.</p>
 ${rows.length?`<form action="${batchPackedPath}" method="post">${csrf(user)}<fieldset><legend>Orders currently packing</legend>
 ${rows.slice(0,pageSize).map(r=>`<label class="pick-order"><span><input type="checkbox" name="order" value="${h(r.id)}:${r.version}"> ${h(label(r.id))}</span>
  <span>${h(r.created_at)} UTC</span></label>`).join('')}</fieldset><button name="action" value="review">Review selected orders</button></form>`:'<p>No demo orders are in Packing on this page.</p>'}
 <nav aria-label="Batch pages">${page>1?`<a href="${batchPackedPath}?page=${page-1}">Previous page</a> · `:''}Page ${page}
 ${rows.length>pageSize?` · <a href="${batchPackedPath}?page=${page+1}">Next page</a>`:''}</nav>`;
}

const list=rows=>`<ul>${rows.map(r=>`<li><a href="/admin/orders/${h(r.id)}">${h(label(r.id))}</a> · ${r.units} unit(s)</li>`).join('')}</ul>`;

export function batchPackedReview(user,rows){
 return `<p><a href="${batchPackedPath}">Choose different orders</a></p><p>The following ${rows.length} order(s) will move from <strong>Packing</strong> to <strong>Packed</strong>. This does not dispatch anything, move stock, or take payment.</p>
 ${list(rows)}<form action="${batchPackedPath}" method="post">${csrf(user)}
 ${rows.map(r=>`<input type="hidden" name="order" value="${h(r.id)}:${r.version}">`).join('')}
 <label class="policy-confirm"><input type="checkbox" name="reviewed" required> I’ve packed the items for all selected orders.</label>
 <button name="action" value="confirm">Mark selected orders packed</button></form>`;
}

export function batchPackedResult(rows){
 return `<p><strong>${rows.length} order(s) marked Packed.</strong> No orders were dispatched.</p>${list(rows)}
 <p><a href="${batchPackedPath}">Update another batch</a></p>${back}`;
}

