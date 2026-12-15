import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createHistoricalFixtureApp as createApp} from '../test-support/historical-order-fixtures.mjs';
import {openDatabase} from '../src/server.mjs';
import {DatabaseSync} from 'node:sqlite';
import {migrateDelivery} from '../src/delivery.mjs';
import {issueTicket} from '../src/access.mjs';

test('draft and published PIN rules, mixed basket, and checkout terms',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-delivery-'));
 const path=join(dir,'store.sqlite'); const db=openDatabase(path);
 const server=createApp({dbPath:path});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));db.close();await rm(dir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+server.address().port;
 const post=(path,form,cookie='')=>fetch(base+path,{method:'POST',redirect:'manual',
  headers:{origin:base,cookie},body:form instanceof URLSearchParams?form:new URLSearchParams(form)});
 async function login(name,role){
  const r=await post('/admin/login',{code:issueTicket(db,name,role)});
  assert.equal(r.status,303);
  const cookie=r.headers.get('set-cookie').split(';')[0];
  const page=await (await fetch(base+'/admin',{headers:{cookie}})).text();
  return {cookie,csrf:page.match(/name="csrf" value="([^"]+)"/)[1]};
 }
 const owner=await login('owner-demo','owner');
 const staff=await login('staff-demo','staff');
 const set=(kind,fields,u=owner)=>{
  const body=new URLSearchParams({csrf:u.csrf,...fields});
  if(kind==='save'){body.append('class','standard');body.append('class','fragile');}
  return post('/admin/delivery-'+kind,body,u.cookie);
 };
 const reviewPage=async(user=owner)=>fetch(base+'/admin/delivery-review',{headers:{cookie:user.cookie}});
 const review=async()=>{
  const response=await reviewPage();assert.equal(response.status,200);
  const html=await response.text();
  return {html,proof:html.match(/name="review" value="([^"]+)"/)?.[1]};
 };
 assert.equal((await reviewPage(staff)).status,403);
 assert.equal((await review()).proof,undefined);
 for(const route of ['/admin/delivery-history','/admin/delivery-history?revision=1']){
  assert.equal((await fetch(base+route)).status,401);
  assert.equal((await fetch(base+route,{headers:{cookie:staff.cookie}})).status,403);
 }
 assert.equal((await set('restore',{confirm:'on'},staff)).status,403);
 const cart=(extra=[])=>[{id:'pot',quantity:1},{id:'basil',quantity:1},...extra];
 const req=(endpoint,items,pin='000000',key=randomUUID())=>fetch(base+endpoint,{method:'POST',
  headers:{'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify({pin,items})});
 await t.test('both pickers retain the basket across bounded published SKU searches',async()=>{
  const ids=Array.from({length:115},(_,i)=>'picker-'+String(i).padStart(3,'0'));
  for(const id of ids){
   db.prepare("INSERT INTO listings(id,type,status,version) VALUES(?,'seeds','active',1)").run(id);
   db.prepare(`INSERT INTO products(id,name,category,price_minor,details,art,tone,ink,listing_id,shipping)
    SELECT ?,?,category,price_minor,details,art,tone,ink,?,shipping FROM products WHERE id='basil'`).run(id,'ZZ '+id,id);
  }
  const privateId=ids.at(-1),late=ids.at(-2);
  db.prepare("UPDATE listings SET status='draft' WHERE id=?").run(privateId);
  const version=()=>db.prepare('PRAGMA data_version').get().data_version;
  const before=version();
  for(const [search,quote,user] of [['search','test',staff],['preview-setup','compare',owner]]){
   const edit={version:1,prefix:'000000',label:'Pilot unsaved',fee:7900,max:'',class:'standard'};
   const basket={...edit,pin:'000000','q-basil':2};
   const page=async fields=>{
    const response=await set(search,fields,user);assert.equal(response.status,200);return response.text();
   };
   const initial=await page(basket);
   assert.ok(!initial.includes('name="q-'+late+'"'));
   const result=await page({...basket,search:late});
   assert.ok(result.includes('name="q-'+late+'"'));
   assert.match(result,/name="q-basil"[^>]*value="2"/);
   const both={...basket,['q-'+late]:1};
   const noMatch=await page({...both,search:privateId});
   assert.match(noMatch,/No additional matches/);
   assert.ok(!noMatch.includes('name="q-'+privateId+'"'));
   assert.equal(noMatch.split('name="q-'+late+'"').length,2);
   assert.match(noMatch,/name="pin"[^>]*value="000000"/);
   if(user===owner)assert.match(noMatch,/name="fee"[^>]*value="7900"/);
   const recovery=await page({...both,search:'ZZ picker'});
   assert.match(recovery,/Showing 20 matches/);
   const quoted=await set(quote,both,user);assert.equal(quoted.status,200);
   const html=await quoted.text();
   assert.ok(html.includes('ZZ '+late+'</strong> × 1'));assert.match(html,/Sweet Basil Seeds<\/strong> × 2/);
   assert.match(html,user===owner?/₹346\.00/:/₹316\.00/);
   const duplicate=new URLSearchParams({...both,csrf:user.csrf});duplicate.append('q-basil','0');
   assert.equal((await post('/admin/delivery-'+search,duplicate,user.cookie)).status,422);
   const overCap=Object.fromEntries(ids.slice(0,13).map(id=>['q-'+id,1]));
   assert.equal((await set(search,{...basket,...overCap},user)).status,422);
  }
  assert.equal((await set('preview-setup',{version:0})).status,409);
  assert.equal((await set('search',{csrf:'invalid'},staff)).status,403);
  assert.equal(version(),before);
 });
 assert.equal((await fetch(base+'/admin/delivery')).status,401);
 const fields={version:'1',prefix:'000000',label:'Sample locality',fee:'5900',max:''};
 for(const action of ['preview-setup','compare','review-search','review-compare','save'])assert.equal((await set(action,fields,staff)).status,403);
 assert.equal((await set('save',{...fields,prefix:'110001'})).status,422);
 assert.equal((await set('save',fields)).status,303);
 assert.equal((await set('save',fields)).status,409);
 const draft=await set('test',{version:'2',pin:'000000','q-pot':1,'q-basil':1},staff);
 assert.equal(draft.status,200);
 assert.match(await draft.text(),/₹397\.00/);
 const pub=await (await req('/api/demo-delivery',cart())).json();
 assert.deepEqual([pub.subtotalMinor,pub.shippingMinor,pub.totalMinor],[33800,4900,38700]);
 assert.equal((await req('/api/demo-delivery',cart(),'110001')).status,422);
 const nozone=await (await req('/api/demo-delivery',cart(),'099999')).json();
 assert.equal(nozone.allEligible,false);
 const tree={sku:'tree-demo',name:'Demo tree',type:'sapling',pack:'1 plant',price:'10000',weight:'200',shipping:'live-plant'};
 const submitted=await post('/admin/create',{...tree,csrf:staff.csrf},staff.cookie);
 assert.equal(submitted.status,303);
 assert.equal((await post('/admin/tree-demo/publish',{version:1,csrf:owner.csrf},owner.cookie)).status,303);
 const orderKey=randomUUID();
 const hold=()=>req('/api/demo-holds',cart(),'000000',orderKey);
 const confirm=(pin='000000')=>req('/api/demo-orders',cart(),pin,orderKey);
 const mixed=cart([{id:'tree-demo',quantity:1}]);
 const mq=await (await req('/api/demo-delivery',mixed)).json();
 assert.equal(mq.allEligible,false);
 assert.equal(mq.lines.find(l=>l.id==='tree-demo').eligible,false);
 assert.equal(mq.totalMinor,38700);
 assert.equal((await req('/api/demo-holds',mixed)).status,409);
 assert.equal((await confirm()).status,409);
 assert.equal((await hold()).status,201);
 assert.equal((await set('publish',{version:'2'},staff)).status,403);
 const current=await review();
 assert.match(current.html,/Edited · 000000/);assert.match(current.html,/₹49.00/);assert.match(current.html,/₹59.00/);
 assert.equal((await set('publish',{version:'2',confirm:'on'})).status,409);
 assert.equal((await set('publish',{version:'2',review:current.proof})).status,409);
 const other=await login('owner-demo','owner');
 assert.equal((await set('publish',{version:'2',confirm:'on',review:current.proof},other)).status,409);
 assert.equal((await set('publish',{version:'2',confirm:'on',review:current.proof})).status,303);
 assert.equal((await confirm()).status,409);
 const k=randomUUID();
 const a=await req('/api/demo-holds',cart(),'000000',k);
 assert.equal((await a.json()).totalMinor,39700);
 const changed=await req('/api/demo-orders',cart(),'099999',k);
 assert.equal(changed.status,409);
 const complete=await req('/api/demo-orders',cart(),'000000',k);
 assert.equal(complete.status,201);
 const receipt=await complete.json();
 assert.equal(receipt.shippingMinor,5900);
 assert.equal((await set('save',{...fields,version:'3',prefix:'00',fee:'2000'})).status,303);
 const added=await review();assert.match(added.html,/Added · 00</);
 const snapshot=await fetch(base+'/admin/delivery-history?revision=1',{headers:{cookie:owner.cookie}});
 const restoreProof=(await snapshot.text()).match(/name="review" value="([^"]+)"/)[1];
 assert.equal((await set('restore',{confirm:'on',review:restoreProof},other)).status,409);
 assert.equal((await set('publish',{version:'4',confirm:'on',review:added.proof})).status,303);
 const retry=await req('/api/demo-orders',cart(),'000000',k);
 assert.equal(retry.status,200);
 assert.deepEqual(await retry.json(),receipt);
 const fallback=await (await req('/api/demo-delivery',cart(),'000001')).json();
 assert.equal(fallback.shippingMinor,2000);
 assert.equal((await (await req('/api/demo-delivery',cart())).json()).shippingMinor,5900);
 const stage=await post('/admin/tree-demo/edit',{...tree,version:2,shipping:'standard',csrf:staff.csrf},staff.cookie);
 assert.equal(stage.status,303);
 assert.equal((await (await req('/api/demo-delivery',mixed)).json()).allEligible,false);
 assert.equal((await post('/admin/tree-demo/publish',{version:3,csrf:owner.csrf},owner.cookie)).status,303);
 assert.equal((await (await req('/api/demo-delivery',mixed)).json()).allEligible,true);
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
 assert.equal((await set('delete',{version:5,prefix:'00'})).status,303);
 const removed=await review();assert.match(removed.html,/Removed · 00</);
 assert.equal((await set('delete',{version:6,prefix:'000000'})).status,303);
 const stale=await set('publish',{version:7,confirm:'on',review:removed.proof});
 assert.equal(stale.status,409);assert.match(await stale.text(),/Review the current delivery changes/);
 const before=db.prepare('PRAGMA data_version').get().data_version;
 const empty=await review();
 assert.match(empty.html,/empty ruleset disables demo delivery for every test PIN/);
 assert.equal(db.prepare('PRAGMA data_version').get().data_version,before);
 assert.equal((await set('publish',{version:7,confirm:'on',review:empty.proof})).status,303);
 assert.equal((await (await req('/api/demo-delivery',cart())).json()).allEligible,false);
});

test('legacy delivery history starts at the existing published revision and preserves pending edits',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec('CREATE TABLE delivery_rules (id INTEGER PRIMARY KEY,version INTEGER,published_version INTEGER,draft TEXT,published TEXT)');
  const published=JSON.stringify([{prefix:'00',label:'Legacy sample',feeMinor:1234,classes:['standard'],maxG:900}]);
  db.prepare('INSERT INTO delivery_rules VALUES(1,12,9,?,?)').run('[]',published);
  migrateDelivery(db);migrateDelivery(db);
  const rows=db.prepare('SELECT * FROM delivery_rule_history').all();
  assert.equal(rows.length,1);assert.deepEqual({...rows[0]},{revision:9,rules:published,baseline:1});
  assert.equal(db.prepare('SELECT draft FROM delivery_rules').get().draft,'[]');
 }finally{db.close();}
});
