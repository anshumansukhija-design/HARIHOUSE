import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createHistoricalFixtureApp as createApp} from '../test-support/historical-order-fixtures.mjs';
import {openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';
import {physicalStock,reservedUnits} from '../src/reservations.mjs';
import {catalogueSnapshot} from '../src/catalogue-backup.mjs';

test('owner cancellation is terminal, restores consumed units once, and stays consistent across order views',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-cancel-'));
 const dbPath=join(dir,'store.sqlite'),db=openDatabase(dbPath),app=createApp({dbPath});
 await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>app.close(resolve));db.close();await rm(dir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+app.address().port;
 const get=(path,u)=>fetch(base+path,{headers:{cookie:u?.cookie??''}});
 const post=(path,input,u,origin=base)=>fetch(base+path,{method:'POST',redirect:'manual',
   headers:{origin,cookie:u?.cookie??''},body:new URLSearchParams({csrf:u?.csrf??'',...input})});
 const json=(path,body,key=randomUUID())=>fetch(base+path,{method:'POST',
  headers:{'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(body)});
 const login=async(name,role)=>{
  const response=await post('/admin/login',{code:issueTicket(db,name,role)});
  const cookie=response.headers.get('set-cookie').split(';')[0];
  const html=await (await get('/admin',{cookie})).text();
  return {cookie,csrf:html.match(/name="csrf" value="([^"]+)"/)[1]};
 };
 const owner=await login('cancel-owner','owner'),staff=await login('packing-staff','staff');
 const movement=(sku,kind,revision,units)=>post('/admin/inventory/'+sku,
   {kind,revision,units,reason:'Test stock count'},owner);
 assert.equal((await movement('basil','opening','0',6)).status,303);
 assert.equal((await movement('pot','opening','0',7)).status,303);
 const key=randomUUID(),basket={items:[{id:'basil',quantity:2},{id:'pot',quantity:2}],pin:'000000'};
 assert.equal((await json('/api/demo-holds',basket,key)).status,201);
 const saved=await json('/api/demo-orders',basket,key);
 assert.equal(saved.status,201);
 const order=await saved.json(),token=order.trackingPath.split('#')[1],path='/admin/orders/'+order.id;
 const request=(token,extra={})=>json('/api/demo-cancellation-request',{token,...extra});
 const queue=async(query='',user=staff)=>(await get('/admin/orders?pending=1'+query,user)).text();
 const emptyQueue=async()=>{
  const html=await queue();
  assert.match(html,/Pending cancellation requests \(0 overall\)/);
  assert.match(html,/No pending cancellation requests match these filters/);
  assert.doesNotMatch(html,/class="cancel-badge"/);
 };
 const requestState=async token=>(await (await json('/api/demo-tracking',{token})).json()).cancellationRequest;
 assert.equal(await requestState(token),null);
 assert.equal((await request(order.id)).status,404);
 assert.equal((await request('0'.repeat(64))).status,404);
 assert.equal((await get('/api/demo-cancellation-request')).status,405);
 const originalExpiry=db.prepare('SELECT expires_ms FROM order_tracking_links WHERE order_id=?').get(order.id).expires_ms;
 db.prepare('UPDATE order_tracking_links SET expires_ms=0 WHERE order_id=?').run(order.id);
 assert.equal((await request(token)).status,404);
 db.prepare('UPDATE order_tracking_links SET expires_ms=? WHERE order_id=?').run(originalExpiry,order.id);
 for(const response of await Promise.all([request(token),request(token)]))assert.deepEqual(await response.json(),{status:'pending'});
 assert.equal(db.prepare('SELECT count(*) AS n FROM buyer_cancel_requests').get().n,1);
 assert.equal(physicalStock(db,'basil').balance,4);
 assert.equal((await post(path+'/approve-request',{version:1},staff)).status,403);
 assert.equal((await post(path+'/decline-request',{version:1},staff)).status,403);
 assert.equal((await post(path+'/approve-request',{version:1,csrf:'wrong'},owner)).status,403);
 assert.equal((await post(path+'/approve-request',{version:0},owner)).status,409);
 assert.match(await (await get(path,owner)).text(),/Pending owner review/);
 const composed=await queue('&state=placed&payment=none&q='+order.id);
 assert.ok(composed.includes('href="'+path+'"'));
 assert.match(composed,/class="cancel-badge">Cancellation pending/);
 assert.doesNotMatch(composed,/approve-request|decline-request/);
 assert.ok(!composed.includes(token));
 for(const filter of ['&state=packing','&payment=cod-demo','&q='+randomUUID()]){
  const narrowed=await queue(filter);
  assert.match(narrowed,/Pending cancellation requests \(1 overall\)/);
  assert.match(narrowed,/No pending cancellation requests match these filters/);
  assert.doesNotMatch(narrowed,/class="cancel-badge"/);
 }
 const cancel=(opts={},user=owner,origin=base)=>post(path+'/cancel',{version:1,reason:'Buyer asked <privately>',...opts},user,origin);
 assert.equal(physicalStock(db,'basil').balance,4);
 assert.equal(physicalStock(db,'pot').balance,5);
 assert.match(await (await get(path,owner)).text(),/Confirm demo cancellation/);
 assert.doesNotMatch(await (await get(path,staff)).text(),/Confirm demo cancellation/);
 assert.equal((await get(path+'/cancel',owner)).status,405);
 assert.equal((await cancel({},null)).status,401);
 assert.equal((await cancel({},staff)).status,403);
 assert.equal((await cancel({},owner,'https://example.test')).status,403);
 assert.equal((await cancel({csrf:'wrong'})).status,403);
 assert.equal((await cancel({reason:'   '})).status,422);
 assert.equal((await cancel({version:0})).status,409);
 assert.equal((await movement('pot','adjustment','1:1',999999995)).status,303);
 assert.equal((await cancel()).status,409);
 assert.equal(physicalStock(db,'basil').balance,4,'earlier credit rolled back');
 assert.equal(db.prepare('SELECT count(*) AS n FROM demo_order_cancellations').get().n,0);
 assert.equal((await movement('pot','adjustment','2',-999999992)).status,303);
 assert.equal(physicalStock(db,'pot').balance,8);
 const heldKey=randomUUID(),later={items:[{id:'basil',quantity:3}],pin:'000000'};
 assert.equal((await json('/api/demo-holds',later,heldKey)).status,201);
 assert.equal(await requestState(token),'pending');
 const units=()=>db.prepare('SELECT product_id,ordered,remaining,restorable FROM demo_order_line_units WHERE order_id=? ORDER BY product_id').all(order.id)
   .map(line=>[line.product_id,line.ordered,line.remaining,line.restorable]);
 assert.deepEqual(units(),[['basil',2,2,2],['pot',2,2,2]]);
 const approve=()=>post(path+'/approve-request',{version:1},owner);
 const duplicates=await Promise.all([approve(),approve()]);
 assert.deepEqual(duplicates.map(r=>r.status).sort(),[303,409]);
 assert.deepEqual(units(),[['basil',2,0,0],['pot',2,0,0]]);
 assert.equal(physicalStock(db,'basil').balance,6);
 assert.equal(physicalStock(db,'pot').balance,10);
 assert.equal(reservedUnits(db,'basil',Date.now()),3);
 assert.equal((await movement('pot','receipt','3',1)).status,409);
 assert.equal(db.prepare('SELECT count(*) AS n FROM demo_stock_consumptions WHERE order_id=?').get(order.id).n,2);
 assert.deepEqual(catalogueSnapshot(db,Date.now()).onHand.filter(r=>['pot','basil'].includes(r.sku))
   .map(r=>[r.sku,r.units]),[['basil',6],['pot',10]]);
 await emptyQueue();
 const details=await (await get(path,owner)).text();
 assert.match(details,/Cancelled/);
 assert.match(details,/Approved buyer cancellation request/);
 assert.match(details,/Whole order cancelled · <time/);
 assert.match(details,/SKU basil<br>\s*Ordered 2 · Cancelled 2 · Remaining for fulfilment 0/);
 assert.doesNotMatch(details,/Item cancellation approved/);
 assert.doesNotMatch(details,/Mark packing|Open demo packing slip|Confirm demo cancellation/);
 assert.equal((await get(path+'/packing-slip',staff)).status,409);
 assert.equal((await post('/admin/orders/pick-list',{order:order.id},staff)).status,409);
 assert.equal((await post(path,{version:2,state:'packing'},staff)).status,422);
 const tracking=await (await json('/api/demo-tracking',{token})).json();
 assert.deepEqual(tracking.events.map(e=>e.state),['placed','cancelled']);
 assert.equal(tracking.cancellationRequest,'approved');
 assert.deepEqual(await (await request(token)).json(),{status:'approved'});
 assert.equal(tracking.dispatchReference,null);
 assert.doesNotMatch(JSON.stringify(tracking),/privately|cancel-owner/);
 assert.equal((await (await json('/api/demo-order-summary',{token})).json()).cancelled,true);
 assert.match(await (await get(path+'/summary',staff)).text(),/Cancelled/);
 const filter='/admin/orders?state=cancelled&q='+order.id;
 assert.match(await (await get(filter,staff)).text(),new RegExp(order.id));
 const csv=await (await get('/admin/reports/orders/download?state=cancelled',owner)).text();
 assert.match(csv,/Cancelled/);
 assert.doesNotMatch(csv,/privately|cancel-owner/);
 const retry=await json('/api/demo-orders',basket,key);
 assert.equal(retry.status,200);
 assert.deepEqual(await retry.json(),{...order,cancelled:true});
 assert.equal(db.prepare('SELECT count(*) AS n FROM orders').get().n,1);
 const next=await (await json('/api/demo-orders',later,heldKey)).json(),nextPath='/admin/orders/'+next.id;
 const nextToken=next.trackingPath.split('#')[1];
 assert.equal((await request(nextToken,{orderId:order.id})).status,200);
 const [pack,lateApprove]=await Promise.all([post(nextPath,{version:1,state:'packing'},staff),post(nextPath+'/approve-request',{version:1},owner)]);
 assert.deepEqual([pack.status,lateApprove.status].sort(),[303,409]);
 if(pack.status===303){
 await emptyQueue();
 assert.equal(await requestState(nextToken),'packing');
 assert.equal((await post(nextPath+'/cancel',{version:2,reason:'Too late'},owner)).status,409);
 assert.equal(physicalStock(db,'basil').balance,3);
 }else{
 assert.equal(await requestState(nextToken),'approved');
 assert.equal(physicalStock(db,'basil').balance,6);
 }
 // The untracked order can be cancelled, but it must not create a stock count.
 const looseKey=randomUUID();
 const loose=await json('/api/demo-orders',{items:[{id:'trowel',quantity:1}]},looseKey);
 if(loose.status!==201)throw Error(await loose.text());
 const looseOrder=await loose.json(),looseId=looseOrder.id,looseToken=looseOrder.trackingPath.split('#')[1];
 await request(looseToken);

 assert.equal((await post('/admin/orders/'+looseId+'/cancel',{version:1,reason:'Buyer asked <privately>'},owner)).status,303);
 assert.match(await (await get('/admin/orders/'+looseId,owner)).text(),/Buyer asked &lt;privately&gt;/);
 assert.doesNotMatch(await (await json('/api/demo-tracking',{token:looseToken})).text(),/privately|cancel-owner/);
 assert.equal(await requestState(looseToken),'approved');
 assert.equal(physicalStock(db,'trowel'),undefined);
 const otherKey=randomUUID(),otherBasket={items:[{id:'pot',quantity:1}],pin:'000000'};
 assert.equal((await json('/api/demo-holds',otherBasket,otherKey)).status,201);
 const other=await (await json('/api/demo-orders',otherBasket,otherKey)).json();
 const otherToken=other.trackingPath.split('#')[1],otherPath='/admin/orders/'+other.id;
 const balance=physicalStock(db,'pot').balance;
 await request(otherToken);
 assert.equal((await post(otherPath+'/decline-request',{version:1},owner)).status,303);
 assert.equal((await post(otherPath+'/approve-request',{version:1},owner)).status,409);
 assert.deepEqual(await (await request(otherToken)).json(),{status:'declined'});
 assert.equal((await (await json('/api/demo-tracking',{token:otherToken})).json()).state,'placed');
 assert.equal(physicalStock(db,'pot').balance,balance);
 await emptyQueue();
 // Exercise pagination through real buyer requests, including an order closed by packing.
 const pendingOrders=[];
 for(let i=0;i<21;i++){
  const created=await (await json('/api/demo-orders',{items:[{id:'trowel',quantity:1}]})).json();
  assert.equal((await request(created.trackingPath.split('#')[1])).status,200);
  pendingOrders.push(created.id);
 }
 const first=await queue('&state=placed&payment=none');
 assert.equal(first.match(/class="cancel-badge"/g).length,20);
 const nextLink=first.match(/href="([^"]+)">Next page/)[1].replaceAll('&amp;','&');
 const second=await (await get(nextLink,owner)).text();
 assert.equal(second.match(/class="cancel-badge"/g).length,1);
 assert.match(second,/Pending cancellation requests \(21 overall\)/);
 assert.match(nextLink,/pending=1/);
 assert.match(nextLink,/state=placed/);
 assert.match(nextLink,/payment=none/);
 assert.match(second,/href="\/admin\/orders">View all orders/);
 assert.equal((await post('/admin/orders/'+pendingOrders[0],{version:1,state:'packing'},staff)).status,303);
 const closed=await queue('&q='+pendingOrders[0]);
 assert.match(closed,/Pending cancellation requests \(20 overall\)/);
 assert.match(closed,/No pending cancellation requests match/);
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});
