import {checkCatalogueBackup} from '../public/catalogue-backup-format.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createHistoricalFixtureApp as createApp} from '../test-support/historical-order-fixtures.mjs';
import {openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';
import {exportCatalogue} from '../src/catalogue-backup.mjs';

test('authenticated owner download includes private and public catalogue snapshots, not orders or sign-in data',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-backup-')),dbPath=join(dir,'demo.sqlite');
 const db=openDatabase(dbPath),server=createApp({dbPath,now:()=>Date.parse('2026-12-11T12:00:00Z'),customerOtpEnabled:false});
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
 const owner=await login('backup-owner','owner'),staff=await login('backup-staff','staff'),page='/admin/catalogue-backup',file=page+'/download';
 assert.equal((await get(page)).status,401);
 assert.equal((await get(page,staff)).status,403);
 const current=page+'/current-skus';
 assert.equal((await get(current)).status,401);
 assert.equal((await get(current,staff)).status,403);
 assert.deepEqual(Object.keys(await (await get(current,owner)).json()),['skus']);
 assert.match(await read(page,owner),/Checking the file here keeps it in your browser/);
 assert.match(await read(page,owner),/not a full database backup/);
 assert.doesNotMatch(await read('/admin',staff),/href="\/admin\/catalogue-backup"/);
 assert.equal((await get(file,owner)).status,404);
 assert.equal((await post(file,{})).status,401);
 assert.equal((await post(file,{},staff)).status,403);
 assert.equal((await post(file,{},{...owner,csrf:'no'})).status,403);
 assert.equal((await post('/admin/inventory/pot',{revision:0,kind:'opening',units:3,reason:'Internal count note'},owner)).status,303);
 assert.equal((await post('/admin/inventory/mix',{revision:0,kind:'opening',units:0,reason:'Never export this note'},owner)).status,303);
 const items=[{id:'pot',quantity:1}],key=randomUUID();
 const sampleOrder=(path,key)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':key},
   body:JSON.stringify({items,pin:'000000'})});
 assert.equal((await sampleOrder('/api/demo-holds',key)).status,201);
 const orderResponse=await sampleOrder('/api/demo-orders',key);
 assert.equal(orderResponse.status,201);
 const order=await orderResponse.json();
 assert.equal((await sampleOrder('/api/demo-holds',randomUUID())).status,201);

 assert.equal((await post('/admin/pot/edit',{version:1,type:'pots',care:'Draft advice',sku:'pot',name:'Draft pot',pack:'Draft pack',
   price:28900,note:'',shipping:'bulky',weight:950},owner)).status,303);
 assert.equal((await post('/admin/pot/care-profile',{version:2,light:'sun',water:'Draft watering text'},owner)).status,303);
 assert.equal((await post('/admin/pot/product-seo',{version:3,sku:'pot',seo_title:'Draft search title'},owner)).status,303);
 assert.equal((await post('/admin/trowel/unpublish',{version:1},owner)).status,303);

 const res=await post(file,{},owner);
 assert.equal(res.status,200);
 assert.equal(res.headers.get('cache-control'),'no-store');
 assert.equal(res.headers.get('x-robots-tag'),'noindex, nofollow');
 assert.equal(res.headers.get('content-disposition'),'attachment; filename="hari-house-catalogue-backup-2026-12-11.json"');
 const raw=await res.text();
 const verified=checkCatalogueBackup(raw);
 assert.equal(verified.trackedCount,2);
 assert.equal(verified.retiredCount,1);
 const data=JSON.parse(raw);
 assert.equal(data.format,'hari-house-catalogue-backup');
 assert.equal(data.version,1);
 assert.equal(data.currency,'INR');
 assert.deepEqual(data.listings.find(r=>r.id==='trowel').retired,1);
 assert.equal(data.workingVariants.find(r=>r.id==='pot').price_minor,28900);
 assert.equal(data.workingVariants.find(r=>r.id==='pot').shipping,'bulky');
 assert.equal(data.publishedVariants.find(r=>r.id==='pot').price_minor,24900);
 assert.equal(data.publishedVariants.find(r=>r.id==='pot').shipping,'standard');
 assert.equal(data.publishedVariants.some(r=>r.id==='trowel'),false);
 assert.deepEqual(data.growingRequirements.find(r=>r.listingId==='pot'),{
   listingId:'pot',draft:{light:'sun',water:'Draft watering text',placement:'',space:''},published:null
 });
 assert.equal(data.searchSettings.find(r=>r.sku==='pot').draft_title,'Draft search title');
 assert.equal(data.onHand.find(r=>r.sku==='pot').units,2);
 assert.equal(data.onHand.find(r=>r.sku==='mix').units,0);
 assert.equal(data.onHand.find(r=>r.sku==='basil').units,null);
 for(const privateValue of [order.id,key,order.trackingPath,'000000','backup-owner','backup-staff','Internal count note','Never export this note',owner.csrf])
  assert.equal(raw.includes(privateValue),false);
 assert.deepEqual(db.prepare('SELECT actor FROM audit WHERE action=?').all('catalogue-backup-download').map(r=>r.actor),['backup-owner']);
});

test('oversized catalogue backup is rejected before writing an audit record',()=>{
 const db=openDatabase(':memory:');
 try{
  db.exec("WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<3001) INSERT INTO listings(id,type,status) SELECT 'draft-'||i,'seeds','draft' FROM n");
  assert.throws(()=>exportCatalogue(db,{name:'test',role:'owner'},Date.now()),{status:413});
  assert.equal(db.prepare('SELECT count(*) AS n FROM audit').get().n,0);
 }finally{db.close();}
});
