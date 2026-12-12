import {savedItemPricing,unitDiscount} from './cancellation-estimate.mjs';
import {fail,transaction} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';
const labels={pending:'Awaiting owner review',approved:'Demo return approved',rejected:'Demo return declined'};
const refundable=new Set(['damaged','wrong-item']);
const money=n=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(n/100);

export function migrateReturns(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS demo_return_reviews (
  case_id TEXT PRIMARY KEY REFERENCES support_cases(id),
  order_id TEXT NOT NULL,
  sku TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 99),
  unit_minor INTEGER NOT NULL CHECK(unit_minor>=0),
  amount_minor INTEGER NOT NULL CHECK(amount_minor=quantity*unit_minor),
  state TEXT NOT NULL CHECK(state IN ('pending','approved','rejected')),
  proposed_by TEXT NOT NULL REFERENCES operators(name),
  proposed_note TEXT NOT NULL CHECK(length(proposed_note) BETWEEN 1 AND 240),
  proposed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_by TEXT REFERENCES operators(name),
  decision_note TEXT,
  decided_at TEXT,
  FOREIGN KEY(order_id,sku) REFERENCES order_items(order_id,product_id),
  CHECK((state='pending' AND reviewed_by IS NULL AND decision_note IS NULL AND decided_at IS NULL) OR
        (state IN ('approved','rejected') AND reviewed_by IS NOT NULL AND decision_note IS NOT NULL AND decided_at IS NOT NULL))
 ) STRICT;
 CREATE INDEX IF NOT EXISTS demo_returns_order_sku ON demo_return_reviews(order_id,sku,state);
 `);
 transaction(db,()=>{
  const columns=db.prepare('PRAGMA table_info(demo_return_reviews)').all();
  if(!columns.some(c=>c.name==='coupon_deduction_minor'))
   db.exec('ALTER TABLE demo_return_reviews ADD COLUMN coupon_deduction_minor INTEGER NOT NULL DEFAULT 0 CHECK(coupon_deduction_minor BETWEEN 0 AND amount_minor)');
  if(!columns.some(c=>c.name==='unit_positions'))
   db.exec('ALTER TABLE demo_return_reviews ADD COLUMN unit_positions TEXT');
 });

}
function findCase(db,id){
 const row=db.prepare(`SELECT c.id,c.order_id,c.sku,c.quantity,c.reason,c.state,c.version,i.name,
   i.ordered,i.remaining,i.unit_minor,coalesce(p.state,'placed') AS delivery_state
  FROM support_cases c JOIN demo_order_line_units i ON i.order_id=c.order_id AND i.product_id=c.sku
  LEFT JOIN demo_order_states p ON p.order_id=c.order_id WHERE c.id=?`).get(id);
 if(!row)throw fail(404,'Demo support case not found.');
 return row;
}
function existing(db,id){
 return db.prepare('SELECT * FROM demo_return_reviews WHERE case_id=?').get(id);
}
const inconsistent='Estimate unavailable. Saved item prices or coupon allocations do not reconcile.';
const legacy='Estimate unavailable. An earlier return on this item has no saved unit allocation for its discount.';
function allocation(db,c){
 const line=savedItemPricing(db,c.order_id)?.lines.find(l=>l.product_id===c.sku);
 if(!line)return {problem:inconsistent};
 // Approved item cancellation used the earliest original unit positions.
 const start=c.ordered-c.remaining,taken=new Set();
 let legacyUnits=0;
 const rows=db.prepare(`SELECT quantity,coupon_deduction_minor,unit_positions FROM demo_return_reviews
  WHERE order_id=? AND sku=? AND state IN ('pending','approved')`).all(c.order_id,c.sku);
 for(const row of rows){
  if(row.unit_positions===null){
   if(line.discount||row.coupon_deduction_minor)return {problem:legacy};
   legacyUnits+=row.quantity;
   continue;
  }
  let slots;
  try{slots=JSON.parse(row.unit_positions);}catch{return {problem:inconsistent};}
  if(!Array.isArray(slots)||slots.length!==row.quantity)return {problem:inconsistent};
  let discount=0n;
  for(const i of slots){
   if(!Number.isInteger(i)||i<start||i>=c.ordered||taken.has(i))return {problem:inconsistent};
   taken.add(i);discount+=unitDiscount(line,i);
  }
  if(discount!==BigInt(row.coupon_deduction_minor))return {problem:inconsistent};
 }
 const available=[];
 for(let i=start;i<c.ordered;i++)if(!taken.has(i))available.push(i);
 if(available.length<legacyUnits)return {problem:inconsistent};
 // Legacy positions are interchangeable only for an undiscounted line.
 return {line,available:available.slice(legacyUnits,legacyUnits+c.quantity)};
}
function validNote(raw,max){
 const note=(raw??'').trim();
 if(!note||note.length>max||/[\x00-\x1f\x7f]/.test(note))throw fail(422,'Enter a short explanation of up to '+max+' characters.');
 return note;
}
export function returnDecision(db,user,id,form){
 if(!['owner','staff'].includes(user.role))throw fail(403,'Staff access required.');
 return transaction(db,()=>{
  const c=findCase(db,id);
  if(form.get('version')!==String(c.version))throw fail(409,'The case changed. Reopen it before taking action.');
  const prev=existing(db,id),action=form.get('action');
  if(action==='propose'){
   if(prev)throw fail(409,'This case already has a demo return review.');
   if(c.state!=='in_review'||c.delivery_state!=='delivered'||!refundable.has(c.reason))
    throw fail(422,'Only an in-review damaged or wrong-item case on a delivered demo order can be proposed.');
   const slots=allocation(db,c);
   if(slots.problem)throw fail(409,slots.problem);
   const raw=form.get('quantity')??'',units=Number(raw);
   if(!/^\d{1,2}$/.test(raw)||units<1||units>slots.available.length)
    throw fail(422,'Choose a quantity within this case and the unallocated units on the order line.');
   const note=validNote(form.get('note'),240);
   const positions=slots.available.slice(0,units);
   const deduction=positions.reduce((sum,i)=>sum+unitDiscount(slots.line,i),0n);
   db.prepare(`INSERT INTO demo_return_reviews(
     case_id,order_id,sku,quantity,unit_minor,amount_minor,state,proposed_by,proposed_note,coupon_deduction_minor,unit_positions)
     VALUES(?,?,?,?,?,?,'pending',?,?,?,?)`).run(id,c.order_id,c.sku,units,c.unit_minor,units*c.unit_minor,user.name,note,deduction,JSON.stringify(positions));
  }else if(action==='approve'||action==='reject'){
   if(user.role!=='owner')throw fail(403,'Only the owner can make a return decision.');
   if(!prev||prev.state!=='pending'||c.state!=='in_review')throw fail(409,'There is no pending return decision for this case.');
   const note=validNote(form.get('note'),500);
   db.prepare(`UPDATE demo_return_reviews SET state=?,reviewed_by=?,decision_note=?,decided_at=CURRENT_TIMESTAMP WHERE case_id=?`)
    .run(action==='approve'?'approved':'rejected',user.name,note,id);
  }else throw fail(422,'Choose a valid demo return action.');
  db.prepare('UPDATE support_cases SET version=version+1 WHERE id=?').run(id);
 });
}
export function guestReturn(db,id){
 const row=db.prepare('SELECT state,quantity,amount_minor,decision_note,coupon_deduction_minor FROM demo_return_reviews WHERE case_id=?').get(id);
 if(!row)return null;
 return {status:labels[row.state],quantity:row.quantity,previewMinor:row.state==='rejected'?null:row.amount_minor-row.coupon_deduction_minor,
  decision:row.decision_note,executed:false};
}

export function returnsQueue(db,req){
 const q=new URL(req.url,'http://localhost').searchParams;
 const state=q.get('state')??'',page=Number(q.get('page')??1);
 if((state&&!Object.hasOwn(labels,state))||!Number.isInteger(page)||page<1||page>10000)throw fail(422,'Check the return queue filters.');
 const rows=db.prepare(`SELECT r.case_id,r.state,r.quantity,r.amount_minor,r.coupon_deduction_minor,i.name FROM demo_return_reviews r
 JOIN order_items i ON i.order_id=r.order_id AND i.product_id=r.sku
 WHERE (?='' OR r.state=?) ORDER BY CASE WHEN r.state='pending' THEN 0 ELSE 1 END,r.proposed_at,r.case_id LIMIT 21 OFFSET ?`)
 .all(state,state,(page-1)*20);
 const link=n=>'/admin/returns?'+new URLSearchParams({state,page:n});
 return `<p>Demo planning only. Decisions here never issue money, restock an item or change order status.</p>
 <form method="get"><label>Decision status<select name="state"><option value="">All</option>
 ${Object.entries(labels).map(([s,l])=>`<option value="${s}" ${s===state?'selected':''}>${l}</option>`).join('')}</select></label><button>Filter returns</button></form>
 ${rows.length?`<ul>${rows.slice(0,20).map(r=>`<li><a href="/admin/returns/${h(r.case_id)}">${h(r.name)} · ${labels[r.state]}</a> · ${r.quantity} units · Item preview ${money(r.amount_minor)}</li>`).join('')}</ul>`:'<p>No demo return reviews.</p>'}
 <nav aria-label="Return pages">${page>1?`<a href="${h(link(page-1))}">Previous page</a> · `:''}Page ${page}${rows.length>20?` · <a href="${h(link(page+1))}">Next page</a>`:''}</nav>`;
}

export function returnPanel(db,user,id){
 const c=findCase(db,id),r=existing(db,id);
 const eligible=!r&&c.state==='in_review'&&c.delivery_state==='delivered'&&refundable.has(c.reason);
 const slots=eligible?allocation(db,c):null,limit=slots?.available?.length??0;
 const canPropose=eligible&&limit>0;
 const formStart=`<form method="post"><input type="hidden" name="csrf" value="${h(user.csrf)}"><input type="hidden" name="version" value="${c.version}">`;
 return `<p><a href="/admin/returns">Return queue</a> · <a href="/admin/support/${h(id)}">Back to case</a></p>
 <h2>${h(c.name)}</h2>
 <p>Original order price: ${money(c.unit_minor)} per unit. ${c.ordered} ordered · ${c.quantity} in case · ${h(c.delivery_state)}.</p>
 <p>Preview covers the item price only. Delivery is excluded. No money or stock moves.</p>
 ${r?`<h2>${labels[r.state]}</h2><p>${r.quantity} × ${money(r.unit_minor)} = <strong>${money(r.amount_minor-r.coupon_deduction_minor)}</strong> item-only preview (after ${money(r.coupon_deduction_minor)} coupon allocation)</p>
 <p class="support-message">Proposed by ${h(r.proposed_by)} · ${h(r.proposed_at)} UTC · Internal: ${h(r.proposed_note)}</p>
 ${r.decision_note?`<p class="support-message">Decision by ${h(r.reviewed_by)} · ${h(r.decided_at)} UTC · Shopper-visible: ${h(r.decision_note)}</p>`:''}`:''}
 ${canPropose?formStart+`<label>Proposed quantity<input type="number" name="quantity" required min="1" max="${limit}" value="${limit}"></label>
 <label>Internal proposal note<textarea name="note" required rows="3" maxlength="240"></textarea></label>
 <button name="action" value="propose">Send for owner review</button></form>`:''}
 ${r?.state==='pending'&&user.role==='owner'?formStart+`<label>Shopper-visible explanation<textarea name="note" required rows="3" maxlength="500"></textarea></label>
 <button name="action" value="approve">Approve demo return</button><button name="action" value="reject">Decline demo return</button></form>`:''}
 ${slots?.problem?'<p role="alert">'+h(slots.problem)+'</p>':''}
 ${!r&&!canPropose&&!slots?.problem?'<p>No proposal can be made. An eligible damaged or wrong-item case must be in review, the order delivered, and units still unallocated.</p>':''}`;
}
