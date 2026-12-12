import {requestItem,itemPanel} from '../src/item-cancellation.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';
import {save} from '../src/catalogue.mjs';
import {cancellationRuleSelector,captureOrderCancellationRules,displayOrderCancellationRules,editCancellationRule,effectiveCancellationConditions,skuCancellationRule} from '../src/product-cancellation.mjs';
import {currentCancellationConditions} from '../src/cancellation-conditions.mjs';
import {requestAccountCancellation} from '../src/orders.mjs';

test('product rule assignment respects listing publication and mixed orders preserve ordered rule versions',()=>{
 const db=openDatabase(':memory:');
 try{
  issueTicket(db,'rule-owner','owner');
  const owner={name:'rule-owner',role:'owner'}, form=x=>new URLSearchParams(x);
  const rule=editCancellationRule(db,owner,null,'new',form({title:'Potted plants',window_minutes:20,notes:'Original <nursery> wording'}));
  assert.throws(()=>editCancellationRule(db,{...owner,role:'staff'},String(rule),'publish',form({version:1,reviewed:'on'})),{status:403});
  assert.doesNotMatch(cancellationRuleSelector(db,'pot'),/Potted plants/);
  assert.throws(()=>editCancellationRule(db,owner,String(rule),'publish',form({version:1})),{status:422});
  editCancellationRule(db,owner,String(rule),'publish',form({version:1,reviewed:'on'}));
  const listing=db.prepare("SELECT listing_id FROM products WHERE id='pot'").get().listing_id;
  const revision=()=>db.prepare('SELECT version FROM listings WHERE id=?').get(listing).version;
  const variant=ruleId=>form({version:revision(),sku:'pot',type:'pots',name:'Terracotta Grow Pot',price:24900,pack:'One pot',shipping:'standard',cancellation_rule:ruleId});
  assert.throws(()=>save(db,owner,listing,variant('9999'),'edit'),{status:422});
  save(db,owner,listing,variant(rule),'edit');
  assert.equal(skuCancellationRule(db,'pot',true).title,'Potted plants');
  assert.equal(skuCancellationRule(db,'pot'),null);
  save(db,owner,listing,form({version:revision()}),'publish');
  assert.match(cancellationRuleSelector(db,'pot'),/Published rule: Potted plants/);
  const order=(id,names)=>{
   db.prepare("INSERT INTO orders(id,request_key,cart_json,currency,subtotal_minor,created_at) VALUES(?,?,?,'INR',?,?)")
    .run(id,id,'[]',24900,'2026-12-12 08:00:00');
   for(const [sku,name] of names)db.prepare('INSERT INTO order_items VALUES(?,?,?,1,24900)').run(id,sku,name);
   db.prepare("INSERT INTO demo_account_orders VALUES(?,'sample-gardener')").run(id);
   captureOrderCancellationRules(db,id);
  };
  order('first',[['pot','Terracotta Grow Pot'],['basil','Sweet Basil Seeds']]);
  assert.throws(()=>editCancellationRule(db,owner,String(rule),'save',form({version:1,title:'Stale',window_minutes:0})),{status:409});
  editCancellationRule(db,owner,String(rule),'save',form({version:2,title:'Pots – new wording',window_minutes:45,notes:'Future only'}));
  assert.equal(skuCancellationRule(db,'pot').window_minutes,20);
  editCancellationRule(db,owner,String(rule),'publish',form({version:3,reviewed:'on'}));
  order('second',[['pot','Terracotta Grow Pot']]);
  const fallback=currentCancellationConditions(db);
  const original=effectiveCancellationConditions(db,'first',fallback),latest=effectiveCancellationConditions(db,'second',fallback);
  const breakdown=displayOrderCancellationRules(original,fallback);
  assert.match(breakdown,/SKU pot · 1 ordered<br>\s+Potted plants \(version 1\).*1:50 pm IST/i);
  assert.match(breakdown,/SKU basil · 1 ordered<br>\s+Store default \(version 1\) · Before packing starts/);
  assert.equal(original.hasDefault,true);
  assert.equal(original.window_minutes,20);
  assert.equal(latest.hasDefault,false);
  assert.equal(latest.window_minutes,45);
  assert.match(displayOrderCancellationRules(original,fallback),/Original &lt;nursery&gt; wording/);
  assert.doesNotMatch(displayOrderCancellationRules(original,fallback),/Future only/);
  assert.throws(()=>requestAccountCancellation(db,'sample-balcony','first','1',Date.parse('2026-12-12T08:10:00Z')),{status:404});
  assert.throws(()=>requestAccountCancellation(db,'sample-gardener','first','1',Date.parse('2026-12-12T08:20:00Z')),{status:409});
  assert.deepEqual(requestAccountCancellation(db,'sample-gardener','second','1',Date.parse('2026-12-12T08:20:00Z')),{status:'pending'});
  const itemForm=form({sku:'pot',units:1,version:1});
  assert.throws(()=>requestItem(db,'sample-gardener','first',itemForm,Date.parse('2026-12-12T08:20:00Z')),{status:409});
  requestItem(db,'sample-gardener','first',itemForm,Date.parse('2026-12-12T08:19:59Z'));
  const decision=itemPanel(db,'first','token',null,'owner');
  assert.match(decision,/Original &lt;nursery&gt; wording/);
  assert.doesNotMatch(decision,/Future only|Sweet Basil Seeds/);
  save(db,owner,listing,variant(''),'edit');
  assert.equal(skuCancellationRule(db,'pot').revision,2);
  save(db,owner,listing,form({version:revision()}),'publish');
  assert.equal(skuCancellationRule(db,'pot'),null);
  assert.equal(effectiveCancellationConditions(db,'first',fallback).rules[0].revision,1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
 }finally{db.close();}
});

