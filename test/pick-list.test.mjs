import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createHistoricalFixtureApp as createApp} from '../test-support/historical-order-fixtures.mjs';
import {openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';

test('batch packing sums original SKUs, excludes sensitive data, and never advances orders',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-pick-list-')),dbPath=join(dir,'demo.sqlite');
 const db=openDatabase(dbPath),server=createApp({dbPath,customerOtpEnabled:false});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));db.close();await rm(dir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+server.address().port;
 const route='/admin/orders/pick-list';
 const get=(path,u={})=>fetch(base+path,{headers:{cookie:u.cookie??''}});
 const read=async(path,u)=>await (await get(path,u)).text();
 const post=(path,data,u={})=>{
  const body=new URLSearchParams(data);body.set('csrf',u.csrf??'');
  return fetch(base+path,{method:'POST',redirect:'manual',headers:{origin:base,cookie:u.cookie??''},body});
 };
 issueTicket(db,'pick-owner','owner');
 const login=await post('/admin/login',{code:issueTicket(db,'packing-staff','staff')});
 const cookie=login.headers.get('set-cookie').split(';')[0],staff={cookie};
 staff.csrf=(await read('/admin',staff)).match(/name="csrf" value="([^"]+)"/)[1];
 async function makeOrder(items){
  const key=randomUUID();
  for(const path of ['/api/demo-holds','/api/demo-orders']){
   const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':key},
    body:JSON.stringify({pin:'000000',items})});
   assert.equal(r.status,201);
   if(path.endsWith('orders'))return await r.json();
  }
 }
 const a=await makeOrder([{id:'pot',quantity:1},{id:'basil',quantity:2}]);
 db.prepare("UPDATE products SET name='Rename after order' WHERE id='pot'").run();
 const b=await makeOrder([{id:'pot',quantity:3}]);
 assert.equal((await post('/admin/orders/'+b.id,{state:'packing',version:1,note:'Private packing note'},staff)).status,303);
 const list=[['order',a.id],['order',b.id]];
 const data=()=>db.prepare('SELECT * FROM order_progress ORDER BY order_id').all();
 const before=data();
 assert.equal((await get(route)).status,401);
 assert.equal((await post(route,list)).status,401);
 assert.equal((await post(route,list,{...staff,csrf:'wrong'})).status,403);
 assert.match(await read('/admin/orders',staff),/Build a batch packing list/);
 assert.match(await read(route,staff),new RegExp(a.id));
 assert.equal((await post(route,[],staff)).status,422);
 assert.equal((await post(route,[list[0],list[0]],staff)).status,422);
 assert.equal((await post(route,[['order',randomUUID()]],staff)).status,409);
 const printable=await post(route,list,staff);
 assert.equal(printable.status,200);
 assert.equal(printable.headers.get('cache-control'),'no-store');
 assert.equal(printable.headers.get('x-robots-tag'),'noindex, nofollow');
 const html=await printable.text();
 assert.match(html,/2 order\(s\) · 2 SKU\(s\) · 6 unit\(s\)/);
 assert.match(html,/pot<\/th><td>(?:Terracotta Grow Pot \/ Rename after order|Rename after order \/ Terracotta Grow Pot)<\/td>\s*<td>4<\/td>/);
 assert.match(html,/basil<\/th><td>Sweet Basil Seeds<\/td>\s*<td>2<\/td>/);
 assert.match(html,/Not a shipping label/);
 assert.match(html,/Split picked units by order/);
 for(const value of [a.trackingPath,b.trackingPath,'Private packing note','000000','packing-staff','₹','Cash-on-delivery'])
  assert.equal(html.includes(value),false);
 assert.deepEqual(data(),before);
 assert.equal((await post('/admin/orders/'+b.id,{state:'packed',version:2},staff)).status,303);
 assert.equal((await post(route,list,staff)).status,409);
 assert.doesNotMatch(await read(route,staff),new RegExp(b.id));
});
