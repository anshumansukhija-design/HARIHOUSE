import {fail} from './catalogue.mjs';
import {labels,pendingCancellationOrdersSql} from './orders.mjs';
import {batchPackedPath} from './batch-packed.mjs';
import {escapeHtml as h} from '../public/html.mjs';

const path='/admin/orders/pick-list',maxOrders=15,pageSize=25;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const demoRef=id=>'Demo '+id.slice(0,8).toUpperCase();
const from=`FROM orders o LEFT JOIN demo_order_states p ON p.order_id=o.id
 LEFT JOIN (${pendingCancellationOrdersSql}) cr ON cr.order_id=o.id`;
const pending='cr.order_id IS NOT NULL AS cancellation_pending';
const warning='Cancellation pending. Review before picking.';
const badge=`<strong class="cancel-badge">${warning}</strong>`;
const state="p.state";
const openStates=new Set(['placed','packing']);
function skipPendingFilter(params){
 const values=params.getAll('skip_pending');
 if(values.length>1||(values.length===1&&values[0]!=='1'))throw fail(422,'Choose a valid packing list filter.');
 return values.length===1;
}
function pickPage(page,skipPending){
 const query=new URLSearchParams();
 if(skipPending)query.set('skip_pending','1');
 if(page>1)query.set('page',String(page));
 return path+(query.size?'?'+query:'');
}
function staff(user){
 if(!['staff','owner'].includes(user.role))throw fail(403,'Staff access required.');
}

export function pickListPanel(db,req,user){
 staff(user);
 const query=new URL(req.url,'http://localhost').searchParams;
 const skipPending=skipPendingFilter(query);
 const number=query.get('page')??'1';
 if(!/^[1-9]\d{0,4}$/.test(number))throw fail(422,'Choose a valid page.');
 const page=Number(number);
 const rows=db.prepare(`SELECT o.id,datetime(o.created_at,'+330 minutes') AS placed_ist,${state} AS state,${pending} ${from}
   WHERE ${state} IN ('placed','packing') ${skipPending?'AND cr.order_id IS NULL':''}
   ORDER BY o.created_at,o.id LIMIT ? OFFSET ?`).all(pageSize+1,(page-1)*pageSize);
 return `<p>Select up to ${maxOrders} demo orders on this page. Only placed or packing orders can be included.</p>
 <p>${skipPending?'Showing orders without pending cancellations.':'Showing all placed and packing orders.'}
 <a href="${pickPage(1,!skipPending)}">${skipPending?'Show all orders':'Skip pending cancellations'}</a></p>
 <p>Review flagged orders before picking. Generating a list does not change orders, shipping, payments, or stock.</p>
 ${rows.length?`<form method="post" action="${path}">
 <input type="hidden" name="csrf" value="${h(user.csrf)}">
 ${skipPending?'<input type="hidden" name="skip_pending" value="1">':''}
 <fieldset><legend>Orders to pick</legend>
 ${rows.slice(0,pageSize).map(r=>`<div><label class="pick-order"><span><input type="checkbox" name="order" value="${h(r.id)}"> ${h(demoRef(r.id))}</span>
 <span>${labels[r.state]} · ${h(r.placed_ist)} IST${r.cancellation_pending?' · '+badge:''}</span></label>
 ${r.cancellation_pending?`<a href="/admin/orders/${h(r.id)}">Review cancellation for ${h(demoRef(r.id))}</a>`: ''}</div>`).join('')}
 </fieldset><button>Generate packing list</button></form>`:skipPending?'<p>No orders without pending cancellations on this page.</p>':'<p>No placed or packing orders on this page.</p>'}
 <nav aria-label="Picking pages">
 ${page>1?`<a href="${h(pickPage(page-1,skipPending))}">Previous page</a> · `:''}Page ${page}
 ${rows.length>pageSize?` · <a href="${h(pickPage(page+1,skipPending))}">Next page</a>`:''}
 </nav><p><a href="/admin/orders">Back to demo orders</a></p>`;
}

function collect(db,ids,packingOnly){
 const selected=db.prepare(`SELECT o.id,${state} AS state,p.version,${pending},
   i.product_id AS sku,i.name,i.remaining AS quantity ${from}
   LEFT JOIN demo_order_line_units i ON i.order_id=o.id AND i.remaining>0 WHERE o.id IN (${ids.map(()=>'?').join(',')})
   ORDER BY o.created_at,o.id,i.product_id`).all(...ids);
 const orders=new Map(),counts=new Map();
 const stale=()=>fail(409,packingOnly?'A selected order is no longer in Packing. No sheet was generated.':'An order is no longer eligible. Choose the orders again.');
 for(const r of selected){
  if(!(packingOnly?r.state==='packing':openStates.has(r.state))||r.sku===null)throw stale();
  if(!orders.has(r.id))orders.set(r.id,{id:r.id,state:r.state,version:r.version,cancellationPending:Boolean(r.cancellation_pending),lines:[]});
  orders.get(r.id).lines.push({sku:r.sku,name:r.name,quantity:r.quantity});
  if(!counts.has(r.sku))counts.set(r.sku,{sku:r.sku,names:new Set(),units:0});
  const totals=counts.get(r.sku);
  totals.units+=r.quantity;
  totals.names.add(r.name);
 }
 if(orders.size!==ids.length)throw stale();
 return {orders:[...orders.values()],picks:[...counts.values()].sort((a,b)=>a.sku.localeCompare(b.sku))};
}

export function packingList(db,user,form,{packingOnly=false}={}){
 staff(user);
 const filter=skipPendingFilter(form),skipPending=packingOnly||filter;
 const ids=form.getAll('order');
 if(!ids.length||ids.length>maxOrders||new Set(ids).size!==ids.length||ids.some(id=>!uuid.test(id))){
  throw fail(422,'Select 1 to 15 different demo orders.');
 }
 const {orders,picks}=collect(db,ids,packingOnly);
 const units=picks.reduce((total,p)=>total+p.units,0);
 const flagged=orders.filter(o=>o.cancellationPending).length;
 if(skipPending&&flagged)throw fail(409,'A selected order now has a pending cancellation. No list was generated. Choose orders again.');
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <title>Demo batch packing list | Hari House</title><link rel="stylesheet" href="/shop.css"><script type="module" src="/print-order.js"></script></head>
 <body class="order-summary"><main class="wrap admin pick-sheet">
 <nav class="order-summary-controls" aria-label="Packing list actions"><a href="${pickPage(1,skipPending)}">Choose different orders</a>
 <button id="summary-print" type="button" class="pill" hidden>Print or save as PDF</button></nav>
 <h1>Demo batch packing list</h1>
 <p class="summary-notice"><strong>Demo only.</strong> Not a shipping label. Recheck order status before picking from a printed copy.</p>
 <p>${orders.length} order(s) · ${picks.length} SKU(s) · ${units} unit(s)</p>
 ${flagged?`<p class="summary-notice"><strong>Review cancellations before picking.</strong> ${flagged} selected order(s) had a pending cancellation when this list was generated. The totals still include their remaining units.</p>`:''}
 <h2>Pick totals by SKU</h2>
 <table><thead><tr><th scope="col">SKU</th><th scope="col">Name as ordered</th><th scope="col">Units</th><th scope="col">Picked</th></tr></thead>
 <tbody>${picks.map(p=>`<tr><th scope="row">${h(p.sku)}</th><td>${[...p.names].map(h).join(' / ')}</td>
 <td>${p.units}</td><td><span class="pick-blank" aria-hidden="true"></span></td></tr>`).join('')}</tbody></table>
 <h2>Split picked units by order</h2>
 ${orders.map(o=>`<section class="pick-split"><h3>${h(demoRef(o.id))} · ${labels[o.state]}</h3>
 ${o.cancellationPending?`<p>${badge}</p>`:''}
 <ul>${o.lines.map(line=>`<li>${h(line.sku)} · ${h(line.name)} × ${line.quantity}</li>`).join('')}</ul></section>`).join('')}
 ${packingOnly?`<section class="order-summary-controls" aria-label="Finish packing">
 <form method="post" action="${batchPackedPath}">
 <p>Once every order on this sheet is packed, review the batch before marking it Packed.</p>
 <input type="hidden" name="csrf" value="${h(user.csrf)}">
 ${orders.map(o=>`<input type="hidden" name="order" value="${h(o.id)}:${o.version}">`).join('')}
 <button name="action" value="review">Review marking this batch packed</button>
 </form></section>`:''}
 </main></body></html>`;
}
