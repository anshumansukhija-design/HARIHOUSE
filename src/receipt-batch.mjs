import {fail} from './catalogue.mjs';
import {movementDetails,recordStockBatch,stockMarker} from './inventory.mjs';
import {physicalStock} from './reservations.mjs';
import {makeReview,readReview} from './stock-review.mjs';
import {escapeHtml as h} from '../public/html.mjs';

export const receiptPath='/admin/inventory/batch/receipt';
const limit=15;
const published='FROM public_variants v JOIN listings l ON l.id=v.listing_id';
const back='<p><a href="/admin/inventory">Back to SKU inventory</a></p>';
const hidden=(name,value)=>`<input type="hidden" name="${name}" value="${h(value)}">`;
function owner(user){if(user.role!=='owner')throw fail(403,'Owner access required.');}

export function receiptPage(db,req,user){
 owner(user);
 const raw=new URL(req.url,'http://localhost').searchParams.get('page')??'1';
 if(!/^[1-9][0-9]{0,4}$/.test(raw))throw fail(422,'Choose a valid inventory page.');
 const page=Number(raw);
 const rows=db.prepare(`SELECT v.id,v.name,l.version ${published}
   WHERE EXISTS(SELECT 1 FROM stock_movements m WHERE m.sku=v.id)
   ORDER BY v.name,v.id LIMIT ? OFFSET ?`).all(limit+1,(page-1)*limit);
 return back+`<p>Enter incoming units for up to 15 published SKUs with recorded stock. Leave other quantities blank.</p>
 ${rows.length?`<form method="post">${hidden('csrf',user.csrf)}<fieldset><legend>Received quantities</legend>
 ${rows.slice(0,limit).map(r=>{
  const stock=physicalStock(db,r.id);
  return `<label>${h(r.name)} · SKU ${h(r.id)} · ${stock.balance} recorded
   <input type="number" inputmode="numeric" min="1" max="1000000000" step="1" name="qty:${h(r.id)}:${r.version}:${stockMarker(stock)}"></label>`;
 }).join('')}</fieldset><label>Receipt reason<input name="reason" maxlength="240" required></label>
 <label>Shared batch reference (optional)<input name="batch" maxlength="64"></label>
 <button name="action" value="review">Review receipt</button></form>`:'<p>No tracked, published SKUs on this page.</p>'}
 <nav aria-label="Receipt pages">${page>1?`<a href="?page=${page-1}">Previous page</a> · `:''}Page ${page}
 ${rows.length>limit?` · <a href="?page=${page+1}">Next page</a>`:''}</nav>`;
}
function entries(form){
 const rows=[],seen=new Set();
 for(const [key,value] of form){
  if(!key.startsWith('qty:')||value==='')continue;
  const match=/^qty:([a-z][a-z0-9-]{0,39}):([1-9][0-9]{0,14}):([1-9][0-9]*(?::[1-9][0-9]*)?)$/.exec(key);
  if(!match||!/^([1-9][0-9]{0,9})$/.test(value)||Number(value)>1000000000)throw fail(422,'Enter a positive whole receipt quantity.');
  const [,sku,version,marker]=match;
  if(seen.has(sku))throw fail(422,'Enter each SKU once.');
  seen.add(sku);rows.push({sku,version:Number(version),marker,quantity:Number(value)});
 }
 if(!rows.length||rows.length>limit)throw fail(422,'Choose 1 to 15 SKUs.');
 return rows;
}
function resolve(db,rows){
 const lookup=db.prepare('SELECT v.name,l.version '+published+' WHERE v.id=?');
 return rows.map(r=>{
  const listing=lookup.get(r.sku),stock=physicalStock(db,r.sku);
  if(!listing||!stock||listing.version!==r.version||stockMarker(stock)!==r.marker||
     (r.balance!==undefined&&stock.balance!==r.balance))throw fail(409,'A selected SKU or its stock changed. Start a new receipt.');
  if(stock.balance+r.quantity>1000000000)throw fail(422,'A projected balance exceeds 1,000,000,000 units.');
  return {...r,name:listing.name,balance:stock.balance};
 });
}
export function receiptAction(db,user,form,now){
 owner(user);
 if(form.get('action')==='review'){
  const details=movementDetails(form,'receipt'),rows=resolve(db,entries(form));
  const signed=makeReview(user,'receipt',{rows:rows.map(({name,...r})=>r),...details},now);
  return {html:`<p>Review the recorded balance, incoming units and projected balance for each SKU.</p><ul>
   ${rows.map(r=>`<li><strong>${h(r.name)}</strong> · SKU ${h(r.sku)}<br>${r.balance} recorded + ${r.quantity} received = ${r.balance+r.quantity} projected</li>`).join('')}</ul>
   <p>Reason: ${h(details.reason)}</p>${details.batch?`<p>Batch reference: ${h(details.batch)}</p>`:''}
   <form method="post">${hidden('csrf',user.csrf)}${hidden('review',signed)}
   <label class="policy-confirm"><input type="checkbox" name="reviewed" required> I checked these received quantities.</label>
   <button name="action" value="confirm">Record receipt</button></form>${back}`};
 }
 if(form.get('action')!=='confirm'||form.get('reviewed')!=='on')throw fail(422,'Confirm the reviewed receipt before recording it.');
 const {rows,reason,batch}=readReview(user,'receipt',form.get('review'),now);
 recordStockBatch(db,user,rows,{kind:'receipt',reason,batch},()=>resolve(db,rows));
 return {saved:true,html:`<p>Recorded receipts for ${rows.length} SKU(s).</p><ul>${rows.map(r=>`<li><a href="/admin/inventory/${h(r.sku)}">${h(r.sku)} stock history</a> · +${r.quantity}</li>`).join('')}</ul>${back}`};
}
