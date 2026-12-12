import {orderPaymentFilter,orderPaymentLabel,orderPaymentModeSql,readOrderPaymentFilter} from './demo-payment.mjs';
import {csvCell} from './csv.mjs';
import {fail} from './catalogue.mjs';
import {labels,stages} from './orders.mjs';
import {escapeHtml as h} from '../public/html.mjs';

const day=86_400_000, india=330*60_000, limit=5000;
const path='/admin/reports/orders';
const date=ms=>new Date(ms).toISOString().slice(0,10);
const dbTime=ms=>new Date(ms).toISOString().slice(0,19).replace('T',' ');

function dayStart(value){
 if(!/^20\d{2}-\d{2}-\d{2}$/.test(value))throw fail(422,'Enter valid dates between 2000 and 2099.');
 const ms=Date.parse(value+'T00:00:00Z');
 if(!Number.isFinite(ms)||date(ms)!==value)throw fail(422,'Enter a valid calendar date.');
 return ms;
}

export function reportRange(req,now,user){
 if(user.role!=='owner')throw fail(403,'Only the owner can view or export order reports.');
 const query=new URL(req.url,'http://localhost').searchParams;
 const today=dayStart(date(now+india));
 const from=query.get('from')??date(today-29*day), to=query.get('to')??date(today);
 const first=dayStart(from), last=dayStart(to);
 if(last<first||last-first>=366*day)throw fail(422,'Choose an ordered date range of up to 366 days.');
 return {query,from,to,args:[dbTime(first-india),dbTime(last+day-india)]};
}

function filters(req,now,user){
 const {query,from,to,args}=reportRange(req,now,user);
 const state=query.get('state')??'',payment=readOrderPaymentFilter(query);
 if(state&&!stages.includes(state))throw fail(422,'Choose a valid order status.');
 return {from,to,state,payment,args:[...args,...(state?[state]:[]),...(payment?[payment]:[])]};
}

const matching=({state,payment})=>`FROM orders o
 LEFT JOIN demo_order_states p ON p.order_id=o.id
 LEFT JOIN demo_order_delivery d ON d.order_id=o.id
 LEFT JOIN demo_coupon_uses c ON c.order_id=o.id
 LEFT JOIN demo_order_cod pay ON pay.order_id=o.id
 WHERE o.created_at>=? AND o.created_at<?${state?" AND p.state=?":''}${payment?" AND ("+orderPaymentModeSql+")=?":""}`;
const columns=`o.id,o.created_at,p.state AS state,o.subtotal_minor AS items,
 coalesce(c.discount_minor,0) AS discount,d.shipping_minor AS delivery,
 o.subtotal_minor-coalesce(c.discount_minor,0)+d.shipping_minor AS total,(${orderPaymentModeSql}) AS payment`;
const inr=new Intl.NumberFormat('en-IN',{maximumFractionDigits:0});
const decimal=(n,separator='')=>{
 const whole=n/100n;
 return (separator?inr.format(whole):String(whole))+'.'+String(n%100n).padStart(2,'0');
};
const money=n=>n===null?'Not saved':'₹'+decimal(n,',');
const reference=id=>id.slice(0,8).toUpperCase();
const prepared=(db,sql)=>{
 const statement=db.prepare(sql);
 statement.setReadBigInts(true);
 return statement;
};

export function reportPanel(db,req,user,now){
 const f=filters(req,now,user), where=matching(f);
 const summary=prepared(db,`SELECT count(*) AS count,count(d.shipping_minor) AS quoted,count(pay.order_id) AS cod,
   coalesce(sum(o.subtotal_minor),0) AS items,coalesce(sum(c.discount_minor),0) AS discount,
   coalesce(sum(d.shipping_minor),0) AS delivery,
   sum(o.subtotal_minor-coalesce(c.discount_minor,0)+d.shipping_minor) AS total ${where}`).get(...f.args);
 const recent=prepared(db,`SELECT ${columns} ${where} ORDER BY o.created_at DESC,o.id DESC LIMIT 20`).all(...f.args);
 const query=new URLSearchParams({from:f.from,to:f.to,state:f.state,payment:f.payment}).toString();
 return `<p><a href="/admin/reports/cancellations">Cancellation report</a></p><p>Demo orders only. These are original order amounts, not revenue, money received or refunds.
  Amounts include cancelled orders when they match the filters.</p>
 <form method="get" action="${path}">
 <label>From date (IST)<input type="date" name="from" required value="${h(f.from)}" min="2000-01-01" max="2099-12-31"></label>
 <label>Through date (IST)<input type="date" name="to" required value="${h(f.to)}" min="2000-01-01" max="2099-12-31"></label>
 <label>Current status<select name="state"><option value="">All statuses</option>${stages.map(s=>`<option value="${s}"${s===f.state?' selected':''}>${labels[s]}</option>`).join('')}</select></label>
 ${orderPaymentFilter(f.payment)}
 <button>Apply filters</button></form>
 <h2>Order summary</h2>
 <dl><dt>Orders</dt><dd>${summary.count}</dd><dt>Simulated cash-on-delivery orders</dt><dd>${summary.cod}</dd><dt>Items before discounts</dt><dd>${money(summary.items)}</dd>
 <dt>Discounts</dt><dd>${money(summary.discount)}</dd><dt>Saved delivery charges</dt><dd>${money(summary.delivery)}</dd>
 <dt>Order value with saved delivery quotes</dt><dd>${summary.count===0n?money(0n):money(summary.total)}</dd></dl>
 ${summary.quoted<summary.count?`<p>${summary.count-summary.quoted} order(s) without a saved delivery quote are excluded from order value.</p>`:''}
 ${summary.count>BigInt(limit)?`<p>Narrow the date range, status or payment choice to export up to ${limit} orders.</p>`:summary.count>0n?`<p><a href="${path}/download?${h(query)}">Download orders CSV</a></p>`:''}
 <h2>Latest matching orders</h2>
 ${recent.length?`<ul>${recent.map(r=>`<li><a href="/admin/orders/${h(r.id)}">Demo ${h(reference(r.id))}</a> · ${labels[r.state]} · ${orderPaymentLabel(r.payment)} · ${money(r.total)}</li>`).join('')}</ul>
 <p>Showing up to 20 latest orders. The CSV uses the same filters.</p>`:'<p>No orders match these filters.</p>'}`;
}

export function reportDownload(db,req,user,now){
 const f=filters(req,now,user);
 const rows=prepared(db,`SELECT ${columns} ${matching(f)} ORDER BY o.created_at DESC,o.id DESC LIMIT ${limit+1}`).all(...f.args);
 if(rows.length>limit)throw fail(422,'Narrow the report to export up to 5000 orders.');
 const amount=n=>n===null?'':decimal(n);
 const header='Demo order reference,Placed at (IST),Current fulfilment status,Currency,Items before discounts,Discount,Delivery charge,Original order value,Demo payment choice';
 const lines=rows.map(r=>[
   csvCell('DEMO-'+reference(r.id)),
   csvCell(new Date(Date.parse(r.created_at.replace(' ','T')+'Z')+india).toISOString().slice(0,19).replace('T',' ')),
   csvCell(labels[r.state]),'INR',amount(r.items),amount(r.discount),amount(r.delivery),amount(r.total),csvCell(orderPaymentLabel(r.payment))
 ].join(','));
 return {filename:`hari-house-demo-orders-${f.from}-to-${f.to}.csv`,csv:[header,...lines,''].join('\r\n')};
}
