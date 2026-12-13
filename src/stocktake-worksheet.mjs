import {fail} from './catalogue.mjs';
import {stockBatchOwner,trackedPublished,resolveStockRows} from './receipt-batch.mjs';
import {csvCell} from './csv.mjs';
import {escapeHtml as h} from '../public/html.mjs';

import {worksheetBatch,worksheetMarker} from './worksheet-marker.mjs';

export const worksheetPath='/admin/inventory/batch/count/worksheet';
const limit=100;
export function stocktakeWorksheet(db,req,user,download,now){
 stockBatchOwner(user);
 const params=new URL(req.url,'http://localhost').searchParams;
 const q=(params.get('q')??'').trim(),after=params.get('after')??'',before=params.get('before')??'';
 if(q.length>100||/[\x00-\x1f\x7f]/.test(q))throw fail(422,'Search with up to 100 characters.');
 if((after&&before)||((after||before)&&!/^[a-z][a-z0-9-]{0,39}$/.test(after||before)))throw fail(422,'Choose a valid worksheet batch.');
 const filter=`${trackedPublished} AND (instr(lower(v.id),lower(?))>0 OR instr(lower(v.name),lower(?))>0)`;
 const rows=db.prepare(`SELECT v.id,v.name ${filter}
  ${before?'AND v.id<?':after?'AND v.id>?':''} ORDER BY v.id ${before?'DESC':'ASC'} LIMIT ?`)
  .all(q,q,...(before||after?[before||after]:[]),limit+1);
 const extra=rows.length>limit;
 const batch=rows.slice(0,limit);
 if(before)batch.reverse();
 if(download){
  if(!batch.length)throw fail(404,'No eligible SKUs in this batch.');
  if(download==='protected'){
   const id=worksheetBatch(now);
   const rows=resolveStockRows(db,batch.map(r=>({sku:r.id})));
   return {filename:'protected-stocktake-'+batch[0].id+'.csv',csv:'sku,counted_units,worksheet_marker\r\n'+
    rows.map(r=>csvCell(r.sku)+',,'+worksheetMarker(user,id,r)+'\r\n').join('')};
  }
  return {filename:`stocktake-${batch[0].id}-to-${batch.at(-1).id}.csv`,
   csv:'sku,counted_units\r\n'+batch.map(r=>csvCell(r.id)+',\r\n').join('')};
 }
 const url=(path,where)=>h(path+'?'+new URLSearchParams({q,...where}).toString());
 const previous=before?extra:Boolean(after),next=before?true:extra;
 return `<p><a href="/admin/inventory/batch/count">Review counted stock</a> · <a href="/admin/inventory/batch/count/csv">Upload physical counts CSV</a></p>
 <p>Each worksheet contains up to 100 currently tracked, published SKUs in SKU order. Enter the units you physically counted, including zero for an empty count. Delete uncounted rows before uploading.</p>
 <p>Protected worksheets detect stock or listing changes since download. Use the same owner session within four hours and keep each marker intact. <a href="/admin/inventory/batch/count/csv/protected">Upload a protected worksheet</a>. Two-column manual CSV checks begin at review.</p>
 <form method="get"><label>Search by SKU or product name<input type="search" name="q" maxlength="100" value="${h(q)}"></label><button>Search worksheets</button></form>
 ${batch.length?`<p>${batch.length} SKU(s) · <a href="${url(worksheetPath+'/download',before?{before}:after?{after}:{})}">Download this blank worksheet</a> (manual CSV) · <a href="${url(worksheetPath+'/protected-download',before?{before}:after?{after}:{})}">Download protected worksheet</a></p>
 <ul>${batch.map(r=>`<li>${h(r.id)} · ${h(r.name)}</li>`).join('')}</ul>
 <nav aria-label="Worksheet batches">${previous?`<a href="${url(worksheetPath,{before:batch[0].id})}">Previous batch</a>`:''}
 ${next?`<a href="${url(worksheetPath,{after:batch.at(-1).id})}">Next batch</a>`:''}</nav>`:'<p>No eligible SKUs in this batch.</p>'}
 ${after||before?`<p><a href="${url(worksheetPath,{})}">First batch</a></p>`:''}`;
}
