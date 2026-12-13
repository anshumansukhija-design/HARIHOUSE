import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';

test('owner order report filters by IST dates and current stage; CSV omits private data',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-report-')),dbPath=join(dir,'store.sqlite');
 const db=openDatabase(dbPath), now=()=>Date.parse('2026-12-10T19:00:00Z');
 const server=createApp({dbPath,now});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));db.close();await rm(dir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+server.address().port;
 const get=(path,cookie='')=>fetch(base+path,{headers:{cookie}});
 const login=async(name,role)=>{
   const r=await fetch(base+'/admin/login',{method:'POST',redirect:'manual',headers:{origin:base},
     body:new URLSearchParams({code:issueTicket(db,name,role)})});
   assert.equal(r.status,303);
   return r.headers.get('set-cookie').split(';')[0];
 };
 const owner=await login('finance-owner','owner'), staff=await login('packing-helper','staff');
 const history='/admin/inventory/receipts/history',istDay='?from=2026-12-11&to=2026-12-11';
 const insert=db.prepare('INSERT INTO stock_movements(sku,revision,kind,delta,balance,reason,actor,batch,at) VALUES(?,?,?,?,?,?,?,?,?)');
 for(const [sku,revision,kind,delta,balance,batch,at] of [
  ['basil',1,'opening',2,2,null,'2026-12-10 18:00:00'],
  ['basil',2,'receipt',5,7,'LOT-A','2026-12-10 18:29:59'],
  ['basil',3,'receipt',4,11,'LOT-A','2026-12-10 18:30:00'],
  ['basil',4,'receipt',3,14,'LOT-A','2026-12-11 18:29:59'],
  ['basil',5,'adjustment',-2,12,null,'2026-12-11 18:29:59'],
  ['basil',6,'receipt',1,13,'LOT-A','2026-12-11 18:30:00'],
  ['pot',1,'opening',0,0,null,'2026-12-10 18:00:00'],
  ['pot',2,'receipt',2,2,'LOT-A','2026-12-11 12:00:00']
 ])insert.run(sku,revision,kind,delta,balance,'private@example.invalid','finance-owner',batch,at);
 for(const url of [history,history+'/download']){
  assert.equal((await get(url)).status,401);
  assert.equal((await get(url,staff)).status,403);
 }
 assert.match(await (await get('/admin/inventory',owner)).text(),/Incoming stock receipt history/);
 assert.doesNotMatch(await (await get('/admin/inventory',staff)).text(),/Incoming stock receipt history/);
 const beforeHistory=db.prepare('SELECT * FROM stock_movements ORDER BY sku,revision').all();
 const criteria=istDay+'&batch=LOT-A&sku=basil';
 const historyPage=await (await get(history+criteria,owner)).text();
 assert.match(historyPage,/4 received · 11 recorded after receipt/);
 assert.match(historyPage,/3 received · 14 recorded after receipt/);
 assert.equal((historyPage.match(/Batch LOT-A/g)??[]).length,2);
 const historyFile=await get(history+'/download'+criteria,owner);
 assert.equal(historyFile.headers.get('cache-control'),'no-store');
 const contents=await historyFile.text();
 assert.deepEqual(contents.trim().split('\r\n').slice(1),[
  '"2026-12-11 23:59:59","basil","4","3","14"',
  '"2026-12-11 00:00:00","basil","3","4","11"'
 ]);
 assert.doesNotMatch(contents,/finance-owner|private@|LOT-A|adjustment|opening/);
 assert.match(await (await get(history+istDay+'&batch=lot-a',owner)).text(),/No receipts/);
 assert.equal((await get(history+'?from=2026-02-30',owner)).status,422);
 assert.deepEqual(db.prepare('SELECT * FROM stock_movements ORDER BY sku,revision').all(),beforeHistory);
 db.exec(`WITH RECURSIVE n(x) AS (VALUES(7) UNION ALL SELECT x+1 FROM n WHERE x<5007)
  INSERT INTO stock_movements(sku,revision,kind,delta,balance,reason,actor,at)
  SELECT 'basil',x,'receipt',1,x+7,'Bulk demo','finance-owner','2026-12-11 12:00:00' FROM n`);
 assert.equal((await get(history+'/download'+istDay,owner)).status,422);
 assert.match(await (await get(history+istDay+'&page=2',owner)).text(),/Previous page/);
 const report='/admin/reports/orders';
 const range='?from=2026-12-11&to=2026-12-11';
 const order=(prefix,time,value,shipping,state)=>{
   const id=prefix+'-0000-0000-0000-000000000000';
   db.prepare("INSERT INTO orders VALUES(?,?,'[]','INR',?,?)").run(id,'not-for-export-'+prefix,value,time);
   if(shipping!==null)db.prepare("INSERT INTO demo_order_delivery VALUES(?,?,1,'000000')").run(id,shipping);
   if(state)db.prepare('INSERT INTO order_progress VALUES(?,?,2)').run(id,state);
   return id;
 };
 const first=order('aaaaaaaa','2026-12-10 18:30:00',24900,4900,'packed');
 db.prepare('INSERT INTO demo_order_cod VALUES(?)').run(first);
 order('bbbbbbbb','2026-12-11 18:29:59',8900,null,null);
 order('cccccccc','2026-12-10 18:29:59',12300,0,null);
 order('dddddddd','2026-12-11 18:30:00',12300,0,null);
 db.exec("INSERT INTO demo_coupons VALUES('SAVE-TEST',1,'Test','fixed',1000,0,NULL,NULL,NULL,'[]','[]',1)");
 db.prepare("INSERT INTO demo_coupon_uses VALUES(?,'SAVE-TEST',1000,?)").run(first,now());

 assert.match(await (await get('/admin',owner)).text(),/Order report/);
 assert.doesNotMatch(await (await get('/admin',staff)).text(),/Order report/);
 for(const path of [report,report+'/download'+range]){
   assert.equal((await get(path)).status,401);
   assert.equal((await get(path,staff)).status,403);
 }
 const page=await (await get(report+range,owner)).text();
 assert.match(page,/<dt>Orders<\/dt><dd>2<\/dd>/);
 assert.match(page,/<dt>Simulated cash-on-delivery orders<\/dt><dd>1<\/dd>/);
 assert.match(page,/<dt>Items before discounts<\/dt><dd>₹338.00<\/dd>/);
 assert.match(page,/<dt>Discounts<\/dt><dd>₹10.00<\/dd>/);
 assert.match(page,/<dt>Saved delivery charges<\/dt><dd>₹49.00<\/dd>/);
 assert.match(page,/<dt>Order value with saved delivery quotes<\/dt><dd>₹288.00<\/dd>/);
 assert.match(page,/1 order\(s\) without a saved delivery quote/);
 assert.match(page,/Download orders CSV/);
 assert.match(await (await get(report,owner)).text(),/name="to" required value="2026-12-11"/);
 const file=await get(report+'/download'+range,owner);
 assert.equal(file.status,200);
 assert.equal(file.headers.get('content-type'),'text/csv; charset=utf-8');
 assert.equal(file.headers.get('content-disposition'),'attachment; filename="hari-house-demo-orders-2026-12-11-to-2026-12-11.csv"');
 assert.equal(file.headers.get('cache-control'),'no-store');
 assert.equal(file.headers.get('x-robots-tag'),'noindex, nofollow');
 const csv=await file.text();
 assert.match(csv,/"DEMO-AAAAAAAA","2026-12-11 00:00:00","Packed",INR,249\.00,10\.00,49\.00,288\.00,"Cash-on-delivery simulation"\r\n/);
 assert.match(csv,/"DEMO-BBBBBBBB","2026-12-11 23:59:59","Placed",INR,89\.00,0\.00,,,"No payment \(demo\)"\r\n/);
 assert.doesNotMatch(csv,/CCCCCCCC|DDDDDDDD|not-for-export|SAVE-TEST|000000/);
 const filtered=await (await get(report+'/download'+range+'&state=packed',owner)).text();
 assert.match(filtered,/AAAAAAAA/);
 assert.doesNotMatch(filtered,/BBBBBBBB/);
 const onlyCod=await (await get(report+'/download'+range+'&payment=cod-demo&state=packed',owner)).text();
 assert.match(onlyCod,/Demo payment choice/);
 assert.match(onlyCod,/AAAAAAAA/);
 assert.doesNotMatch(onlyCod,/BBBBBBBB/);
 const onlyRegular=await (await get(report+'/download'+range+'&payment=none',owner)).text();
 assert.match(onlyRegular,/BBBBBBBB/);
 assert.doesNotMatch(onlyRegular,/AAAAAAAA|Cash-on-delivery simulation/);
 const queue=await (await get('/admin/orders?payment=cod-demo&state=packed',staff)).text();
 assert.match(queue,/Demo AAAAAAAA/);
 assert.doesNotMatch(queue,/Demo BBBBBBBB|Demo CCCCCCCC|Demo DDDDDDDD/);
 assert.equal((await get('/admin/orders?payment=paid',staff)).status,422);

 assert.match(await (await get(report+range+'&state=delivered',owner)).text(),/No orders match these filters/);

 for(const q of ['?from=2026-02-29&to=2026-03-01','?from=2026-12-12&to=2026-12-11',
   '?from=2024-01-01&to=2026-12-11',range+'&state=paid',range+'&payment=paid']){
   assert.equal((await get(report+q,owner)).status,422);
   assert.equal((await get(report+'/download'+q,owner)).status,422);
 }
 db.exec("WITH RECURSIVE ids(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM ids WHERE x<5000) INSERT INTO orders SELECT printf('%08x-0000-0000-0000-000000000000',x), 'bulk-'||x,'[]','INR',100,'2026-12-11 12:00:00' FROM ids");
 assert.match(await (await get(report+range,owner)).text(),/Narrow the date range, status or payment choice to export/);
 assert.equal((await get(report+'/download'+range,owner)).status,422);
 const cancellations='/admin/reports/cancellations';
 db.exec(`INSERT INTO demo_order_cancellations(order_id,version,actor,reason,at)
  SELECT id,2,'finance-owner','Private reason',created_at FROM orders WHERE request_key LIKE 'bulk-%' OR id LIKE 'aaaaaaaa-%' OR id LIKE 'cccccccc-%'`);
 db.prepare("INSERT INTO order_items VALUES(?,'basil','Private test name',3,100)").run(first);
 db.prepare(`INSERT INTO demo_item_requests(order_id,sku,units,status,requested_at,decided_at)
  VALUES(?,'basil',1,'approved','2026-12-10 18:29:59','2026-12-10 18:30:00')`).run(first);
 const priorDay='?from=2026-12-10&to=2026-12-10';
 assert.match(await (await get(cancellations+priorDay+'&kind=item',owner)).text(),/1 matching record · 1 cancelled unit/);
 assert.match(await (await get(cancellations+range+'&kind=whole',owner)).text(),/5001 matching records · 2 cancelled units/);
 assert.equal((await get(cancellations+'/download'+range,owner)).status,422);
 assert.match(await (await get(cancellations+range,owner)).text(),/5001 matching records/);
 const outside=await (await get(cancellations+'/download?from=2026-12-10&to=2026-12-10',owner)).text();
 assert.match(outside,/DEMO-CCCCCCCC","2026-12-10 23:59:59"/);
 assert.doesNotMatch(outside,/Private reason|Private test name/);
 assert.match(outside,/"Item request","Approved","basil","1","1"/);
 for(const q of ['?status=toString','?kind=other','?from=2026-02-30']){
  assert.equal((await get(cancellations+q,owner)).status,422);
  assert.equal((await get(cancellations+'/download'+q,owner)).status,422);
 }
 assert.match(await (await get(cancellations+range+'&kind=item&status=pending',owner)).text(),/No records match/);

});
