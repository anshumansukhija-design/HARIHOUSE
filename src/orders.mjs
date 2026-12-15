import {day,india,dbTime,dayStart} from './ist-dates.mjs';
import {cancellationEstimatePanel} from './cancellation-estimate.mjs';
import {closeItemRequest,itemPanel,itemPending,migrateItemCancellation} from './item-cancellation.mjs';
import {migrateProductCancellation,effectiveCancellationConditions,displayOrderCancellationRules} from './product-cancellation.mjs';
import {migrateCancellationConditions,currentCancellationConditions,requestCancellationConditions,cancellationWindowOpen,cancellationSettingsPath} from './cancellation-conditions.mjs';
import {orderPaymentChoice,orderPaymentFilter,orderPaymentLabel,orderPaymentModeSql,readOrderPaymentFilter} from './demo-payment.mjs';
import {savedCouponUse} from './coupons.mjs';
import {createHash} from 'node:crypto';
import {audit,fail,transaction} from './catalogue.mjs';
import {physicalStock} from './reservations.mjs';
import {escapeHtml as h} from '../public/html.mjs';

const packingSteps=['placed','packing','packed','dispatched','delivered'];
export const stages=[...packingSteps,'cancelled'];
const nextFor=state=>state==='cancelled'?null:packingSteps[packingSteps.indexOf(state)+1];
const dispatched=state=>state==='dispatched'||state==='delivered';
export const labels={placed:'Placed',packing:'Packing',packed:'Packed',dispatched:'Dispatched',delivered:'Delivered',cancelled:'Cancelled'};
const tokenPattern=/^[a-f0-9]{64}$/;
const hash=value=>createHash('sha256').update(value).digest('hex');
const money=n=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(n/100);
const short=id=>id.slice(0,8).toUpperCase();
const trackingRef=id=>'DEMO-'+short(id);
export const pendingCancellationOrdersSql="SELECT order_id FROM buyer_cancel_requests WHERE status='pending' UNION SELECT order_id FROM demo_item_requests WHERE status='pending'";

export function migrateOrders(db){
 db.exec(`
  CREATE TABLE IF NOT EXISTS order_progress (
    order_id TEXT PRIMARY KEY REFERENCES orders(id),
    state TEXT NOT NULL CHECK(state IN ('placed','packing','packed','dispatched','delivered')),
    version INTEGER NOT NULL CHECK(version>=1)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS order_progress_events (
    order_id TEXT NOT NULL REFERENCES orders(id),
    version INTEGER NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('packing','packed','dispatched','delivered')),
    actor TEXT NOT NULL REFERENCES operators(name),
    note TEXT NOT NULL,
    at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(order_id,version)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS demo_parcel_details (
    order_id TEXT PRIMARY KEY REFERENCES orders(id),
    carrier TEXT NOT NULL CHECK(length(trim(carrier)) BETWEEN 1 AND 80),
    reference TEXT NOT NULL CHECK(length(reference) BETWEEN 1 AND 64)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS demo_parcel_reference_lookup
    ON demo_parcel_details(reference COLLATE NOCASE);
  CREATE TABLE IF NOT EXISTS demo_parcel_corrections (
    order_id TEXT NOT NULL REFERENCES demo_parcel_details(order_id),
    revision INTEGER NOT NULL CHECK(revision>=1),
    old_carrier TEXT NOT NULL,
    old_reference TEXT NOT NULL,
    new_carrier TEXT NOT NULL,
    new_reference TEXT NOT NULL,
    reason TEXT NOT NULL,
    actor TEXT NOT NULL REFERENCES operators(name),
    at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(order_id,revision)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS demo_order_cancellations (
    order_id TEXT PRIMARY KEY REFERENCES orders(id),
    version INTEGER NOT NULL CHECK(version>=2),
    actor TEXT NOT NULL REFERENCES operators(name),
    reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 240),
    at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) STRICT;
  CREATE VIEW IF NOT EXISTS demo_order_states AS
    SELECT o.id AS order_id,
      CASE WHEN c.order_id IS NOT NULL THEN 'cancelled' ELSE coalesce(p.state,'placed') END AS state,
      coalesce(c.version,p.version,1) AS version
    FROM orders o LEFT JOIN order_progress p ON p.order_id=o.id
    LEFT JOIN demo_order_cancellations c ON c.order_id=o.id;
  CREATE TABLE IF NOT EXISTS buyer_cancel_requests (
    order_id TEXT PRIMARY KEY REFERENCES orders(id),
    status TEXT NOT NULL CHECK(status IN ('pending','approved','declined','packing')),
    requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    decided_at TEXT, actor TEXT REFERENCES operators(name)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS local_tracking_secret (
    id INTEGER PRIMARY KEY CHECK(id=1),
    secret TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS order_tracking_links (
    order_id TEXT PRIMARY KEY REFERENCES orders(id),
    token_hash TEXT NOT NULL UNIQUE,
    expires_ms INTEGER NOT NULL
  ) STRICT;
 `);
 migrateCancellationConditions(db);
 migrateProductCancellation(db);
 migrateItemCancellation(db);
}

function adminOrder(db,id){
 const row=db.prepare(`SELECT o.id,o.created_at,o.subtotal_minor,
   p.state,p.version,
   d.shipping_minor,d.synthetic_pin
   FROM orders o JOIN demo_order_states p ON p.order_id=o.id
   LEFT JOIN demo_order_delivery d ON d.order_id=o.id WHERE o.id=?`).get(id);
 if(!row)throw fail(404,'Demo order not found.');
 return row;
}

export function guestOrderId(db,token,now){
 if(typeof token!=='string'||!tokenPattern.test(token))throw fail(404,'Tracking link is invalid or expired.');
 const access=db.prepare('SELECT order_id FROM order_tracking_links WHERE token_hash=? AND expires_ms>?').get(hash(token),now);
 if(!access)throw fail(404,'Tracking link is invalid or expired.');
 return access.order_id;
}

export function requestStatus(db,id){
 return db.prepare('SELECT status FROM buyer_cancel_requests WHERE order_id=?').get(id)?.status??null;
}

function recordCancellationRequest(db,id){
 if(itemPending(db,id))throw fail(409,'An item request is awaiting review.');
 const existing=requestStatus(db,id);
 if(existing)return {status:existing};
 if(adminOrder(db,id).state!=='placed')throw fail(409,'Cancellation requests close when packing starts or an order is cancelled.');
 db.prepare("INSERT INTO buyer_cancel_requests(order_id,status) VALUES(?,'pending')").run(id);
 return {status:'pending'};
}

export function requestCancellation(db,token,now){
 return transaction(db,()=>recordCancellationRequest(db,guestOrderId(db,token,now)));
}

export function requestAccountCancellation(db,profile,id,revision,now,orderVersion){
 return transaction(db,()=>{
  if(!db.prepare('SELECT 1 FROM demo_account_orders WHERE profile_id=? AND order_id=?').get(profile,id))
   throw fail(404,'Demo order not found.');
  const existing=requestStatus(db,id);
  if(existing)return {status:existing};
  const order=adminOrder(db,id),conditions=currentCancellationConditions(db);
  if(order.version>1&&String(order.version)!==orderVersion)throw fail(409,'Order quantities changed. Reopen the order before submitting.');
  const effective=effectiveCancellationConditions(db,id,conditions);
  if(effective.hasDefault&&revision!==String(conditions.revision))throw fail(409,'Cancellation conditions changed. Reopen the order and review them before requesting cancellation.');
  if(!cancellationWindowOpen(order,effective,now))throw fail(409,'The cancellation request window has ended.');
  const result=recordCancellationRequest(db,id);
  db.prepare('INSERT INTO cancellation_request_conditions VALUES(?,?)').run(id,conditions.revision);
  return result;
 });
}

function resolveRequest(db,id,status,actor){
 return db.prepare("UPDATE buyer_cancel_requests SET status=?,decided_at=CURRENT_TIMESTAMP,actor=? WHERE order_id=? AND status='pending'")
   .run(status,actor,id).changes;
}

export function declineRequest(db,user,id,form){
 if(user.role!=='owner')throw fail(403,'Owner access required.');
 return transaction(db,()=>{
  const current=adminOrder(db,id);
  if(current.state!=='placed'||String(current.version)!==form.get('version')||!resolveRequest(db,id,'declined',user.name))
    throw fail(409,'This request is no longer actionable. Refresh the order.');
 });
}

// Only use after the caller checks ownership or validates the legacy tracking token.
export function recordedOrderProgress(db,id,placedAt){
 const events=db.prepare(`SELECT state,at,version FROM order_progress_events WHERE order_id=?
   UNION ALL SELECT 'cancelled' AS state,at,version FROM demo_order_cancellations WHERE order_id=? ORDER BY version`).all(id,id);
 return [{state:'placed',label:labels.placed,at:placedAt},...events.map(e=>({state:e.state,label:labels[e.state],at:e.at}))];
}

export function guestTracking(db,token,now){
 const order=adminOrder(db,guestOrderId(db,token,now));
 return {demo:true,reference:short(order.id),state:order.state,status:labels[order.state],
   events:recordedOrderProgress(db,order.id,order.created_at),
   cancellationRequest:requestStatus(db,order.id),dispatchReference:dispatched(order.state)?trackingRef(order.id):null};
}

function recordProgress(db,user,current,state,note){
 const version=current.version+1,id=current.id;
 db.prepare(`INSERT INTO order_progress VALUES(?,?,?) ON CONFLICT(order_id)
  DO UPDATE SET state=excluded.state,version=excluded.version`).run(id,state,version);
 db.prepare('INSERT INTO order_progress_events(order_id,version,state,actor,note) VALUES(?,?,?,?,?)')
  .run(id,version,state,user.name,note);
 if(state==='packing'){resolveRequest(db,id,'packing',user.name);closeItemRequest(db,id,user.name);}
}
function requireOrderStaff(user){
 if(!['owner','staff'].includes(user.role))throw fail(403,'Staff access required.');
}

function parcelFields(form){
   const carriers=form.getAll('demo_carrier'),references=form.getAll('demo_parcel_reference');
   const carrier=(carriers[0]??'').trim(),reference=(references[0]??'').trim();
   if(carriers.length>1||references.length>1||Boolean(carrier)!==Boolean(reference)||
      carrier.length>80||/[\p{Cc}\p{Cf}]/u.test(carrier)||
      (reference&&!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(reference)))
    throw fail(422,'Enter both a test carrier name and a parcel reference, or leave both blank. References use letters, numbers, hyphens or underscores.');
   return {carrier,reference};
}

export function advanceOrder(db,user,id,form){
 requireOrderStaff(user);
 return transaction(db,()=>{
   const current=adminOrder(db,id);
   if(form.get('version')!==String(current.version))throw fail(409,'Order status has changed. Reopen this order before trying again.');
   const state=form.get('state');
   if(!state||state!==nextFor(current.state))throw fail(422,'That status is not the next packing or delivery step.');
   const note=(form.get('note')??'').trim();
   if(note.length>240||/[\x00-\x1f]/.test(note))throw fail(422,'Enter a short packing note with no control characters.');
   const {carrier,reference}=parcelFields(form);
   if(carrier&&state!=='dispatched')throw fail(422,'Record parcel details only when dispatching.');
   recordProgress(db,user,current,state,note);
   if(carrier)db.prepare('INSERT INTO demo_parcel_details(order_id,carrier,reference) VALUES(?,?,?)').run(id,carrier,reference);
 });
}

export const maxPackedBatch=15;
const packedChoice=/^([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}):([1-9][0-9]{0,9})(?::([1-9][0-9]{0,9}))?$/;

export function reviewPackedBatch(db,user,form,start=false,confirm=false){
 requireOrderStaff(user);
 const choices=form.getAll('order'),seen=new Set();
 if(!choices.length||choices.length>maxPackedBatch)throw fail(422,start?'Select 1 to 15 placed orders.':'Select 1 to 15 orders currently in Packing.');
 return choices.map(value=>{
  const match=packedChoice.exec(value);
  if(!match||seen.has(match[1])||Boolean(match[3])!==(start&&confirm))throw fail(422,'Select each valid order once.');
  const [,id,revision,reviewedUnits]=match;seen.add(id);
  const row=db.prepare(`SELECT o.id,o.created_at,p.state,p.version,
   (SELECT coalesce(sum(remaining),0) FROM demo_order_line_units WHERE order_id=o.id) AS units
   ${start?`,EXISTS(SELECT 1 FROM (${pendingCancellationOrdersSql}) cr WHERE cr.order_id=o.id) AS cancellation_pending`:''}
   FROM orders o JOIN demo_order_states p ON p.order_id=o.id WHERE o.id=?`).get(id);
  if(!row||row.state!==(start?'placed':'packing')||String(row.version)!==revision||row.units<1||
     (start&&confirm&&String(row.units)!==reviewedUnits))
   throw fail(409,start?'One of these orders changed or no longer awaits packing. No orders in the batch were updated.':
    'One of these orders changed or is no longer in Packing. No orders in the batch were updated.');
  if(start&&row.cancellation_pending)
   throw fail(409,'A selected order has a pending cancellation. Review it first. No orders in the batch were updated.');
  return row;
 });
}

export function markBatchPacked(db,user,form,start=false){
 requireOrderStaff(user);
 if(form.get('reviewed')!=='on')throw fail(422,'Confirm that you reviewed the selected orders.');
 return transaction(db,()=>{
  const rows=reviewPackedBatch(db,user,form,start,true);
  for(const row of rows)recordProgress(db,user,row,start?'packing':'packed',start?'Started packing in a reviewed batch.':'Marked packed in a reviewed batch.');
  return rows;
 });
}

export function cancelOrder(db,user,id,form,approveRequest=false){
 if(user.role!=='owner')throw fail(403,'Only the owner can cancel demo orders.');
 return transaction(db,()=>{
  const current=adminOrder(db,id);
  if(form.get('version')!==String(current.version))throw fail(409,'Order status has changed. Reopen this order before trying again.');
  if(current.state!=='placed')throw fail(409,'Only placed demo orders can be cancelled before packing starts.');
  if(approveRequest&&requestStatus(db,id)!=='pending')throw fail(409,'This request is no longer pending.');
  const reason=approveRequest?'Approved buyer cancellation request':(form.get('reason')??'').trim();
  if(!reason||reason.length>240||/[\x00-\x1f\x7f]/.test(reason))throw fail(422,'Enter a short cancellation reason without control characters.');
  const consumed=db.prepare('SELECT product_id AS sku,restorable AS units FROM demo_order_line_units WHERE order_id=? AND restorable>0 ORDER BY sku').all(id);
  const restore=db.prepare(`INSERT INTO stock_movements(sku,revision,kind,delta,balance,reason,actor)
    VALUES(?,?,'adjustment',?,?,?,?)`);
  for(const line of consumed){
   // A later stock movement already includes this order's deduction in its balance.
   // Credit the latest balance; never edit the original consumption or old counts.
   const last=physicalStock(db,line.sku);
   if(!last||last.balance+line.units>1000000000)
    throw fail(409,'Stock cannot be restored within the supported range. No cancellation was recorded.');
   restore.run(line.sku,last.revision+1,line.units,last.balance+line.units,'Cancelled demo order '+id,user.name);
  }
  db.prepare('INSERT INTO demo_order_cancellations(order_id,version,actor,reason) VALUES(?,?,?,?)')
    .run(id,current.version+1,user.name,reason);
  closeItemRequest(db,id,user.name);
  resolveRequest(db,id,'approved',user.name);
 });
}

function queryFor(req){
 const parsed=new URL(req.url,'http://localhost').searchParams;
 const state=parsed.get('state')||'';
 const term=(parsed.get('q')||'').trim().toLowerCase();
 const page=Number(parsed.get('page')??1);
 const order=parsed.get('sort')??'newest';
 if(!['newest','oldest','packed-oldest'].includes(order))throw fail(422,'Choose a valid order sort.');
 const sort=order==='packed-oldest'&&state!=='packed'?'newest':order;
 const parcel=(parsed.get('parcel')??'').trim();
 if(parcel&&!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(parcel))throw fail(422,'Search using the complete test parcel reference.');
 if(state&&!stages.includes(state))throw fail(422,'Choose a valid order status.');
 if(term&&!/^(?:[a-f0-9]{1,8}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(term))
   throw fail(422,'Search using the order reference or full order ID.');
 if(!Number.isInteger(page)||page<1||page>100000)throw fail(422,'Choose a valid order page.');
 const pending=parsed.get('pending')||'';
 if(pending&&pending!=='1')throw fail(422,'Choose a valid cancellation request filter.');
 const missingParcel=parsed.get('missing_parcel')??'';
 if(missingParcel&&missingParcel!=='1')throw fail(422,'Choose a valid parcel details filter.');
 const from=parsed.get('from')??'',to=parsed.get('to')??'';
 const first=from?dayStart(from):null,last=to?dayStart(to):null;
 if(first!==null&&last!==null&&last<first)throw fail(422,'Choose a through date on or after the from date.');
 return {state,term,parcel,page,pending,missingParcel,from,to,sort,
  startUtc:first===null?null:dbTime(first-india),endUtc:last===null?null:dbTime(last+day-india),
  payment:readOrderPaymentFilter(parsed)};
}
function orderQueueQuery({state,term,payment,sort,from,to,parcel,missingParcel,pending,page}){
 return '?'+new URLSearchParams({state,q:term,payment,...(sort==='oldest'||(state==='packed'&&sort==='packed-oldest')?{sort}:{}),...(from?{from}:{}),...(to?{to}:{}),
  ...(parcel?{parcel}:{}),...(missingParcel?{missing_parcel:missingParcel}:{}),...(pending?{pending}:{}),page:String(page)});
}

export const dispatchQueuePath='/admin/orders?state=packed&sort=packed-oldest';
export function dispatchQueueQuery(req){
 const params=new URL(req.url,'http://localhost').searchParams;
 if(params.get('state')!=='packed')return '';
 try{return orderQueueQuery(queryFor(req));}
 catch(error){if(error.status!==422)throw error;return '';}
}

export function ordersPanel(db,req,user){
 requireOrderStaff(user);
 const filters=queryFor(req);
 const {state,term,parcel,page,payment,pending,missingParcel,from,to,sort,startUtc,endUtc}=filters;
 const direction=sort==='oldest'||sort==='packed-oldest'?'ASC':'DESC';
 const packedAt=state==='packed'?`(SELECT datetime(e.at,'+330 minutes') FROM order_progress_events e
  WHERE e.order_id=o.id AND e.version=p.version AND e.state='packed')`:'NULL';
 const missingClause="p.state='dispatched' AND parcel_details.order_id IS NULL";
 const clauses=`FROM orders o JOIN demo_order_states p ON p.order_id=o.id
   LEFT JOIN demo_order_cod pay ON pay.order_id=o.id
   LEFT JOIN demo_parcel_details parcel_details ON parcel_details.order_id=o.id
   LEFT JOIN (${pendingCancellationOrdersSql}) cr ON cr.order_id=o.id
   WHERE 1=1 ${parcel?'AND o.id IN (SELECT order_id FROM demo_parcel_details WHERE reference COLLATE NOCASE=?)':''}
   ${missingParcel?'AND '+missingClause:''}
   ${from?'AND o.created_at>=?':''} ${to?'AND o.created_at<?':''}
   AND (?='' OR cr.order_id IS NOT NULL) AND (?='' OR substr(o.id,1,length(?))=?) AND (?='' OR (${orderPaymentModeSql})=?)`;
 const params=[...(parcel?[parcel]:[]),...(from?[startUtc]:[]),...(to?[endUtc]:[]),pending,term,term,term,payment,payment];
 const rows=db.prepare(`SELECT o.id,datetime(o.created_at,'+330 minutes') AS placed_ist,o.subtotal_minor,p.state AS state,cr.order_id IS NOT NULL AS pending,
   (${missingClause}) AS parcel_missing, ${packedAt} AS packed_ist,
   (${orderPaymentModeSql}) AS payment ${clauses} AND (?='' OR p.state=?)
   ORDER BY ${sort==='packed-oldest'?'packed_ist ASC NULLS LAST,':''} o.created_at ${direction},o.id ${direction} LIMIT 21 OFFSET ?`).all(...params,state,state,(page-1)*20);
 const stats=db.prepare(`SELECT p.state AS state,count(*) AS count
   ${clauses} GROUP BY p.state`).all(...params);
 const pendingTotal=db.prepare(`SELECT count(*) AS count FROM (${pendingCancellationOrdersSql})`).get().count;
 const missingTotal=db.prepare(`SELECT count(*) AS count FROM demo_order_states p
   LEFT JOIN demo_parcel_details parcel_details ON parcel_details.order_id=p.order_id WHERE ${missingClause}`).get().count;
 const url=(n,current=state,onlyPending=pending)=>'/admin/orders'+orderQueueQuery({...filters,state:current,pending:onlyPending,page:n});
 const queue=state==='packed'?h(orderQueueQuery(filters)):'';
 return `<p>Local demo orders only. No payment is taken and nothing ships.</p>
 ${user.role==='owner'?'<p><a href="/admin/reports/cancellations">Cancellation report</a></p>':''}
 <nav aria-label="Cancellation review"><a href="${h(url(1,state,'1'))}">Pending cancellation requests (${pendingTotal} overall)</a> · <a href="/admin/orders">View all orders</a></nav>
 <p><a href="/admin/orders?missing_parcel=1">Dispatched without test parcel details (${missingTotal} overall)</a>. Test parcel details are optional.</p>
 <p><a href="/admin/orders/pick-list">Build a batch packing list</a> · <a href="/admin/orders/batch-start">Start packing in batches</a> · <a href="/admin/orders/batch-packed">Mark orders packed in batches</a></p>
 <p><a href="/admin/orders?state=placed&amp;sort=oldest">Oldest placed orders</a> · <a href="${h(dispatchQueuePath)}">Dispatch queue: packed orders</a></p>
 <ul>${stages.map(s=>`<li><a href="${h(url(1,s))}">${labels[s]} · ${stats.find(r=>r.state===s)?.count??0}</a></li>`).join('')}</ul>
 <p><a href="${cancellationSettingsPath}">Cancellation conditions settings (owner)</a></p>
 <form method="get" action="/admin/orders">
  <label>Order status<select name="state"><option value="">All statuses</option>${stages.map(s=>`<option value="${s}" ${s===state?'selected':''}>${labels[s]}</option>`).join('')}</select></label>
  ${orderPaymentFilter(payment)}
  <label>Sort orders<select name="sort"><option value="newest"${sort==='newest'?' selected':''}>Newest placed first</option><option value="oldest"${sort==='oldest'?' selected':''}>Oldest placed first</option>
  ${state==='packed'?`<option value="packed-oldest"${sort==='packed-oldest'?' selected':''}>Longest waiting since packed</option>`:''}</select></label>
  <label>Placed from (IST)<input name="from" type="date" min="2000-01-01" max="2099-12-31" value="${h(from)}"></label>
  <label>Placed through (IST)<input name="to" type="date" min="2000-01-01" max="2099-12-31" value="${h(to)}"></label>
  <label><input type="checkbox" name="pending" value="1" ${pending?'checked':''}> Pending cancellation requests only</label>
  <label>Order reference<input name="q" value="${h(term)}" maxlength="36"></label>
  <label>Test parcel reference (exact)<input name="parcel" value="${h(parcel)}" maxlength="64"></label>
  <label><input type="checkbox" name="missing_parcel" value="1" ${missingParcel?'checked':''}> Dispatched without test parcel details only</label>
  <button>Filter orders</button>
 </form>
 ${rows.length?`<ul>${rows.slice(0,20).map(r=>`<li><a href="/admin/orders/${h(r.id)}${queue}">Demo ${short(r.id)}</a>${r.pending?' <strong class="cancel-badge">Cancellation pending</strong>':''}${r.parcel_missing?' · No test parcel details':''} · Placed ${h(r.placed_ist)} IST · ${labels[r.state]}${state==='packed'?r.packed_ist?' at '+h(r.packed_ist)+' IST':' · Packed time not recorded':''} · ${orderPaymentLabel(r.payment)} · Items ${money(r.subtotal_minor)}</li>`).join('')}</ul>`:pending?'<p>No pending cancellation requests match these filters.</p>':'<p>No orders match.</p>'}
 <nav aria-label="Order pages">${page>1?`<a href="${h(url(page-1))}">Previous page</a> · `:''}Page ${page}${rows.length>20?` · <a href="${h(url(page+1))}">Next page</a>`:''}</nav>`;
}

function requestPanel(db,user,order,manual){
 const status=requestStatus(db,order.id);
 const linked=db.prepare('SELECT 1 FROM demo_account_orders WHERE order_id=?').get(order.id);
 if(!status&&!linked)return manual;
 const captured=status?requestCancellationConditions(db,order.id):null;
 const conditions=captured??(!status&&linked?currentCancellationConditions(db):null);
 const effective=effectiveCancellationConditions(db,order.id,conditions);
 const choices={pending:'Pending owner review',approved:'Approved',declined:'Declined',packing:'Closed when packing started'};
 const form=(action,label)=>`<form method="post" action="/admin/orders/${h(order.id)}/${action}">
 <input type="hidden" name="csrf" value="${h(user.csrf)}"><input type="hidden" name="version" value="${order.version}"><button>${label}</button></form>`;
 return `<div class="cancellation-grid">
 <section aria-labelledby="review-conditions"><h2 id="review-conditions">Cancellation conditions</h2>
 ${conditions?`<p>${captured?'Shown to the customer when they submitted':'Current conditions for new requests'} ${effective.hasDefault?' · Store default · Version '+conditions.revision:''}</p>${displayOrderCancellationRules(effective,conditions)}`:
  '<p>No saved conditions on this request. It may predate versioned conditions or have come from legacy guest tracking.</p>'}</section>
 <section aria-labelledby="review-decision"><h2 id="review-decision">Cancellation decision</h2>
 <p>Current fulfilment status: <strong>${labels[order.state]}</strong></p>
 ${status?`<p>Buyer cancellation request: <strong>${choices[status]}</strong></p>`:'<p>No buyer cancellation request.</p>'}
 ${status==='pending'&&order.state==='placed'&&user.role==='owner'?
  '<p>Approving cancels the entire demo order and restores tracked stock. No refund or message is sent.</p>'+form('approve-request','Approve and cancel demo order')+form('decline-request','Decline request'):''}
 ${manual}</section></div>`;
}

// Only render from authenticated order detail views, after access has been checked.
export function demoParcelDetails(db,id){
 const parcel=db.prepare('SELECT carrier,reference FROM demo_parcel_details WHERE order_id=?').get(id);
 return parcel?`<section><h2>Demo parcel details</h2><p>Test carrier: ${h(parcel.carrier)}</p>
 <p>Test parcel reference: ${h(parcel.reference)}</p><p>This is not a real shipment.</p></section>`:'';
}

function editableParcel(db,id){
 return db.prepare(`SELECT p.carrier,p.reference,coalesce((SELECT max(c.revision)
  FROM demo_parcel_corrections c WHERE c.order_id=p.order_id),0) AS revision
  FROM demo_parcel_details p WHERE p.order_id=?`).get(id);
}

export function correctDemoParcel(db,user,id,form){
 if(user.role!=='owner')throw fail(403,'Only the owner can correct demo parcel details.');
 return transaction(db,()=>{
  const order=adminOrder(db,id), parcel=editableParcel(db,id);
  if(!dispatched(order.state)||!parcel)throw fail(409,'This order has no dispatched parcel details to correct.');
  if(form.get('version')!==String(order.version)||form.get('parcel_revision')!==String(parcel.revision))
   throw fail(409,'The order or parcel details changed. Reopen the order and review the current details.');
  const {carrier,reference}=parcelFields(form);
  const reason=(form.get('reason')??'').trim();
  if(!carrier||!reason||reason.length>240||/[\p{Cc}\p{Cf}]/u.test(reason))
   throw fail(422,'Enter both parcel fields and a short reason for the correction.');
  if(carrier===parcel.carrier&&reference===parcel.reference)throw fail(422,'Change the carrier or parcel reference first.');
  db.prepare(`INSERT INTO demo_parcel_corrections
   (order_id,revision,old_carrier,old_reference,new_carrier,new_reference,reason,actor)
   VALUES(?,?,?,?,?,?,?,?)`).run(id,parcel.revision+1,parcel.carrier,parcel.reference,carrier,reference,reason,user.name);
  db.prepare('UPDATE demo_parcel_details SET carrier=?,reference=? WHERE order_id=?').run(carrier,reference,id);
 });
}

export function addDemoParcel(db,user,id,form){
 if(user.role!=='owner')throw fail(403,'Only the owner can add missing demo parcel details after dispatch.');
 return transaction(db,()=>{
  const order=adminOrder(db,id);
  if(order.state!=='dispatched'||form.get('version')!==String(order.version)||editableParcel(db,id))
   throw fail(409,'The order is no longer dispatched without parcel details. Reopen the order.');
  const {carrier,reference}=parcelFields(form);
  if(!carrier)throw fail(422,'Enter both a test carrier and parcel reference.');
  db.prepare('INSERT INTO demo_parcel_details(order_id,carrier,reference) VALUES(?,?,?)').run(id,carrier,reference);
  audit(db,user.name,'demo-parcel-added',id,order.version);
 });
}

function addParcelPanel(user,order){
 return `<details id="add-demo-parcel"><summary>Add missing test parcel details</summary>
 <p>Use test details only. Saving shows them to the signed-in shopper without changing the order status or sending a message.</p>
 <form method="post" action="/admin/orders/${h(order.id)}/parcel-add">
 <input type="hidden" name="csrf" value="${h(user.csrf)}"><input type="hidden" name="version" value="${order.version}">
 <label>Test carrier name<input name="demo_carrier" required maxlength="80"></label>
 <label>Test parcel reference<input name="demo_parcel_reference" required maxlength="64"></label>
 <button>Save test parcel details</button></form>
 <p><a href="/admin/orders?missing_parcel=1">Back to dispatched orders without test parcel details</a></p></details>`;
}

function parcelCorrectionPanel(db,user,order){
 if(user.role!=='owner'||!dispatched(order.state))return '';
 const parcel=editableParcel(db,order.id);
 if(!parcel)return order.state==='dispatched'?addParcelPanel(user,order):'';
 const rows=db.prepare(`SELECT revision,old_carrier,old_reference,new_carrier,new_reference,reason,actor,at
  FROM demo_parcel_corrections WHERE order_id=? ORDER BY revision DESC LIMIT 20`).all(order.id);
 return `<details><summary>Correct demo parcel details</summary>
 <p>These are test details. Saving shows the correction to the signed-in shopper without changing the order status or sending a message.</p>
 <form method="post" action="/admin/orders/${h(order.id)}/parcel-correction">
 <input type="hidden" name="csrf" value="${h(user.csrf)}"><input type="hidden" name="version" value="${order.version}">
 <input type="hidden" name="parcel_revision" value="${parcel.revision}">
 <label>Test carrier name<input name="demo_carrier" required maxlength="80" value="${h(parcel.carrier)}"></label>
 <label>Test parcel reference<input name="demo_parcel_reference" required maxlength="64" value="${h(parcel.reference)}"></label>
 <label>Internal reason<input name="reason" required maxlength="240"></label>
 <button>Save parcel correction</button></form>
 ${rows.length?`<h3>Recent corrections</h3><ol>${rows.map(r=>`<li>${h(r.at)} UTC · ${h(r.actor)} · ${h(r.reason)}<br>
 ${h(r.old_carrier)} / ${h(r.old_reference)} → ${h(r.new_carrier)} / ${h(r.new_reference)}</li>`).join('')}</ol>`:''}</details>`;
}

export function orderDetails(db,user,id,slip=false,queue=''){
 const order=adminOrder(db,id);
 const coupon=savedCouponUse(db,id);
 const items=db.prepare('SELECT product_id,name,ordered,remaining,unit_minor FROM demo_order_line_units WHERE order_id=? ORDER BY product_id').all(id);
 const cards=items.filter(i=>!slip||i.remaining>0).map(i=>`<li><strong>${h(i.name)}</strong> · SKU ${h(i.product_id)} · Quantity ${slip?i.remaining:i.ordered}${slip?'':' · '+money(i.unit_minor)+' each'}</li>`).join('');
 if(slip&&order.state==='cancelled')throw fail(409,'This order was cancelled. Do not pack it.');
 if(slip)return `<a href="/admin/orders/${h(id)}${h(queue)}">Back to order</a><p>DEMO ONLY · NOT A SHIPPING LABEL</p>
 <p>Order ${short(id)} · ${labels[order.state]}</p><h2>Packing checklist</h2><ul>${cards}</ul><p>Use your browser’s print command if needed. No addresses or payment information are included.</p>`;
 const events=db.prepare(`SELECT state,actor,note,at,version FROM order_progress_events WHERE order_id=?
   UNION ALL SELECT 'cancelled',actor,reason,at,version FROM demo_order_cancellations WHERE order_id=? ORDER BY version DESC`).all(id,id);
 const next=nextFor(order.state);
 const manual=user.role==='owner'&&order.state==='placed'?`<details><summary>Cancel demo order</summary>
 <p>This stops packing and returns only the tracked units deducted by this order. It does not send a message, refund money, or reset coupon usage.</p>
 <form method="post" action="/admin/orders/${h(id)}/cancel">
 <input type="hidden" name="csrf" value="${h(user.csrf)}">
 <input type="hidden" name="version" value="${order.version}">
 <label>Internal cancellation reason<input name="reason" required maxlength="240"></label>
 <button>Confirm demo cancellation</button></form></details>`:'';
 return `<a href="/admin/orders${h(queue)}">${queue?'Back to dispatch queue':'Back to orders'}</a><p>Status: <strong>${labels[order.state]}</strong> · No payment taken</p>
 ${itemPanel(db,id,user.csrf,null,user.role)}${cancellationEstimatePanel(db,id,order.state)}${requestPanel(db,user,order,manual)}
 ${orderPaymentChoice(db,id)==='cod-demo'?'<p>Cash-on-delivery simulation recorded. Do not collect cash.</p>':''}
 <p>Placed ${h(order.created_at)} UTC</p><p>Synthetic PIN: ${h(order.synthetic_pin??'not supplied')}${dispatched(order.state)?' · Test dispatch reference '+trackingRef(id):''}</p>
 ${demoParcelDetails(db,id)}${parcelCorrectionPanel(db,user,order)}
 <h2>Original order items</h2><ul>${cards}</ul>
 <p>Items ${money(order.subtotal_minor)}${order.shipping_minor===null?' · No delivery quote saved':' · Delivery '+money(order.shipping_minor)+' · Total '+money(order.subtotal_minor+order.shipping_minor-(coupon?.discountMinor??0))}</p>
 ${coupon?`<p>Coupon ${h(coupon.code)} · Discount ${money(coupon.discountMinor)}</p>`:''}
 <p>${order.state==='cancelled'?'':`<a href="/admin/orders/${h(id)}/packing-slip${h(queue)}">Open demo packing slip</a> · `}<a href="/admin/orders/${h(id)}/summary">Printable order summary</a> · <a href="/admin/support?order=${h(id)}">Cases for this order</a></p>
 <h2>Packing and delivery updates</h2>
 ${next?`<form method="post">
 <input type="hidden" name="csrf" value="${h(user.csrf)}"><input type="hidden" name="state" value="${next}">
 <input type="hidden" name="version" value="${order.version}">
 <label>Internal packing note (optional)<input name="note" maxlength="240"></label>
 ${next==='dispatched'?`<fieldset><legend>Demo parcel details (optional)</legend>
 <p>Enter both or leave both blank. Use test details only; this does not book a shipment or notify the shopper.</p>
 <label>Test carrier name<input name="demo_carrier" maxlength="80"></label>
 <label>Test parcel reference<input name="demo_parcel_reference" maxlength="64" pattern="[A-Za-z0-9][A-Za-z0-9_\\-]{0,63}"></label>
 </fieldset>`:''}
 <button>Mark ${labels[next].toLowerCase()}</button>
 </form>`:order.state==='cancelled'?'<p>Do not pack or dispatch this order. Any tracked units have been returned to demo stock. No refund or message was sent.</p>':'<p>This demo workflow is complete.</p>'}

 <h2>Staff activity</h2>${events.length?`<ol>${events.map(e=>`<li>${labels[e.state]} · ${h(e.actor)} · ${h(e.at)} UTC${e.note?' · '+h(e.note):''}</li>`).join('')}</ol>`:'<p>No updates yet.</p>'}`;
}
