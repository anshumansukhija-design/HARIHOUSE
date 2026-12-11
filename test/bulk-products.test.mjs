import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';

test('bulk product CSV previews exact input and creates new private drafts atomically',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-bulk-')),dbPath=join(dir,'demo.sqlite');
 let clock=Date.parse('2026-12-11T12:00:00Z');
 const db=openDatabase(dbPath),server=createApp({dbPath,now:()=>clock});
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
 const owner=await login('bulk-owner','owner'),staff=await login('bulk-staff','staff');
 const root='/admin/bulk-products',preview=root+'/preview',create=root+'/create';
 const head='sku,type,name,pack,price,shipping,weight,note,care';
 const first='seed-demo,seeds,"Seeds, ""demo""",1 packet,8900,standard,,,Draft care';
 const second='pot-demo,pots,Sample pot,1 pot,24900,fragile,250,,';
 const batch=head+'\r\n'+first+'\r\n'+second+'\r\n';
 const token=markup=>Object.fromEntries(['signature','expiry'].map(k=>[k,markup.match(new RegExp('name="'+k+'" value="([^"]+)"'))[1]]));
 const previewBatch=async csv=>{
  const r=await post(preview,{csv},owner);
  assert.equal(r.status,200,await r.clone().text());
  return await r.text();
 };
 const count=()=>db.prepare("SELECT count(*) AS n FROM products WHERE id IN ('seed-demo','pot-demo')").get().n;

 assert.equal((await get(root)).status,401);
 assert.equal((await get(root,staff)).status,403);
 assert.equal((await post(preview,{csv:batch},staff)).status,403);
 assert.equal((await post(create,{csv:batch},owner)).status,409);
 for(const invalid of [head+'\n'+first+'\n'+first,head+'\n'+first+'\n'+second.replace('24900','-1'),
   head+'\nseed-bad,seeds,"broken', head+'\n'+second.replace('24900','₹249')]){
  assert.equal((await post(preview,{csv:invalid},owner)).status,422);
  assert.equal(count(),0);
 }
 assert.equal((await post(preview,{csv:head+'\n'+second.replace('pot-demo','pot')},owner)).status,409);
 const markup=await previewBatch(batch);
 assert.match(markup,/Seeds, &quot;demo&quot;/);
 assert.match(markup,/Nothing has been saved or published/);
 const auth=token(markup);
 assert.equal(count(),0);
 assert.equal((await post(create,{csv:batch.replace('8900','100'),...auth},owner)).status,409);
 assert.equal((await post(create,{csv:batch,...auth},staff)).status,403);
 clock+=600000;
 assert.equal((await post(create,{csv:batch,...auth},owner)).status,409);
 assert.equal(count(),0);
 const auth2=token(await previewBatch(batch));
 assert.equal((await post('/admin/create',{sku:'pot-demo',type:'pots',name:'Already created',pack:'1 pot',price:123,
   shipping:'standard'},owner)).status,303);
 const stale=await post(create,{csv:batch,...auth2},owner);
 assert.equal(stale.status,409);
 assert.equal(count(),1); // No other draft was added.
 assert.equal(db.prepare("SELECT price_minor FROM products WHERE id='pot-demo'").get().price_minor,123);
 const ready=batch.replaceAll('pot-demo','another-demo');
 const result=await post(create,{csv:ready,...token(await previewBatch(ready))},owner);
 assert.equal(result.status,201);
 assert.match(await result.text(),/Created 2 private draft\(s\)/);
 assert.equal((await get('/products/seed-demo')).status,404);
 assert.equal((await get('/products/another-demo')).status,404);
 assert.match(await read('/admin/listing/seed-demo',owner),/Draft · private/);
 assert.deepEqual(db.prepare("SELECT target FROM audit WHERE action='bulk-create' ORDER BY id").all().map(x=>x.target),['seed-demo','another-demo']);
 assert.equal((await post('/admin/seed-demo/publish',{version:1},owner)).status,303);
 assert.equal((await get('/products/seed-demo')).status,200);
});
