import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';

test('owners manage reusable support replies, staff can copy them, and saved changes do not post or rewrite a reply',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-support-replies-')),dbPath=join(dir,'store.sqlite'),db=openDatabase(dbPath);
 const app=createApp({dbPath});
 await new Promise(r=>app.listen(0,'127.0.0.1',r));
 t.after(async()=>{await new Promise(r=>app.close(r));db.close();await rm(dir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+app.address().port;
 const get=(path,cookie='')=>fetch(base+path,{headers:{cookie}});
 const post=(path,data,user={})=>fetch(base+path,{method:'POST',redirect:'manual',headers:{origin:base,cookie:user.cookie??''},
  body:new URLSearchParams({csrf:user.csrf??'',...data})});
 const login=async(name,role)=>{
  const r=await post('/admin/login',{code:issueTicket(db,name,role)});
  assert.equal(r.status,303);
  const cookie=r.headers.getSetCookie()[0].split(';')[0];
  const home=await (await get('/admin',cookie)).text();
  return {cookie,csrf:home.match(/name="csrf" value="([^"]+)"/)[1]};
 };
 const owner=await login('reply-owner','owner'),staff=await login('reply-staff','staff');
 const order=randomUUID(),ticket=randomUUID();
 db.prepare("INSERT INTO orders(id,request_key,cart_json,currency,subtotal_minor) VALUES(?,?,'[]','INR',24900)").run(order,randomUUID());
 db.prepare("INSERT INTO order_items VALUES(?,'pot','Test pot',1,24900)").run(order);
 db.prepare("INSERT INTO support_cases(id,order_id,sku,request_key,reason,quantity,message,state,version) VALUES(?,?,'pot',?,'care',1,'Test problem','in_review',1)")
  .run(ticket,order,randomUUID());
 const library='/admin/support-replies',casePath='/admin/support/'+ticket;
 const draft={title:'Care reply <sample>',body:'Check the pot first.\nThen share the next step.'};
 assert.equal((await get(library)).status,401);
 assert.equal((await post(library+'/create',draft,staff)).status,403);
 assert.equal((await post(library+'/create',{...draft,body:'x'.repeat(501)},owner)).status,422);
 const created=await post(library+'/create',draft,owner);
 assert.equal(created.status,303);
 const record=created.headers.get('location');
 const staffRead=await get(record,staff.cookie);
 assert.equal(staffRead.status,200);
 assert.match(await staffRead.text(),/Care reply &lt;sample&gt;/);
 const caseHtml=await (await get(casePath,staff.cookie)).text();
 assert.match(caseHtml,/Copy to reply draft/);
 assert.match(caseHtml,/data-reply="Check the pot first/);
 assert.equal(db.prepare('SELECT count(*) n FROM support_events').get().n,0);
 assert.equal((await post(casePath,{version:1,action:'reply',reply:'A personalized reply for this case',note:'Private note'},staff)).status,303);
 assert.equal((await post(record+'/save',{revision:1,title:'Updated reply',body:'A new reusable draft'},owner)).status,303);
 assert.equal((await post(record+'/archive',{revision:1},owner)).status,409);
 assert.equal(db.prepare('SELECT reply FROM support_events WHERE case_id=?').get(ticket).reply,'A personalized reply for this case');
 assert.equal((await post(record+'/archive',{revision:2},owner)).status,303);
 assert.equal((await get(record,staff.cookie)).status,404);
 assert.doesNotMatch(await (await get(casePath,staff.cookie)).text(),/A new reusable draft|Copy to reply draft/);
 assert.equal((await post(record+'/restore',{revision:3},owner)).status,303);
 assert.match(await (await get(casePath,staff.cookie)).text(),/A new reusable draft/);
 assert.equal(db.prepare('SELECT count(*) n FROM support_events').get().n,1);
});

