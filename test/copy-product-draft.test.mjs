import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,openDatabase} from '../src/server.mjs';
import {editCancellationRule,skuCancellationRule} from '../src/product-cancellation.mjs';
import {issueTicket} from '../src/access.mjs';

test('copy one catalogue product into a separate revision-checked private draft',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-copy-')),dbPath=join(dir,'store.sqlite'),db=openDatabase(dbPath);
 const app=createApp({dbPath});
 await new Promise(r=>app.listen(0,'127.0.0.1',r));
 t.after(async()=>{await new Promise(r=>app.close(r));db.close();await rm(dir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+app.address().port;
 const get=(path,cookie='')=>fetch(base+path,{headers:{cookie}});
 const post=(path,fields,user={})=>fetch(base+path,{method:'POST',redirect:'manual',
  headers:{origin:base,cookie:user.cookie??''},body:new URLSearchParams({csrf:user.csrf??'',...fields})});
 const login=async(name,role)=>{
  const r=await post('/admin/login',{code:issueTicket(db,name,role)});
  assert.equal(r.status,303);
  const cookie=r.headers.get('set-cookie').split(';')[0];
  const csrf=(await (await get('/admin',cookie)).text()).match(/name="csrf" value="([^"]+)"/)[1];
  return {cookie,csrf,name,role};
 };
 const owner=await login('copy-owner','owner'),staff=await login('copy-staff','staff');
 const path='/admin/copy-listing/pot',from='/admin/pot';
 const rule=editCancellationRule(db,owner,null,'new',new URLSearchParams({title:'Example packaging rule',window_minutes:30}));
 editCancellationRule(db,owner,String(rule),'publish',new URLSearchParams({version:1,reviewed:'on'}));
 const source={sku:'pot',type:'pots',name:'Private pot revision',pack:'Set of two',note:'Soft edges',price:79900,shipping:'fragile',weight:850,cancellation_rule:rule};
 assert.equal((await post(from+'/edit',{...source,version:1},staff)).status,303);
 assert.equal((await post(from+'/care-profile',{version:2,light:'mixed',water:'Demonstration watering notes'},staff)).status,303);
 assert.equal((await post('/admin/inventory/pot',{revision:0,kind:'opening',units:13,reason:'Source stock'},owner)).status,303);
 assert.equal((await get(path)).status,401);
 const original=await (await get(path,staff.cookie)).text();
 assert.match(original,/Private pot revision/);
 assert.match(original,/Example packaging rule/);
 assert.match(original,/Demonstration watering notes/);
 assert.match(original,/Copy one product variant/);
 const duplicate={sku:'pot-sample-copy',name:'New example planter',version:3,rule_version:1};
 assert.equal((await post(path,duplicate,{...staff,csrf:'wrong'})).status,403);
 assert.equal((await post(path,{...duplicate,version:2},staff)).status,409);
 assert.equal((await post(path,{...duplicate,rule_version:2},staff)).status,409);
 assert.equal((await post(path,{...duplicate,sku:'basil'},staff)).status,409);
 const create=await post(path,duplicate,staff);
 assert.equal(create.status,303);
 assert.equal(create.headers.get('location'),'/admin/listing/pot-sample-copy');
 assert.equal((await post(path,duplicate,staff)).status,409);
 assert.equal((await get('/products/pot-sample-copy')).status,404);
 const draft=db.prepare("SELECT * FROM products WHERE id='pot-sample-copy'").get();
 assert.equal(draft.name,'New example planter');
 assert.equal(draft.price_minor,79900);
 assert.equal(draft.parcel_g,850);
 assert.equal(draft.shipping,'fragile');
 assert.equal(skuCancellationRule(db,draft.id,true).title,'Example packaging rule');
 assert.equal(skuCancellationRule(db,draft.id),null);
 assert.equal(db.prepare('SELECT count(*) n FROM products WHERE listing_id=?').get(draft.id).n,1);
 for(const [table,column] of [['stock_movements','sku'],['product_photos','sku'],['product_search_settings','sku'],['order_items','product_id']])
  assert.equal(db.prepare('SELECT count(*) n FROM '+table+' WHERE '+column+'=?').get(draft.id).n,0);
 assert.match(await (await get('/admin/preview/pot-sample-copy',staff.cookie)).text(),/Demonstration watering notes/);
 assert.doesNotMatch(await (await get('/products/pot')).text(),/Private pot revision|Demonstration watering notes/);
 assert.equal((await post('/admin/pot-sample-copy/publish',{version:1},staff)).status,403);
 assert.equal((await post('/admin/pot-sample-copy/publish',{version:1},owner)).status,303);
 assert.match(await (await get('/products/pot-sample-copy')).text(),/New example planter/);
 assert.equal(db.prepare("SELECT version FROM listings WHERE id='pot'").get().version,3);
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});

