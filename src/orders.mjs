import {orderPaymentChoice,orderPaymentFilter,orderPaymentLabel,orderPaymentModeSql,readOrderPaymentFilter} from './demo-payment.mjs';
import {savedCouponUse} from './coupons.mjs';
import {createHash,createHmac,randomBytes} from 'node:crypto';
import {fail,transaction} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';

export const stages=['placed','packing','packed','dispatched','delivered'];
const nextFor=state=>stages[stages.indexOf(state)+1];
export const labels={placed:'Placed',packing:'Packing',packed:'Packed',dispatched:'Dispatched',delivered:'Delivered'};
const linkTtlMs=30*24*60*60*1000;
const tokenPattern=/^[a-f0-9]{64}$/;
const hash=value=>createHash('sha256').update(value).digest('hex');
const money=n=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(n/100);
const short=id=>id.slice(0,8).toUpperCase();
const trackingRef=id=>'DEMO-'+short(id);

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
 db.prepare('INSERT OR IGNORE INTO local_tracking_secret VALUES(1,?)').run(randomBytes(32).toString('hex'));
}

export function trackingPath(db,id,retryKey,now){
 const secret=db.prepare('SELECT secret FROM local_tracking_secret WHERE id=1').get().secret;
 const token=createHmac('sha256',Buffer.from(secret,'hex')).update('guest-tracking-v1:'+id+':'+retryKey).digest('hex');
 db.prepare('INSERT OR IGNORE INTO order_tracking_links VALUES(?,?,?)').run(id,hash(token),now+linkTtlMs);
 return '/track#'+token;
}

function adminOrder(db,id){
 const row=db.prepare(`SELECT o.id,o.created_at,o.subtotal_minor,
   coalesce(p.state,'placed') AS state,coalesce(p.version,1) AS version,
   d.shipping_minor,d.synthetic_pin
   FROM orders o LEFT JOIN order_progress p ON p.order_id=o.id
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

export function guestTracking(db,token,now){
 const order=adminOrder(db,guestOrderId(db,token,now));
 const events=db.prepare('SELECT state,at FROM order_progress_events WHERE order_id=? ORDER BY version').all(order.id);
 return {demo:true,reference:short(order.id),state:order.state,status:labels[order.state],
   events:[{state:'placed',label:'Placed',at:order.created_at},...events.map(e=>({state:e.state,label:labels[e.state],at:e.at}))],
   dispatchReference:stages.indexOf(order.state)>=3?trackingRef(order.id):null};
}

export function advanceOrder(db,user,id,form){
 if(!['owner','staff'].includes(user.role))throw fail(403,'Staff access required.');
 return transaction(db,()=>{
   const current=adminOrder(db,id);
   if(form.get('version')!==String(current.version))throw fail(409,'Order status has changed. Reopen this order before trying again.');
   const state=form.get('state');
   if(!state||state!==nextFor(current.state))throw fail(422,'That status is not the next packing or delivery step.');
   const note=(form.get('note')??'').trim();
   if(note.length>240||/[\x00-\x1f]/.test(note))throw fail(422,'Enter a short packing note with no control characters.');
   const version=current.version+1;
   db.prepare(`INSERT INTO order_progress VALUES(?,?,?) ON CONFLICT(order_id)
     DO UPDATE SET state=excluded.state,version=excluded.version`).run(id,state,version);
   db.prepare('INSERT INTO order_progress_events(order_id,version,state,actor,note) VALUES(?,?,?,?,?)')
     .run(id,version,state,user.name,note);
 });
}

function queryFor(req){
 const parsed=new URL(req.url,'http://localhost').searchParams;
 const state=parsed.get('state')||'';
 const term=(parsed.get('q')||'').trim().toLowerCase();
 const page=Number(parsed.get('page')??1);
 if(state&&!stages.includes(state))throw fail(422,'Choose a valid order status.');
 if(term&&!/^(?:[a-f0-9]{1,8}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(term))
   throw fail(422,'Search using the order reference or full order ID.');
 if(!Number.isInteger(page)||page<1||page>100000)throw fail(422,'Choose a valid order page.');
 return {state,term,page,payment:readOrderPaymentFilter(parsed)};
}
export function ordersPanel(db,req){
 const {state,term,page,payment}=queryFor(req);
 const clauses=`FROM orders o LEFT JOIN order_progress p ON p.order_id=o.id
   LEFT JOIN demo_order_cod pay ON pay.order_id=o.id
   WHERE (?='' OR substr(o.id,1,length(?))=?) AND (?='' OR (${orderPaymentModeSql})=?)`;
 const params=[term,term,term,payment,payment];
 const rows=db.prepare(`SELECT o.id,o.created_at,o.subtotal_minor,coalesce(p.state,'placed') AS state,
   (${orderPaymentModeSql}) AS payment ${clauses} AND (?='' OR coalesce(p.state,'placed')=?)
   ORDER BY o.created_at DESC,o.id DESC LIMIT 21 OFFSET ?`).all(...params,state,state,(page-1)*20);
 const stats=db.prepare(`SELECT coalesce(p.state,'placed') AS state,count(*) AS count
   ${clauses} GROUP BY coalesce(p.state,'placed')`).all(...params);
 const url=(n,current=state)=>'/admin/orders?'+new URLSearchParams({state:current,q:term,payment,page:String(n)});
 return `<p>Local demo orders only. No payment is taken and nothing ships.</p>
 <p><a href="/admin/orders/pick-list">Build a batch packing list</a></p>
 <ul>${stages.map(s=>`<li><a href="${h(url(1,s))}">${labels[s]} · ${stats.find(r=>r.state===s)?.count??0}</a></li>`).join('')}</ul>
 <form method="get" action="/admin/orders">
  <label>Packing or delivery status<select name="state"><option value="">All statuses</option>${stages.map(s=>`<option value="${s}" ${s===state?'selected':''}>${labels[s]}</option>`).join('')}</select></label>
  ${orderPaymentFilter(payment)}
  <label>Order reference<input name="q" value="${h(term)}" maxlength="36"></label><button>Filter orders</button>
 </form>
 ${rows.length?`<ul>${rows.slice(0,20).map(r=>`<li><a href="/admin/orders/${h(r.id)}">Demo ${short(r.id)}</a> · ${h(r.created_at)} UTC · ${labels[r.state]} · ${orderPaymentLabel(r.payment)} · Items ${money(r.subtotal_minor)}</li>`).join('')}</ul>`:'<p>No orders match.</p>'}
 <nav aria-label="Order pages">${page>1?`<a href="${h(url(page-1))}">Previous page</a> · `:''}Page ${page}${rows.length>20?` · <a href="${h(url(page+1))}">Next page</a>`:''}</nav>`;
}

export function orderDetails(db,user,id,slip=false){
 const order=adminOrder(db,id);
 const coupon=savedCouponUse(db,id);
 const items=db.prepare('SELECT product_id,name,quantity,unit_minor FROM order_items WHERE order_id=? ORDER BY product_id').all(id);
 const cards=items.map(i=>`<li><strong>${h(i.name)}</strong> · SKU ${h(i.product_id)} · Quantity ${i.quantity}${slip?'':' · '+money(i.unit_minor)+' each'}</li>`).join('');
 if(slip)return `<a href="/admin/orders/${h(id)}">Back to order</a><p>DEMO ONLY · NOT A SHIPPING LABEL</p>
 <p>Order ${short(id)} · ${labels[order.state]}</p><h2>Packing checklist</h2><ul>${cards}</ul><p>Use your browser’s print command if needed. No addresses or payment information are included.</p>`;
 const events=db.prepare('SELECT state,actor,note,at FROM order_progress_events WHERE order_id=? ORDER BY version DESC').all(id);
 const next=nextFor(order.state);
 return `<a href="/admin/orders">Back to orders</a><p>Status: <strong>${labels[order.state]}</strong> · No payment taken</p>
 ${orderPaymentChoice(db,id)==='cod-demo'?'<p>Cash-on-delivery simulation recorded. Do not collect cash.</p>':''}
 <p>Placed ${h(order.created_at)} UTC</p><p>Synthetic PIN: ${h(order.synthetic_pin??'not supplied')}${stages.indexOf(order.state)>=3?' · Test dispatch reference '+trackingRef(id):''}</p>
 <h2>Original order items</h2><ul>${cards}</ul>
 <p>Items ${money(order.subtotal_minor)}${order.shipping_minor===null?' · No delivery quote saved':' · Delivery '+money(order.shipping_minor)+' · Total '+money(order.subtotal_minor+order.shipping_minor-(coupon?.discountMinor??0))}</p>
 ${coupon?`<p>Coupon ${h(coupon.code)} · Discount ${money(coupon.discountMinor)}</p>`:''}
 <p><a href="/admin/orders/${h(id)}/packing-slip">Open demo packing slip</a> · <a href="/admin/orders/${h(id)}/summary">Printable order summary</a> · <a href="/admin/support?order=${h(id)}">Cases for this order</a></p>
 <h2>Packing and delivery updates</h2>
 ${next?`<form method="post">
 <input type="hidden" name="csrf" value="${h(user.csrf)}"><input type="hidden" name="state" value="${next}">
 <input type="hidden" name="version" value="${order.version}">
 <label>Internal packing note (optional)<input name="note" maxlength="240"></label>
 <button>Mark ${labels[next].toLowerCase()}</button>
 </form>`:'<p>This demo workflow is complete.</p>'}
 <h2>Staff activity</h2>${events.length?`<ol>${events.map(e=>`<li>${labels[e.state]} · ${h(e.actor)} · ${h(e.at)} UTC${e.note?' · '+h(e.note):''}</li>`).join('')}</ol>`:'<p>No updates yet.</p>'}`;
}
