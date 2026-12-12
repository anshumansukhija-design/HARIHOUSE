import {fail,transaction} from './catalogue.mjs';
import {physicalStock} from './reservations.mjs';
import {cancellationWindowOpen,cancellationConditionsText} from './cancellation-conditions.mjs';
import {escapeHtml as h} from '../public/html.mjs';

export function migrateItemCancellation(db){
 transaction(db,()=>{
  if(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='demo_item_requests'").get())return;
  db.exec(`CREATE TABLE ordered_default_conditions(
    order_id TEXT PRIMARY KEY REFERENCES orders(id), revision INTEGER NOT NULL REFERENCES cancellation_condition_versions(revision)
   ) STRICT;
   CREATE TABLE demo_item_requests(
    order_id TEXT PRIMARY KEY, sku TEXT NOT NULL, units INTEGER NOT NULL CHECK(units BETWEEN 1 AND 99),
    status TEXT NOT NULL CHECK(status IN ('pending','approved','declined','closed')),
    actor TEXT REFERENCES operators(name), credited INTEGER NOT NULL DEFAULT 0 CHECK(credited BETWEEN 0 AND units),
    requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, decided_at TEXT,
    FOREIGN KEY(order_id,sku) REFERENCES order_items(order_id,product_id)
   ) STRICT;
   DROP VIEW IF EXISTS demo_order_line_units;
   CREATE VIEW demo_order_line_units AS
    SELECT i.order_id,i.product_id,i.name,i.unit_minor,i.quantity AS ordered,
     CASE WHEN c.order_id IS NULL THEN i.quantity-coalesce(r.units,0) ELSE 0 END AS remaining,
     CASE WHEN c.order_id IS NULL THEN coalesce(s.units,0)-coalesce(r.credited,0) ELSE 0 END AS restorable
    FROM order_items i LEFT JOIN demo_order_cancellations c ON c.order_id=i.order_id
    LEFT JOIN demo_stock_consumptions s ON s.order_id=i.order_id AND s.sku=i.product_id
    LEFT JOIN demo_item_requests r ON r.order_id=i.order_id AND r.sku=i.product_id AND r.status='approved';`);
 });
}
function lines(db,id){
 return db.prepare(`SELECT l.*,o.created_at,v.title,coalesce(v.revision,d.revision) AS revision,
 coalesce(v.window_minutes,d.window_minutes) AS window_minutes,coalesce(v.notes,d.notes) AS notes
 FROM demo_order_line_units l JOIN orders o ON o.id=l.order_id
 LEFT JOIN ordered_cancellation_rules r ON r.order_id=l.order_id AND r.sku=l.product_id
 LEFT JOIN product_cancellation_versions v ON v.rule_id=r.rule_id AND v.revision=r.revision
 LEFT JOIN ordered_default_conditions s ON s.order_id=l.order_id
 LEFT JOIN cancellation_condition_versions d ON d.revision=s.revision
 WHERE l.order_id=? ORDER BY l.product_id`).all(id);
}
const review=(db,id)=>db.prepare('SELECT * FROM demo_item_requests WHERE order_id=?').get(id);
const wholeRequest=(db,id)=>db.prepare("SELECT 1 FROM buyer_cancel_requests WHERE order_id=?").get(id);
export const itemPending=(db,id)=>review(db,id)?.status==='pending';
export function closeItemRequest(db,id,actor){
 db.prepare("UPDATE demo_item_requests SET status='closed',actor=?,decided_at=CURRENT_TIMESTAMP WHERE order_id=? AND status='pending'").run(actor,id);
}
function state(db,id){return db.prepare('SELECT state,version FROM demo_order_states WHERE order_id=?').get(id);}
function maxUnits(items,line){return Math.min(line.remaining,items.reduce((n,l)=>n+l.remaining,0)-1);}
export function requestItem(db,profile,id,form,now){
 return transaction(db,()=>{
  if(!db.prepare('SELECT 1 FROM demo_account_orders WHERE order_id=? AND profile_id=?').get(id,profile))throw fail(404,'Demo order not found.');
  const sku=form.get('sku'),raw=form.get('units');
  if(!/^[1-9][0-9]?$/.test(raw))throw fail(422,'Choose a positive whole quantity.');
  const units=Number(raw),old=review(db,id);
  if(old){
   if(old.sku===sku&&old.units===units)return;
   throw fail(409,'This order already has an item request.');
  }
  const current=state(db,id),items=lines(db,id),line=items.find(l=>l.product_id===sku);
  if(current.state!=='placed'||String(current.version)!==form.get('version')||wholeRequest(db,id))throw fail(409,'Reopen the order to check its cancellation status.');
  if(!line?.revision||!cancellationWindowOpen(line,line,now))throw fail(409,'The selected item has no available cancellation window.');
  if(units>maxUnits(items,line))throw fail(422,'Keep at least one unit on the order, or request whole-order cancellation.');
  db.prepare("INSERT INTO demo_item_requests(order_id,sku,units,status) VALUES(?,?,?,'pending')").run(id,sku,units);
 });
}
export function decideItem(db,user,id,form){
 if(user.role!=='owner')throw fail(403,'Owner access required.');
 return transaction(db,()=>{
  const current=state(db,id),r=review(db,id);
  if(current?.state!=='placed'||String(current.version)!==form.get('version')||r?.status!=='pending'||wholeRequest(db,id))throw fail(409,'The item request is no longer actionable.');
  const decision=form.get('decision');
  if(!['approved','declined'].includes(decision))throw fail(422,'Choose a decision.');
  let credited=0;
  if(decision==='approved'){
   const items=lines(db,id),line=items.find(l=>l.product_id===r.sku);
   if(!line?.revision||r.units>maxUnits(items,line))throw fail(409,'The requested quantity is no longer available.');
   credited=Math.min(line.restorable,r.units);
   if(credited){
    const stock=physicalStock(db,r.sku);
    if(!stock||stock.balance+credited>1000000000)throw fail(409,'The stock credit exceeds the supported range.');
    db.prepare("INSERT INTO stock_movements(sku,revision,kind,delta,balance,reason,actor) VALUES(?,?,'adjustment',?,?,?,?)")
     .run(r.sku,stock.revision+1,credited,stock.balance+credited,'Demo item cancellation '+id,user.name);
   }
   db.prepare("INSERT INTO order_progress VALUES(?,'placed',?) ON CONFLICT(order_id) DO UPDATE SET version=excluded.version").run(id,current.version+1);
  }
  db.prepare('UPDATE demo_item_requests SET status=?,credited=?,actor=?,decided_at=CURRENT_TIMESTAMP WHERE order_id=?').run(decision,credited,user.name,id);
 });
}
export function itemPanel(db,id,csrf,now,role){
 const current=state(db,id),items=lines(db,id),r=review(db,id);
 const hidden='<input type="hidden" name="csrf" value="'+h(csrf)+'"><input type="hidden" name="version" value="'+current.version+'">';
 const labels={pending:'Pending owner review',approved:'Approved',declined:'Declined',closed:'Closed because packing started or the whole order was cancelled'};
 const wording=l=>'<p>'+h(l.title??'Store default')+' · Ordered version '+l.revision+'</p>'+cancellationConditionsText(l,true);
 if(r){
  const l=items.find(l=>l.product_id===r.sku);
  return `<section><h2>Item cancellation</h2><p>${h(l.name)} · SKU ${h(r.sku)} · ${r.units} requested · <strong>${labels[r.status]}</strong></p>
   ${wording(l)}${r.status==='approved'?'<p>Packing uses the remaining quantity. The original receipt, discount and delivery charge are preserved. No refund is issued.</p>':''}
   ${r.status==='pending'&&role==='owner'?`<form method="post" action="/admin/orders/${id}/item-decision">${hidden}<button name="decision" value="approved">Approve item cancellation</button> <button name="decision" value="declined">Decline item request</button></form>`:''}</section>`;
 }
 if(role||current.state!=='placed'||wholeRequest(db,id))return '';
 const eligible=items.filter(l=>l.revision&&maxUnits(items,l)>0&&cancellationWindowOpen(l,l,now));
 if(!eligible.length)return '';
 return `<section><h2>Cancel part of this order</h2><p>Choose one item to review its original conditions. One item request per order. Packing can close a pending request.</p>
 ${eligible.map(l=>`<details><summary>${h(l.name)} · SKU ${h(l.product_id)}</summary>${wording(l)}
 <form method="post" action="/account/orders/${id}/item-cancellation">${hidden}<input type="hidden" name="sku" value="${h(l.product_id)}">
 <label>Quantity to cancel<input required type="number" name="units" min="1" max="${maxUnits(items,l)}" value="1"></label>
 <button>Request item cancellation</button></form></details>`).join('')}</section>`;
}
