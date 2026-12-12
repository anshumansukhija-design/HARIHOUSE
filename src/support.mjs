import {savedRepliesPath,supportReplyPicker,maxSupportReply} from './saved-support-replies.mjs';
import {randomUUID} from 'node:crypto';
import {fail,transaction} from './catalogue.mjs';
import {guestOrderId} from './orders.mjs';
import {guestReturn} from './returns.mjs';
import {escapeHtml as h} from '../public/html.mjs';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const kinds={'damaged':'Arrived damaged','wrong-item':'Wrong item','missing':'Item missing','delivery':'Delivery question','care':'Plant or product care'};
const statusLabel={open:'Open',in_review:'In review',resolved:'Resolved'};

export function migrateSupport(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS support_cases(
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  sku TEXT NOT NULL,
  request_key TEXT NOT NULL,
  reason TEXT NOT NULL CHECK(reason IN ('damaged','wrong-item','missing','delivery','care')),
  quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 99),
  message TEXT NOT NULL CHECK(length(message) BETWEEN 1 AND 500),
  state TEXT NOT NULL CHECK(state IN ('open','in_review','resolved')),
  version INTEGER NOT NULL CHECK(version>=1),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(order_id,sku) REFERENCES order_items(order_id,product_id),
  UNIQUE(order_id,request_key)
 ) STRICT;
 CREATE UNIQUE INDEX IF NOT EXISTS one_active_support_reason
  ON support_cases(order_id,sku,reason) WHERE state<>'resolved';
 CREATE TABLE IF NOT EXISTS support_events(
  case_id TEXT NOT NULL REFERENCES support_cases(id),
  version INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('in_review','resolved')),
  actor TEXT NOT NULL REFERENCES operators(name),
  reply TEXT NOT NULL CHECK(length(reply)<=500),
  internal_note TEXT NOT NULL CHECK(length(internal_note)<=240),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(case_id,version)
 ) STRICT;`);
}

function validText(raw,label,max,required=false){
 if(typeof raw!=='string')throw fail(422,'Check '+label+'.');
 const v=raw.trim();
 if((required&&!v)||v.length>max||/[\x00-\x08\x0b-\x1f\x7f]/.test(v))throw fail(422,'Check '+label+' and its character limit.');
 return v;
}
function shopperCase(row,db){
 return {id:row.id,sku:row.sku,reason:kinds[row.reason],quantity:row.quantity,message:row.message,state:row.state,
  status:statusLabel[row.state],createdAt:row.created_at,
  returnReview:guestReturn(db,row.id),replies:db.prepare("SELECT reply,created_at AS createdAt FROM support_events WHERE case_id=? AND reply<>'' ORDER BY version").all(row.id)};
}
function orderSupport(db,id){
 const state=db.prepare("SELECT state FROM demo_order_states WHERE order_id=?").get(id)?.state??'placed';
 return {demo:true,items:db.prepare('SELECT product_id AS sku,name,ordered AS quantity,remaining FROM demo_order_line_units WHERE order_id=? ORDER BY product_id').all(id),
  reasons:Object.entries(kinds).filter(([key])=>!['damaged','wrong-item','missing'].includes(key)||['dispatched','delivered'].includes(state))
    .map(([key,label])=>({key,label})),
  cases:db.prepare('SELECT * FROM support_cases WHERE order_id=? ORDER BY created_at DESC,id DESC LIMIT 24').all(id).map(r=>shopperCase(r,db))};
}

function ownedSupportOrder(db,profile,id){
 if(!db.prepare('SELECT 1 FROM demo_account_orders WHERE profile_id=? AND order_id=?').get(profile,id))
  throw fail(404,'Demo order not found.');
 return id;
}
export function guestSupport(db,token,now){return orderSupport(db,guestOrderId(db,token,now));}
export function accountSupport(db,profile,id){return orderSupport(db,ownedSupportOrder(db,profile,id));}
export function openSupportCase(db,input,now){
 return transaction(db,()=>recordSupportCase(db,guestOrderId(db,input?.token,now),input));
}
export function openAccountSupportCase(db,profile,id,input){
 return transaction(db,()=>recordSupportCase(db,ownedSupportOrder(db,profile,id),input));
}

function recordSupportCase(db,orderId,input){
 const {sku,reason,quantity,requestKey}=input;
 if(typeof sku!=='string'||!/^[a-z][a-z0-9-]{0,39}$/.test(sku)||typeof reason!=='string'||!Object.hasOwn(kinds,reason)||
  !Number.isInteger(quantity)||quantity<1||quantity>99||typeof requestKey!=='string'||!uuid.test(requestKey))
  throw fail(422,'Choose an item, issue reason and valid quantity.');
 const message=validText(input.message,'the issue description',500,true);
 const previous=db.prepare('SELECT * FROM support_cases WHERE order_id=? AND request_key=?').get(orderId,requestKey);
 if(previous){
  if(previous.sku!==sku||previous.reason!==reason||previous.quantity!==quantity||previous.message!==message)
   throw fail(409,'That request belongs to a different issue.');
  return {status:200,data:shopperCase(previous,db)};
 }
 const line=db.prepare('SELECT ordered AS quantity,remaining FROM demo_order_line_units WHERE order_id=? AND product_id=?').get(orderId,sku);
 if(!line||quantity>line.quantity)throw fail(422,'Select an item and quantity from this order.');
 const state=db.prepare("SELECT state FROM demo_order_states WHERE order_id=?").get(orderId)?.state??'placed';
 if(['damaged','wrong-item','missing'].includes(reason)&&quantity>line.remaining)throw fail(422,'Choose a quantity within the units remaining for delivery.');
 if(['damaged','wrong-item','missing'].includes(reason)&&!['dispatched','delivered'].includes(state))
  throw fail(422,'Use a delivery question until this demo order has been dispatched.');
 const existing=db.prepare("SELECT 1 FROM support_cases WHERE order_id=? AND sku=? AND reason=? AND state<>'resolved'").get(orderId,sku,reason);
 if(existing)throw fail(409,'There is already an open case for this item and reason.');
 if(db.prepare('SELECT count(*) AS n FROM support_cases WHERE order_id=?').get(orderId).n>=24)
  throw fail(429,'This demo order has reached its case limit.');
 const id=randomUUID();
 db.prepare("INSERT INTO support_cases(id,order_id,sku,request_key,reason,quantity,message,state,version) VALUES(?,?,?,?,?,?,?,'open',1)")
  .run(id,orderId,sku,requestKey,reason,quantity,message);
 return {status:201,data:shopperCase(db.prepare('SELECT * FROM support_cases WHERE id=?').get(id),db)};
}

function byCase(db,id){
 const row=db.prepare(`SELECT c.*,i.name FROM support_cases c
  JOIN order_items i ON i.order_id=c.order_id AND i.product_id=c.sku WHERE c.id=?`).get(id);
 if(!row)throw fail(404,'Demo support case not found.');
 return row;
}
export function updateSupport(db,user,id,form){
 if(!['owner','staff'].includes(user.role))throw fail(403,'Staff access required.');
 return transaction(db,()=>{
  const row=byCase(db,id), action=form.get('action');
  if(form.get('version')!==String(row.version))throw fail(409,'The case changed. Reopen it and review the latest state.');
  const state=action==='review'&&row.state==='open'?'in_review':
   action==='reply'&&row.state==='in_review'?'in_review':
   action==='resolve'&&row.state==='in_review'?'resolved':null;
  if(!state)throw fail(422,'Choose the next action for this case.');
  if(action==='resolve'&&db.prepare("SELECT 1 FROM demo_return_reviews WHERE case_id=? AND state='pending'").get(id))
    throw fail(409,'The owner must decide the pending return before this case can be resolved.');
  const reply=validText(form.get('reply')??'','the shopper-visible reply',maxSupportReply,action!=='review');
  const note=validText(form.get('note')??'','the internal note',240);
  const version=row.version+1;
  db.prepare('UPDATE support_cases SET state=?,version=? WHERE id=?').run(state,version,id);
  db.prepare('INSERT INTO support_events(case_id,version,state,actor,reply,internal_note) VALUES(?,?,?,?,?,?)')
   .run(id,version,state,user.name,reply,note);
 });
}

export function supportQueue(db,req){
 const params=new URL(req.url,'http://localhost').searchParams;
 const state=params.get('state')??'';
 const order=params.get('order')??'';
 const page=Number(params.get('page')??1);
 if((state&&!Object.hasOwn(statusLabel,state))||(order&&!uuid.test(order))||!Number.isInteger(page)||page<1||page>10000)
  throw fail(422,'Check the support filters.');
 const rows=db.prepare(`SELECT c.id,c.order_id,c.reason,c.state,i.name FROM support_cases c
  JOIN order_items i ON i.order_id=c.order_id AND i.product_id=c.sku
  WHERE (?='' OR c.state=?) AND (?='' OR c.order_id=?)
  ORDER BY CASE c.state WHEN 'open' THEN 0 WHEN 'in_review' THEN 1 ELSE 2 END,c.created_at,c.id
  LIMIT 21 OFFSET ?`).all(state,state,order,order,(page-1)*20);
 const pageURL=n=>'/admin/support?'+new URLSearchParams({state,order,page:String(n)});
 return `<p>Demo support only. Resolving a case does not cancel an order, refund payment, or change stock. <a href="${savedRepliesPath}">Saved support replies</a></p>
 <form method="get"><label>Case status<select name="state"><option value="">All</option>
 ${Object.entries(statusLabel).map(([s,l])=>`<option value="${s}" ${s===state?'selected':''}>${l}</option>`).join('')}</select></label>
 ${order?`<input type="hidden" name="order" value="${h(order)}">`:''}<button>Filter support cases</button></form>
 ${order?`<p>Filtered to order ${h(order.slice(0,8).toUpperCase())}. <a href="/admin/support">See all cases</a></p>`:''}
 ${rows.length?`<ul>${rows.slice(0,20).map(c=>`<li><a href="/admin/support/${h(c.id)}">${h(c.name)} · ${kinds[c.reason]} · ${statusLabel[c.state]}</a></li>`).join('')}</ul>`:'<p>No cases match.</p>'}
 <nav aria-label="Case pages">${page>1?`<a href="${h(pageURL(page-1))}">Previous page</a> · `:''}Page ${page}${rows.length>20?` · <a href="${h(pageURL(page+1))}">Next page</a>`:''}</nav>`;
}

export function supportDetail(db,user,id){
 const row=byCase(db,id);
 const events=db.prepare('SELECT * FROM support_events WHERE case_id=? ORDER BY version').all(id);
 const actions=row.state==='open'?[['review','Start review']]:row.state==='in_review'?[['reply','Post reply'],['resolve','Resolve case']]:[];
 return `<p><a href="/admin/support">Back to support</a> · <a href="/admin/orders/${h(row.order_id)}">Open order</a></p>
 <h2>${h(row.name)} · ${kinds[row.reason]}</h2>
 <p>${statusLabel[row.state]} · Quantity ${row.quantity} · Demo only</p>
 <p><a href="/admin/returns/${h(row.id)}">Open demo return review</a></p>
 <h2>Shopper report</h2><p class="support-message">${h(row.message)}</p>
 <h2>Staff activity</h2>${events.length?`<ol>${events.map(e=>`<li>
 <strong>${statusLabel[e.state]}</strong> · ${h(e.actor)} · ${h(e.created_at)} UTC
 ${e.reply?`<p class="support-message">Shopper-visible reply: ${h(e.reply)}</p>`:''}
 ${e.internal_note?`<p class="support-message">Internal note: ${h(e.internal_note)}</p>`:''}</li>`).join('')}</ol>`:'<p>No updates yet.</p>'}
 ${actions.length?`<form method="post"><input type="hidden" name="csrf" value="${h(user.csrf)}"><input type="hidden" name="version" value="${row.version}">
 ${supportReplyPicker(db)}
 <label>Shopper-visible reply <textarea name="reply" maxlength="${maxSupportReply}" rows="4" ${row.state==='in_review'?'required':''}></textarea></label>
 <label>Internal note (not shown to shopper) <textarea name="note" maxlength="240" rows="3"></textarea></label>
 ${actions.map(([a,l])=>`<button name="action" value="${a}">${l}</button>`).join('')}</form>`:''}`;
}
