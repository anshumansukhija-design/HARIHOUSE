import {parseStockCsv} from './receipt-csv.mjs';
import {makeReview,readReview} from './stock-review.mjs';
import {fail} from './catalogue.mjs';
import {recordStockBatch} from './inventory.mjs';
import {escapeHtml as h} from '../public/html.mjs';

export const openingBatchPath='/admin/inventory/batch/opening';
export const openingCsvPath=openingBatchPath+'/csv';
const max=15;
const validSku=/^[a-z][a-z0-9-]{0,39}$/;
const count=/^(?:0|[1-9][0-9]{0,9})$/;
const back='<p><a href="/admin/inventory?view=opening">Back to Needs opening count</a></p>';
const list=rows=>'<ul>'+rows.map(r=>`<li><strong>${h(r.name)}</strong> · SKU ${h(r.sku)} · ${r.quantity} unit(s)</li>`).join('')+'</ul>';
const hidden=(name,value)=>`<input type="hidden" name="${name}" value="${h(value)}">`;
const eligible=`FROM public_variants v JOIN listings l ON l.id=v.listing_id
 WHERE NOT EXISTS(SELECT 1 FROM stock_movements m WHERE m.sku=v.id)`;

function owner(user){if(user.role!=='owner')throw fail(403,'Only the owner can record opening counts.');}
function resolve(db,rows,csv){
 const limit=csv?100:max;
 if(!rows.length||rows.length>limit||new Set(rows.map(r=>r.sku)).size!==rows.length)throw fail(422,'Enter counts for 1 to '+limit+' different SKUs.');
 const lookup=db.prepare('SELECT v.name,l.version '+eligible+' AND v.id=?');
 return rows.map(({sku,quantity,version},index)=>{
  if(!validSku.test(sku)||!Number.isInteger(quantity)||quantity<0||quantity>1000000000)
   throw fail(422,'Enter a whole-unit count between 0 and 1,000,000,000.');
  const row=lookup.get(sku);
  if(!row||(version!==undefined&&row.version!==version))
   throw fail(409,(csv?'Row '+(index+2)+' ('+sku+'): ':'')+'A selected SKU changed, is no longer published, or already has a count. No counts were saved.');
  return {sku,quantity,version:row.version,name:row.name};
 });
}
export function openingBatchPage(db,req,user){
 owner(user);
 const raw=new URL(req.url,'http://localhost').searchParams.get('page')??'1';
 if(!/^[1-9][0-9]{0,4}$/.test(raw))throw fail(422,'Choose a valid inventory page.');
 const page=Number(raw),rows=db.prepare('SELECT v.id,v.name,l.version '+eligible+' ORDER BY v.name,v.id LIMIT ? OFFSET ?').all(max+1,(page-1)*max);
 return back+`<p>Enter counts for up to 15 published SKUs. Leave a field blank to skip it. Enter 0 only if you counted zero units.</p>
 ${rows.length?`<form method="post">${hidden('csrf',user.csrf)}<fieldset><legend>Opening counts</legend>
 ${rows.slice(0,max).map(r=>`<label>${h(r.name)} (${h(r.id)}) <input type="number" inputmode="numeric" name="qty:${h(r.id)}:${r.version}" min="0" max="1000000000" step="1"></label>`).join('')}
 </fieldset><label>Reason for these counts<input name="reason" required maxlength="240"></label>
 <button name="action" value="review">Review opening counts</button></form>`:'<p>No published SKUs without a count on this page.</p>'}
 <nav aria-label="Opening count pages">${page>1?`<a href="?page=${page-1}">Previous page</a> · `:''}Page ${page}
 ${rows.length>max?` · <a href="?page=${page+1}">Next page</a>`:''}</nav>`;
}
export function openingCsvPage(user){
 owner(user);
 return back+`<p>Upload a UTF-8 file up to 16 KiB with the header <code>sku,opening_units</code> and 1–100 published SKUs that need their first stock count. Enter zero for a counted empty shelf. Remove uncounted rows; blank quantities are invalid.</p>
 <p><a href="${openingCsvPath}/sample">Download sample opening CSV</a></p>
 <form method="post" enctype="multipart/form-data">${hidden('csrf',user.csrf)}${hidden('action','review')}
 <label>Opening stock CSV<input type="file" name="file" accept=".csv,text/csv" required></label>
 <label>Reason for these counts<input name="reason" maxlength="240" required></label>
 <button>Review opening counts</button></form>`;
}
function manualRows(form){
  const proposed=[];
  for(const [field,raw] of form)if(field.startsWith('qty:')&&raw!==''){
   const parts=field.split(':');
   if(parts.length!==3||!/^[1-9][0-9]{0,14}$/.test(parts[2])||!count.test(raw))throw fail(422,'Check each opening count.');
   proposed.push({sku:parts[1],quantity:Number(raw),version:Number(parts[2])});
  }
  return proposed;
}
export function openingBatchAction(db,user,form,now,csv=false){
 const scope=csv?'csv-opening':'opening',path=csv?openingCsvPath:openingBatchPath;
 owner(user);
 if(form.get('action')==='review'){
  const reason=(form.get('reason')??'').trim();
  if(!reason||reason.length>240||/[\x00-\x1f\x7f]/.test(reason))throw fail(422,'Enter a short reason without control characters.');
  const proposed=csv?parseStockCsv(form,'opening_units'):manualRows(form);
  const rows=resolve(db,proposed,csv);
  return {html:`<p>No stock counts have been saved. Review the units and reason below.</p>${list(rows)}
   <p>Reason: ${h(reason)}</p><form method="post" action="${path}">${hidden('csrf',user.csrf)}
   ${hidden('review',makeReview(user,scope,{rows:rows.map(({sku,quantity,version})=>({sku,quantity,version})),reason},now))}
   <label class="policy-confirm"><input type="checkbox" name="reviewed" required> I checked these opening counts.</label>
   <button name="action" value="confirm">Save opening counts</button></form>
   <p><a href="${path}">Start a new stock review</a></p>`};
 }
 if(form.get('action')!=='confirm'||form.get('reviewed')!=='on')throw fail(422,'Confirm that you checked the opening counts.');
 const {rows,reason}=readReview(user,scope,form.get('review'),now);
 let resolved;
 recordStockBatch(db,user,rows,{kind:'opening',reason},()=>{resolved=resolve(db,rows,csv);});
 return {saved:true,html:`<p><strong>Saved ${rows.length} opening stock count(s).</strong> Existing balances were not changed.</p>
  ${list(resolved)}<p><a href="${path}">Enter another batch</a> · <a href="/admin/catalogue-setup">Review catalogue setup</a></p>${back}`};
}
