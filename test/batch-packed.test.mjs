import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';

test('staff can review and atomically mark a batch packed without dispatching or changing stock',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-batch-packed-')),dbPath=join(dir,'store.sqlite'),db=openDatabase(dbPath);
 const app=createApp({dbPath});
 await new Promise(r=>app.listen(0,'127.0.0.1',r));
 t.after(async()=>{await new Promise(r=>app.close(r));db.close();await rm(dir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+app.address().port;
 const get=(url,cookie='')=>fetch(base+url,{headers:{cookie}});
 const post=(url,fields,who={})=>{
  const body=new URLSearchParams({csrf:who.csrf??'',...fields});
  return fetch(base+url,{method:'POST',redirect:'manual',headers:{origin:base,cookie:who.cookie??''},body});
 };
 const login=async(name,role)=>{
  const response=await post('/admin/login',{code:issueTicket(db,name,role)});
  assert.equal(response.status,303);
  const cookie=response.headers.getSetCookie()[0].split(';')[0],html=await (await get('/admin',cookie)).text();
  return {cookie,csrf:html.match(/name="csrf" value="([^"]+)"/)[1]};
 };
 const owner=await login('batch-owner','owner'),staff=await login('batch-staff','staff');
 const make=(id,count,packing)=>{
  db.prepare("INSERT INTO orders(id,request_key,cart_json,currency,subtotal_minor) VALUES(?,?,'[]','INR',?)").run(id,randomUUID(),24900*count);
  db.prepare("INSERT INTO order_items VALUES(?,'pot','Test pot',?,24900)").run(id,count);
  if(packing)db.prepare("INSERT INTO order_progress VALUES(?,'packing',2)").run(id);
 };
 const a=randomUUID(),b=randomUUID(),c=randomUUID(),pending=randomUUID();
 make(a,2,true);make(b,1,true);make(c,3,true);make(pending,1,false);
 const state=id=>db.prepare('SELECT state FROM demo_order_states WHERE order_id=?').get(id).state;
 const path='/admin/orders/batch-packed';
 assert.equal((await get(path)).status,401);
 const chooser=await (await get(path,staff.cookie)).text();
 assert.ok(chooser.includes(a+':2')&&chooser.includes(b+':2')&&chooser.includes(c+':2'));
 assert.ok(!chooser.includes(pending+':1'));
 const batch=(orders,action='review',reviewed=false,user=staff)=>fetch(base+path,{method:'POST',
  headers:{origin:base,cookie:user.cookie??''},
  body:new URLSearchParams([['csrf',user.csrf??''],['action',action],...(reviewed?[['reviewed','on']]:[]),...orders.map(o=>['order',o])])});
 assert.equal((await batch([a+':2'], 'review',false,{})).status,401);
 assert.equal((await batch([a+':2'], 'review',false,{...staff,csrf:'wrong'})).status,403);
 assert.equal((await batch([a+':2',a+':2'])).status,422);
 assert.equal((await batch([a+':2',pending+':1'])).status,409);
 const selected=[a+':2',b+':2'];
 const preview=await batch(selected);
 assert.equal(preview.status,200);
 assert.match(await preview.text(),/I’ve packed the items for all selected orders/);
 assert.equal(db.prepare('SELECT count(*) n FROM order_progress_events').get().n,0);
 assert.equal((await batch(selected,'confirm')).status,422);
 assert.equal((await post('/admin/orders/'+b,{state:'packed',version:2},owner)).status,303);
 assert.equal((await batch(selected,'confirm',true)).status,409);
 assert.equal(state(a),'packing');
 const remaining=[a+':2',c+':2'];
 assert.equal((await batch(remaining)).status,200);
 const done=await batch(remaining,'confirm',true);
 assert.equal(done.status,200);
 assert.match(await done.text(),/2 order\(s\) marked Packed/);
 assert.deepEqual([a,b,c,pending].map(state),['packed','packed','packed','placed']);
 assert.equal((await batch(remaining,'confirm',true)).status,409);
 const events=db.prepare("SELECT state,actor FROM order_progress_events WHERE actor='batch-staff'").all();
 assert.equal(events.length,2);
 assert.ok(events.every(e=>e.state==='packed'));
 assert.equal(db.prepare('SELECT count(*) n FROM stock_movements').get().n,0);
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});

