import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';
import {deliveryLines} from '../src/delivery.mjs';

test('owner reviews measured parcel weights and saves drafts atomically without changing checkout',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-parcel-batch-')),dbPath=join(dir,'store.sqlite'),db=openDatabase(dbPath);
 let time=Date.now();
 const app=createApp({dbPath,now:()=>time});
 await new Promise(r=>app.listen(0,'127.0.0.1',r));
 t.after(async()=>{await new Promise(r=>app.close(r));db.close();await rm(dir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+app.address().port;
 const get=(path,user={})=>fetch(base+path,{headers:{cookie:user.cookie??''}});
 const post=(path,data,user={})=>fetch(base+path,{method:'POST',redirect:'manual',headers:{origin:base,cookie:user.cookie??''},
  body:new URLSearchParams({csrf:user.csrf??'',...data})});
 const login=async(name,role)=>{
  const r=await post('/admin/login',{code:issueTicket(db,name,role)});
  assert.equal(r.status,303);
  const cookie=r.headers.getSetCookie()[0].split(';')[0];
  const csrf=(await (await get('/admin',{cookie})).text()).match(/name="csrf" value="([^"]+)"/)[1];
  return {cookie,csrf};
 };
 const owner=await login('weight-owner','owner'),staff=await login('weight-editor','staff'),other=await login('weight-owner','owner');
 const parent='/admin/catalogue-setup/parcel-weights',batch=parent+'/batch';
 assert.equal((await get(batch)).status,401);
 assert.equal((await get(batch,staff)).status,403);
 assert.equal((await post(batch,{action:'review'},staff)).status,403);
 assert.match(await (await get(parent,owner)).text(),/Enter missing weights in batches/);
 const edit={type:'pots',pack:'One packed pot',price:32000,shipping:'fragile'};
 assert.equal((await post('/admin/pot/variant',{...edit,version:1,sku:'pot-second',name:'Second pot'},staff)).status,303);
 assert.equal((await post('/admin/pot/publish',{version:2},owner)).status,303);
 const candidates=await get(batch+'?q=pot',owner);
 assert.match(candidates.headers.get('cache-control'),/no-store/);
 assert.match(candidates.headers.get('x-robots-tag'),/noindex/);
 const candidatesHtml=await candidates.text();
 assert.match(candidatesHtml,/name="grams:pot:3"/);
 assert.match(candidatesHtml,/name="grams:pot-second:3"/);
 assert.doesNotMatch(candidatesHtml,/grams:basil/);
 const intended={'grams:pot:3':'610','grams:pot-second:3':'820','grams:basil:1':''};
 const revision=()=>db.prepare("SELECT version FROM listings WHERE id='pot'").get().version;
 const entries=()=>db.prepare("SELECT sku,version FROM audit WHERE action='batch-parcel-weight' ORDER BY sku").all()
  .map(x=>[x.sku,x.version]);
 const published=()=>deliveryLines(db,[{id:'pot',quantity:1},{id:'pot-second',quantity:1}]);
 const before=published();
 const review=async(data=intended)=>{
  const res=await post(batch,{action:'review',...data},owner);
  assert.equal(res.status,200,await res.clone().text());
  const html=await res.text();
  assert.match(html,/No changes have been saved/);
  return html.match(/name="review" value="([^"]+)"/)[1];
 };
 const confirm=(token,user=owner,reviewed='on')=>post(batch,{action:'confirm',review:token,reviewed},user);
 for(const invalid of ['0','1.5','1000001']){
  assert.equal((await post(batch,{action:'review','grams:pot:3':invalid},owner)).status,422);
 }
 assert.equal((await post(batch,{action:'review','grams:pot:3':''},owner)).status,422);
 const expiring=await review();
 assert.deepEqual(entries(),[]);
 assert.equal(revision(),3);
 assert.equal((await confirm(expiring,other)).status,409);
 assert.equal((await confirm(expiring.slice(0,-1)+(expiring.endsWith('0')?'1':'0'))).status,409);
 assert.equal((await confirm(expiring,owner,'')).status,422);
 time+=600001;
 const expired=await confirm(expiring);
 assert.equal(expired.status,409);
 assert.match(await expired.text(),/parcel weight review expired/);
 const stale=await review({...intended,'grams:basil:1':'95'});
 assert.equal((await post('/admin/basil/care-profile',{version:1,light:'sun'},staff)).status,303);
 const rejected=await confirm(stale);
 assert.equal(rejected.status,409);
 assert.deepEqual(entries(),[]);
 assert.equal(revision(),3);
 assert.deepEqual(published(),before);
 const fresh=await review(),saved=await confirm(fresh);
 assert.equal(saved.status,200);
 assert.match(await saved.text(),/Saved 2 parcel weight\(s\) to listing drafts/);
 assert.equal(revision(),4);
 assert.deepEqual(entries(),[['pot',4],['pot-second',4]]);
 assert.deepEqual(published(),before);
 assert.equal((await confirm(fresh)).status,409);
 assert.match(await (await get(parent+'?q=pot',owner)).text(),/820 g saved in draft/);
 assert.doesNotMatch(await (await get(batch+'?q=pot',owner)).text(),/grams:pot/);
 assert.equal((await post('/admin/pot/publish',{version:4},owner)).status,303);
 assert.deepEqual(published().map(l=>l.weightG),[610,820]);
 assert.deepEqual(published().map(({id,unitMinor,shipping})=>[id,unitMinor,shipping]),
   before.map(({id,unitMinor,shipping})=>[id,unitMinor,shipping]));
 assert.equal(db.prepare('SELECT count(*) AS n FROM orders').get().n,0);
});
