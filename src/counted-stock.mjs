import {verifyWorksheet} from './worksheet-marker.mjs';
import {parseStockCsv} from './receipt-csv.mjs';
import {fail} from './catalogue.mjs';
import {movementDetails,recordStockBatch} from './inventory.mjs';
import {reservedUnits} from './reservations.mjs';
import {stockEntries,resolveStockRows,stockBatchOwner} from './receipt-batch.mjs';
import {makeReview,readReview} from './stock-review.mjs';
import {escapeHtml as h} from '../public/html.mjs';

export const countPath='/admin/inventory/batch/count';
export const csvCountPath=countPath+'/csv';
function checkCounts(db,entries,now,csv){
 const rows=resolveStockRows(db,entries,csv);
 for(const [i,r] of rows.entries()){
  if(r.quantity<reservedUnits(db,r.sku,now))throw fail(409,(csv?'Row '+(i+2)+' · ':'')+'SKU '+r.sku+': the physical count is below the units on active demo holds.');
 }
 return rows;
}
export function countAction(db,user,form,now,csv=false,protectedCount=false){
 const scope=protectedCount?'protected-physical-count':csv?'csv-physical-count':'physical-count';
 stockBatchOwner(user);
 if(form.get('action')==='review'){
  const {reason}=movementDetails(form,'adjustment');
  const entries=csv?parseStockCsv(form,'counted_units',protectedCount):stockEntries(form,true);
  const rows=checkCounts(db,entries.map(({worksheet,...entry})=>entry),now,csv);
  if(protectedCount)verifyWorksheet(user,rows,entries.map(r=>r.worksheet),now);
  const token=makeReview(user,scope,{reason,rows:rows.map(({name,...r})=>r)},now);
  return {html:`<p>Check each recorded balance against the physical count.</p><ul>
   ${rows.map(r=>{
    const delta=r.quantity-r.balance;
    return `<li><strong>${h(r.name)}</strong> · SKU ${h(r.sku)}<br>${r.balance} recorded · ${r.quantity} counted · ${delta?'Adjustment '+(delta>0?'+':'')+delta:'Unchanged'}</li>`;
   }).join('')}</ul><p>Reason: ${h(reason)}</p>
   <form method="post"><input type="hidden" name="csrf" value="${h(user.csrf)}"><input type="hidden" name="review" value="${h(token)}">
   <label class="policy-confirm"><input type="checkbox" name="reviewed" required> I checked these physical counts.</label>
   <button name="action" value="confirm">Confirm physical counts</button></form>`};
 }
 if(form.get('action')!=='confirm'||form.get('reviewed')!=='on')throw fail(422,'Confirm the reviewed counts.');
 const {rows,reason}=readReview(user,scope,form.get('review'),now);
 const movements=rows.filter(r=>r.quantity!==r.balance).map(r=>({...r,quantity:r.quantity-r.balance}));
 recordStockBatch(db,user,movements,{kind:'adjustment',reason},()=>checkCounts(db,rows,now,csv));
 return {saved:true,html:`<p>Adjustments recorded: ${movements.length}. Unchanged counts: ${rows.length-movements.length}.</p><p><a href="/admin/inventory">Back to SKU inventory</a></p>`};
}
