import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createHistoricalFixtureApp as createApp} from '../test-support/historical-order-fixtures.mjs';
import {openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';

test('restock view uses owner-defined thresholds and confirmed orders, not temporary holds',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-threshold-')),dbPath=join(dir,'demo.sqlite');
 const db=openDatabase(dbPath),server=createApp({dbPath,customerOtpEnabled:false});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));db.close();await rm(dir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+server.address().port;
 const get=(path,u={})=>fetch(base+path,{headers:{cookie:u.cookie??''}});
 const read=async(path,u)=>await (await get(path,u)).text();
 const post=(path,data,u={})=>fetch(base+path,{method:'POST',redirect:'manual',headers:{origin:base,cookie:u.cookie??''},
   body:new URLSearchParams({csrf:u.csrf??'',...data})});
 const login=async(name,role)=>{
  const r=await post('/admin/login',{code:issueTicket(db,name,role)});
  assert.equal(r.status,303);
  const cookie=r.headers.get('set-cookie').split(';')[0];
  return {cookie,csrf:(await read('/admin',{cookie})).match(/name="csrf" value="([^"]+)"/)[1]};
 };
 const owner=await login('stock-owner','owner'),staff=await login('stock-staff','staff'),pot='/admin/inventory/pot',threshold=pot+'/threshold',restock='/admin/inventory?view=restock';
 const put=(units,revision,u=owner)=>post(threshold,{threshold:units,threshold_revision:revision},u);
 const stock=(sku,units)=>post('/admin/inventory/'+sku,{revision:0,kind:'opening',units,reason:'Demo opening count'},owner);
 assert.equal((await get(restock)).status,401);
 assert.equal((await put(3,0,staff)).status,403);
 assert.equal((await put(3,0,{...owner,csrf:'no'})).status,403);
 for(const bad of [-1,1.5,1000000001,'not-a-number'])assert.equal((await put(bad,0)).status,422);
 assert.equal((await stock('pot',6)).status,303);
 assert.equal((await stock('mix',0)).status,303);
 assert.equal((await stock('trowel',0)).status,303);
 assert.equal((await post('/admin/trowel/unpublish',{version:1},owner)).status,303);
 assert.equal((await put(5,0)).status,303);
 assert.equal((await put(5,0)).status,409);
 assert.match(await read(pot,staff),/5 units \(custom\)/);
 assert.doesNotMatch(await read(pot,staff),/Save threshold/);
 const first=await read(restock,staff);
 assert.match(first,/All-Purpose Potting Mix/);
 assert.doesNotMatch(first,/Terracotta Grow Pot|Sweet Basil Seeds|Wooden-Handle Trowel/);
 const key=randomUUID(),api=path=>fetch(base+path,{method:'POST',
  headers:{'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify({pin:'000000',items:[{id:'pot',quantity:1}]})});
 assert.equal((await api('/api/demo-holds')).status,201);
 assert.doesNotMatch(await read(restock,staff),/Terracotta Grow Pot/);
 assert.equal((await api('/api/demo-orders')).status,201);
 assert.match(await read(restock,staff),/Terracotta Grow Pot/);
 assert.equal((await put(0,1)).status,303);
 assert.match(await read(pot,staff),/0 units \(custom\)/);
 assert.doesNotMatch(await read(restock,staff),/Terracotta Grow Pot/);
 assert.equal((await put('',2)).status,303);
 assert.equal((await put(2,0)).status,409);
 assert.match(await read(pot,staff),/5 units \(default\)/);
 assert.match(await read(restock,staff),/Terracotta Grow Pot/);
 assert.deepEqual(db.prepare('SELECT action,version FROM audit WHERE action=? ORDER BY version').all('inventory-threshold').map(r=>r.version),[1,2,3]);
});
