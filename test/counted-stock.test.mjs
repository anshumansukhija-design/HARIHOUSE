import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';

test('physical counts revalidate all selected rows and append only changed balances',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-launch-')),dbPath=join(dir,'demo.sqlite');
 const db=openDatabase(dbPath),server=createApp({dbPath,origin:null,integrationEnv:{HARI_SMTP_PASSWORD:'sample-secret-must-not-render'}});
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
 const owner=await login('launch-owner','owner'),staff=await login('launch-staff','staff'),path='/admin/inventory/batch/count';
 for(const [sku,n] of [['pot',5],['basil',2],['mix',3]]){
  assert.equal((await post('/admin/inventory/'+sku,{kind:'opening',revision:0,units:n,reason:'Demo opening'},owner)).status,303);
 }
 assert.equal((await get(path)).status,401);
 assert.equal((await get(path,staff)).status,403);
 assert.match(await read('/admin/inventory',owner),/Review counted stock/);
 assert.doesNotMatch(await read('/admin/inventory',staff),/Review counted stock/);
 const snapshot=()=>db.prepare('SELECT * FROM stock_movements ORDER BY sku,revision').all();
 const proposal=async(values)=>{
  const page=await read(path,owner),data={action:'review',reason:'Demo shelf count'};
  for(const [sku,value] of Object.entries(values)){
   const field=Array.from(page.matchAll(/name="(qty:[^"]+)"/g),m=>m[1]).find(k=>k.split(':')[1]===sku);
   data[field]=value;
  }
  return data;
 };
 const review=async(data)=>{
  const result=await post(path,data,owner);assert.equal(result.status,200);
  const html=await result.text();
  return {html,confirmation:{action:'confirm',reviewed:'on',review:html.match(/name="review" value="([^"]+)"/)[1]}};
 };
 const original=snapshot(),data=await proposal({pot:0,basil:5,mix:3});
 assert.equal((await post(path,data,staff)).status,403);
 assert.equal((await post(path,{...data,reason:''},owner)).status,422);
 assert.equal((await post(path,await proposal({pot:'-1'}),owner)).status,422);
 const {html,confirmation}=await review(data);
 assert.match(html,/5 recorded · 0 counted · Adjustment -5/);
 assert.match(html,/2 recorded · 5 counted · Adjustment \+3/);
 assert.match(html,/3 recorded · 3 counted · Unchanged/);
 assert.deepEqual(snapshot(),original);
 assert.equal((await post(path,confirmation,staff)).status,403);
 assert.equal((await post('/admin/inventory/batch/receipt',confirmation,owner)).status,409);
 assert.equal((await post(path,{...confirmation,reviewed:''},owner)).status,422);
 db.prepare("INSERT INTO demo_holds VALUES('count-hold','[]','[]',100,?,'held')").run(Date.now()+600000);
 db.prepare("INSERT INTO demo_hold_lines VALUES('count-hold','pot',1)").run();
 assert.equal((await post(path,confirmation,owner)).status,409);
 assert.deepEqual(snapshot(),original);
 db.exec("UPDATE demo_holds SET status='released' WHERE request_key='count-hold'");
 db.exec("INSERT INTO orders VALUES('count-order','count-key','[]','INR',100,CURRENT_TIMESTAMP)");
 db.exec("INSERT INTO demo_stock_consumptions(order_id,sku,stock_revision,units) VALUES('count-order','mix',1,1)");
 assert.equal((await post(path,confirmation,owner)).status,409);
 assert.deepEqual(snapshot(),original);
 const fresh=(await review(await proposal({pot:0,basil:5,mix:2}))).confirmation;
 assert.equal((await post(path,fresh,owner)).status,200);
 assert.equal((await post(path,fresh,owner)).status,409);
 assert.deepEqual(snapshot().filter(r=>r.kind==='adjustment').map(r=>[r.sku,r.delta,r.balance]),[['basil',3,5],['pot',-5,0]]);
 const saved=snapshot();
 const noop=(await review(await proposal({basil:5,pot:0,mix:''}))).confirmation;
 assert.match(await (await post(path,noop,owner)).text(),/Adjustments recorded: 0. Unchanged counts: 2/);
 const stale=(await review(await proposal({basil:9,pot:1}))).confirmation;
 assert.equal((await post('/admin/pot/unpublish',{version:1},owner)).status,303);
 assert.equal((await post(path,stale,owner)).status,409);
 assert.deepEqual(snapshot(),saved);
});
