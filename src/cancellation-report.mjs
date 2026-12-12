import {reportRange} from './reports.mjs';
import {fail} from './catalogue.mjs';
import {csvCell} from './csv.mjs';
import {escapeHtml as h} from '../public/html.mjs';

const path='/admin/reports/cancellations',limit=5000;
const kinds={item:'Item request',whole:'Whole-order cancellation'};
const statuses={pending:'Pending',approved:'Approved',declined:'Declined',closed:'Closed',cancelled:'Cancelled'};
const records=`WITH records AS (
 SELECT order_id,requested_at AS at,'item' AS kind,status,sku,units AS requested,
  CASE WHEN status='approved' THEN units ELSE 0 END AS cancelled FROM demo_item_requests
 UNION ALL
 SELECT c.order_id,c.at,'whole','cancelled','',NULL,
  (SELECT coalesce(sum(i.quantity),0) FROM order_items i WHERE i.order_id=c.order_id)
  - coalesce(r.units,0)
 FROM demo_order_cancellations c LEFT JOIN demo_item_requests r ON r.order_id=c.order_id AND r.status='approved'
)`;
function options(labels,selected){
 return Object.entries(labels).map(([key,label])=>`<option value="${key}"${key===selected?' selected':''}>${label}</option>`).join('');
}
export function cancellationReport(db,req,user,now,download=false){
 const {query,from,to,args}=reportRange(req,now,user);
 const kind=query.get('kind')??'',status=query.get('status')??'';
 if((kind&&!Object.hasOwn(kinds,kind))||(status&&!Object.hasOwn(statuses,status)))throw fail(422,'Choose a valid record type and status.');
 const where=`FROM records WHERE at>=? AND at<?${kind?' AND kind=?':''}${status?' AND status=?':''}`;
 if(kind)args.push(kind);
 if(status)args.push(status);
 const rows=db.prepare(`${records} SELECT *,datetime(at,'+330 minutes') AS ist ${where}
  ORDER BY at DESC,order_id,kind LIMIT ?`).all(...args,download?limit+1:20);
 const ref=r=>'DEMO-'+r.order_id.slice(0,8).toUpperCase();
 if(download){
  if(rows.length>limit)throw fail(422,'Narrow the filters to export up to 5000 records.');
  const header=['Order reference','Record date (IST)','Record type','Current status','Requested SKU','Requested units','Cancelled units'];
  const data=rows.map(r=>[ref(r),r.ist,kinds[r.kind],statuses[r.status],r.sku,r.requested??'',r.cancelled]);
  return {filename:`hari-house-demo-cancellations-${from}-to-${to}.csv`,csv:[header,...data].map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n'};
 }
 const totals=db.prepare(`${records} SELECT count(*) AS n,coalesce(sum(cancelled),0) AS units ${where}`).get(...args);
 const filters=new URLSearchParams({from,to,kind,status});
 return `<nav><a href="/admin/orders">Demo orders</a> · <a href="/admin/reports/orders">Order report</a></nav>
 <p>Item requests are dated by submission and show their current status. Whole orders appear only once cancelled, dated by cancellation. Dates are inclusive in India Standard Time.</p>
 <form method="get" action="${path}"><label>From date (IST)<input required type="date" name="from" value="${from}"></label>
 <label>Through date (IST)<input required type="date" name="to" value="${to}"></label>
 <label>Record type<select name="kind"><option value="">All types</option>${options(kinds,kind)}</select></label>
 <label>Current status<select name="status"><option value="">All statuses</option>${options(statuses,status)}</select></label>
 <button>Apply filters</button></form>
 <p>${totals.n} matching record${totals.n===1?'':'s'} · ${totals.units} cancelled unit${totals.units===1?'':'s'}</p>
 <p>Requested SKU and quantity apply to item requests. Only approved items count toward cancelled units. A whole-order cancellation counts the units still on the order at cancellation.</p>
 ${totals.n>limit?'Reduce the range or narrow the filters to download up to 5000 records.':totals.n?`<p><a href="${path}/download?${h(filters.toString())}">Download cancellations CSV</a></p>`:''}
 ${rows.length?`<h2>Latest matching records</h2><p>Showing up to 20 records.</p><ul>${rows.map(r=>`<li><a href="/admin/orders/${h(r.order_id)}">${h(ref(r))}</a> · ${h(r.ist)} IST · ${kinds[r.kind]} · ${statuses[r.status]}
 ${r.kind==='item'?`· SKU ${h(r.sku)} · ${r.requested} requested`:''} · ${r.cancelled} cancelled</li>`).join('')}</ul>`:'<p>No records match these filters.</p>'}`;
}
