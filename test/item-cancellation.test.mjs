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
