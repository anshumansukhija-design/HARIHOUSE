import {fail} from './catalogue.mjs';
import {csvCell} from './csv.mjs';
import {reportRange} from './reports.mjs';
import {escapeHtml as h} from '../public/html.mjs';

export const receiptHistoryPath='/admin/inventory/receipts/history';
const pageSize=25,exportLimit=5000;

export function receiptHistory(db,req,user,now,download=false){
 const {from,to,query,args}=reportRange(req,now,user);
 const sku=(query.get('sku')??'').trim(),batch=(query.get('batch')??'').trim();
 if(sku&&!/^[a-z][a-z0-9-]{0,39}$/.test(sku))throw fail(422,'Enter a valid exact SKU.');
 if(batch&&!/^[a-z0-9][a-z0-9 ._-]{0,63}$/i.test(batch))throw fail(422,'Enter a valid exact batch reference.');
 const raw=query.get('page')??'1';
 if(!/^[1-9][0-9]{0,7}$/.test(raw))throw fail(422,'Choose a valid history page.');
 const page=Number(raw);
 const where=`FROM stock_movements WHERE kind='receipt' AND at>=? AND at<?${sku?' AND sku=?':''}${batch?' AND batch=?':''}`;
 if(sku)args.push(sku);
 if(batch)args.push(batch);
 const rows=db.prepare(`SELECT sku,revision,delta,balance,batch,datetime(at,'+330 minutes') AS ist
  ${where} ORDER BY at DESC,sku,revision DESC LIMIT ? OFFSET ?`).all(...args,download?exportLimit+1:pageSize+1,download?0:(page-1)*pageSize);
 if(download){
  if(rows.length>exportLimit)throw fail(422,'Narrow the filters to export up to 5,000 receipts.');
  const header=['Recorded at (IST)','SKU','Ledger revision','Units received','Balance immediately after receipt'];
  const lines=rows.map(r=>[r.ist,r.sku,r.revision,r.delta,r.balance]);
  return {filename:`hari-house-stock-receipts-${from}-to-${to}.csv`,csv:[header,...lines].map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n'};
 }
 const filters=new URLSearchParams({from,to,sku,batch});
 return `<nav><a href="/admin/inventory">Back to SKU inventory</a></nav>
 <p>Each row is a recorded receipt for one SKU. The balance is the quantity recorded immediately after that receipt. Batch references can be reused across deliveries.</p>
 <form method="get"><label>From date (IST)<input type="date" name="from" value="${from}" required></label>
 <label>Through date (IST)<input type="date" name="to" value="${to}" required></label>
 <label>Exact SKU<input name="sku" maxlength="40" value="${h(sku)}"></label>
 <label>Exact batch reference (case-sensitive)<input name="batch" maxlength="64" value="${h(batch)}"></label>
 <button>Search receipts</button></form>
 ${rows.length?`<ul>${rows.slice(0,pageSize).map(r=>`<li><strong>${h(r.sku)}</strong> · Revision ${r.revision} · ${h(r.ist)} IST<br>
 ${r.delta} received · ${r.balance} recorded after receipt · ${r.batch?'Batch '+h(r.batch):'No batch reference'}</li>`).join('')}</ul>`:'<p>No receipts on this page.</p>'}
 <nav aria-label="Receipt history pages">${page>1?`<a href="?${h(filters.toString())}&amp;page=${page-1}">Previous page</a> · `:''}Page ${page}
 ${rows.length>pageSize?` · <a href="?${h(filters.toString())}&amp;page=${page+1}">Next page</a>`:''}</nav>
 <p><a href="${receiptHistoryPath}/download?${h(filters.toString())}">Download filtered receipts CSV</a> (up to 5,000 rows). The CSV contains receipt time, SKU, revision, units received and recorded balance.</p>`;
}
