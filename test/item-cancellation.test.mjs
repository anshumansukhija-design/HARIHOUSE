import {randomUUID} from 'node:crypto';
import {openAccountSupportCase} from '../src/support.mjs';
import {returnDecision} from '../src/returns.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';
import {captureOrderCancellationRules} from '../src/product-cancellation.mjs';
import {advanceOrder,cancelOrder} from '../src/orders.mjs';
import {requestItem,itemPanel,decideItem} from '../src/item-cancellation.mjs';

test('item decisions respect the original window, remaining units and competing operations',t=>{
 const db=openDatabase(':memory:');t.after(()=>db.close());
 issueTicket(db,'item-owner','owner');issueTicket(db,'item-staff','staff');
 const owner={name:'item-owner',role:'owner'},staff={name:'item-staff',role:'staff'};
 const start=Date.parse('2026-12-12T10:00:00Z');
 db.prepare("INSERT INTO cancellation_condition_versions VALUES(2,10,'Original <policy>')").run();
 for(const id of ['decline','pack','cancel','approve','legacy']){
  db.prepare("INSERT INTO orders(id,request_key,cart_json,currency,subtotal_minor,created_at) VALUES(?,?,'[]','INR',500,'2026-12-12 10:00:00')").run(id,id);
  db.prepare("INSERT INTO order_items VALUES(?,'basil','Demo seeds',2,250)").run(id);
  db.prepare("INSERT INTO demo_account_orders VALUES(?,'sample-gardener')").run(id);
  if(id!=='legacy')captureOrderCancellationRules(db,id);
 }
 db.prepare("INSERT INTO cancellation_condition_versions VALUES(3,0,'Replacement policy')").run();
 const form=fields=>new URLSearchParams({version:'1',...fields});
 const request=(id,now=start)=>requestItem(db,'sample-gardener',id,form({sku:'basil',units:1}),now);
 const decide=(id,action,user=owner)=>decideItem(db,user,id,form({decision:action}));
 assert.throws(()=>request('legacy'),{status:409});
 assert.throws(()=>request('approve',start+600000),{status:409});
 for(const id of ['decline','pack','cancel','approve'])request(id);
 const html=itemPanel(db,'approve','csrf',start,'staff');
 assert.match(html,/Original &lt;policy&gt;/);assert.doesNotMatch(html,/Replacement policy|item-decision/);
 assert.throws(()=>decide('approve','approved',staff),{status:403});
 decide('decline','declined');
 advanceOrder(db,staff,'pack',form({state:'packing'}));
 cancelOrder(db,owner,'cancel',form({reason:'Whole cancellation'}));
 for(const id of ['decline','pack','cancel'])assert.throws(()=>decide(id,'approved'),{status:409});
 decide('approve','approved');
 assert.equal(db.prepare("SELECT remaining FROM demo_order_line_units WHERE order_id='approve'").get().remaining,1);
 assert.equal(db.prepare("SELECT count(*) AS n FROM stock_movements").get().n,0);
 for(const [index,stage] of ['packing','packed','dispatched','delivered'].entries()){
  advanceOrder(db,staff,'approve',form({state:stage,version:index+2}));
 }
 const report=quantity=>openAccountSupportCase(db,'sample-gardener','approve',{
  sku:'basil',quantity,reason:'damaged',requestKey:randomUUID(),message:'Synthetic damaged item'
 });
 assert.throws(()=>report(2),{status:422});
 const caseId=report(1).data.id;
 db.prepare("UPDATE support_cases SET state='in_review',version=2 WHERE id=?").run(caseId);
 const propose=quantity=>returnDecision(db,staff,caseId,form({version:2,action:'propose',note:'Demo inspection',quantity}));
 assert.throws(()=>propose(2),{status:422});
 propose(1);
 assert.equal(db.prepare('SELECT amount_minor FROM demo_return_reviews WHERE case_id=?').get(caseId).amount_minor,250);
 assert.match(itemPanel(db,'decline','csrf',start),/Item cancellation declined · <time/);
 assert.match(itemPanel(db,'pack','csrf',start),/Item request closed when packing started/);
 assert.match(itemPanel(db,'cancel','csrf',start),/Item request closed by whole-order cancellation/);
 assert.match(itemPanel(db,'pack','csrf',start),/Ordered 2 · Cancelled 0 · Remaining for fulfilment 2/);
 db.prepare("INSERT INTO order_items VALUES('legacy','pot','Legacy pot',3,100)").run();
 cancelOrder(db,owner,'legacy',form({reason:'Private owner note'}));
 const legacy=itemPanel(db,'legacy','csrf',start);
 assert.match(legacy,/Whole order cancelled · <time/);
 assert.match(legacy,/Legacy pot.*?Ordered 3 · Cancelled 3 · Remaining for fulfilment 0/s);
 assert.match(legacy,/Demo seeds.*?Ordered 2 · Cancelled 2 · Remaining for fulfilment 0/s);
 assert.doesNotMatch(legacy,/Private owner note|Item cancellation approved|Requested [0-9]/);
 const outcomes=db.prepare('SELECT order_id,status,credited FROM demo_item_requests ORDER BY order_id').all().map(Object.values);
 assert.deepEqual(outcomes,[['approve','approved',0],['cancel','closed',0],['decline','declined',0],['pack','closed',0]]);
});

test('partial cancellation and split returns conserve coupon paise without rewriting historical estimates',t=>{
 const db=openDatabase(':memory:');t.after(()=>db.close());
 issueTicket(db,'split-owner','owner');issueTicket(db,'split-staff','staff');
 const owner={name:'split-owner',role:'owner'},staff={name:'split-staff',role:'staff'};
 const form=fields=>new URLSearchParams({version:1,note:'Test review',...fields});
 db.exec(`
   INSERT INTO orders(id,request_key,cart_json,currency,subtotal_minor,created_at)
     VALUES('split','split','[]','INR',1000,'2026-12-12 10:00:00');
   INSERT INTO order_items VALUES('split','basil','Demo seeds',4,250);
   INSERT INTO demo_account_orders VALUES('split','sample-gardener');
   INSERT INTO demo_coupons VALUES('SPLIT',1,'Split','fixed',2,0,NULL,NULL,NULL,'[]','[]',1);
   INSERT INTO demo_coupon_uses VALUES('split','SPLIT',2,1);
   INSERT INTO demo_coupon_allocations VALUES('split','basil',2);
 `);
 captureOrderCancellationRules(db,'split');
 requestItem(db,'sample-gardener','split',form({sku:'basil',units:1}),Date.parse('2026-12-12T10:00:01Z'));
 decideItem(db,owner,'split',form({decision:'approved'}));
 for(const [index,stage] of ['packing','packed','dispatched','delivered'].entries())
  advanceOrder(db,staff,'split',form({state:stage,version:index+2}));
 function makeCase(reason){
  const id=openAccountSupportCase(db,'sample-gardener','split',{
   sku:'basil',quantity:1,reason,requestKey:randomUUID(),message:'Synthetic item issue'
  }).data.id;
  db.prepare("UPDATE support_cases SET state='in_review',version=2 WHERE id=?").run(id);
  return id;
 }
 const propose=id=>returnDecision(db,staff,id,form({version:2,action:'propose',quantity:1}));
 const decide=(id,action)=>returnDecision(db,owner,id,form({version:3,action}));
 const read=id=>db.prepare('SELECT quantity,amount_minor,coupon_deduction_minor,unit_positions,state FROM demo_return_reviews WHERE case_id=?').get(id);
 const a=makeCase('damaged');propose(a);
 assert.deepEqual(Object.values(read(a)),[1,250,1,'[1]','pending']);
 // An older pending snapshot with no positions cannot be silently reassigned.
 db.prepare('UPDATE demo_return_reviews SET unit_positions=NULL WHERE case_id=?').run(a);
 const b=makeCase('wrong-item');
 assert.throws(()=>propose(b),{status:409,message:/earlier return/});
 assert.deepEqual(Object.values(read(a)),[1,250,1,null,'pending']);
 decide(a,'reject');
 // A rejected proposal frees its units, while its saved preview remains unchanged.
 propose(b);decide(b,'approve');
 assert.deepEqual(Object.values(read(b)),[1,250,1,'[1]','approved']);
 db.prepare("UPDATE support_cases SET state='resolved' WHERE id=?").run(a);
 const c=makeCase('damaged');propose(c);decide(c,'approve');
 db.prepare("UPDATE support_cases SET state='resolved' WHERE id=?").run(c);
 const d=makeCase('damaged');
 db.prepare("DELETE FROM demo_coupon_allocations WHERE order_id='split'").run();
 assert.throws(()=>propose(d),{status:409,message:/do not reconcile/});
 db.prepare("INSERT INTO demo_coupon_allocations VALUES('split','basil',2)").run();
 propose(d);decide(d,'approve');
 assert.deepEqual([read(c).unit_positions,read(d).unit_positions],['[2]','[3]']);
 assert.equal(249+[b,c,d].map(read).reduce((sum,r)=>sum+r.amount_minor-r.coupon_deduction_minor,0),998);
 assert.deepEqual(Object.values(read(a)),[1,250,1,null,'rejected']);
});
