import {get as httpGet} from 'node:http';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createHistoricalFixtureApp as createApp} from '../test-support/historical-order-fixtures.mjs';
import {openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';

test('private drafts, operator boundaries, variant publishing and historical prices',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'hari-admin-'));
  const path=join(dir,'store.sqlite');
  const db=openDatabase(path);
  const server=createApp({dbPath:path});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));db.close();await rm(dir,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+server.address().port;
  const get=(route,cookie='')=>fetch(base+route,{headers:{cookie}});
  const post=(route,fields,cookie='',origin=base)=>fetch(base+route,{method:'POST',redirect:'manual',
    headers:{cookie,origin},body:new URLSearchParams(fields)});
  async function login(name,role){
    const code=issueTicket(db,name,role);
    const res=await post('/admin/login',{code});
    assert.equal(res.status,303);
    assert.equal((await post('/admin/login',{code})).status,401);
    const header=res.headers.get('set-cookie');
    for(const flag of ['Secure','HttpOnly','SameSite=Strict'])assert.ok(header.includes(flag));
    const cookie=header.split(';')[0];
    const html=await (await get('/admin',cookie)).text();
    return {cookie,csrf:html.match(/name="csrf" value="([^"]+)"/)[1]};
  }
  const order=(id,key=randomUUID())=>fetch(base+'/api/demo-orders',{method:'POST',
    headers:{'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify({items:[{id,quantity:1}]})});
  assert.equal((await get('/admin')).status,401);
  assert.throws(()=>issueTicket(db,'editor','staff'));
  const remoteHostStatus=await new Promise((resolve,reject)=>httpGet(base+'/admin/login',{headers:{host:'shop.example'}},res=>{res.resume();resolve(res.statusCode);}).on('error',reject));
  assert.equal(remoteHostStatus,404);
  const publicRows=await (await get('/api/products')).json();
  assert.ok(publicRows.every(row=>!('parcel_g' in row)&&!('shipping' in row)));
  const owner=await login('operator','owner');
  const staff=await login('editor','staff');
  const stockPath='/admin/inventory/pot';
  const opening={kind:'opening',units:'0',revision:'0',reason:'Synthetic shelf count'};
  assert.equal((await get('/admin/inventory')).status,401);
  assert.equal((await get(stockPath,staff.cookie)).status,200);
  assert.equal((await post(stockPath,{...opening,csrf:staff.csrf},staff.cookie)).status,403);
  assert.equal((await post(stockPath,{...opening,csrf:''},owner.cookie)).status,403);
  assert.doesNotMatch(await (await get('/products/pot')).text(),/Sample inventory count/);
  assert.equal((await post(stockPath,{...opening,csrf:owner.csrf},owner.cookie)).status,303);
  assert.match(await (await get('/products/pot')).text(),/Sample inventory count: 0 units/);
  const receipt={...opening,kind:'receipt',revision:'1',units:'3',csrf:owner.csrf};
  const concurrent=await Promise.all([post(stockPath,receipt,owner.cookie),post(stockPath,receipt,owner.cookie)]);
  assert.deepEqual(concurrent.map(r=>r.status).sort(),[303,409]);
  const potKey=randomUUID();
  assert.equal((await fetch(base+'/api/demo-holds',{method:'POST',
    headers:{'Content-Type':'application/json','Idempotency-Key':potKey},body:JSON.stringify({items:[{id:'pot',quantity:1}]})})).status,201);
  assert.equal((await order('pot',potKey)).status,201);
  assert.match(await (await get(stockPath,staff.cookie)).text(),/Low stock · 2 units/);
  const item={sku:'garden-kit',name:'Sample kit',type:'kit',pack:'1 kit',care:'Sample notes',price:'12345',weight:'600',shipping:'standard',csrf:staff.csrf};
  assert.equal((await post('/admin/create',item)).status,401);
  assert.equal((await post('/admin/create',{...item,csrf:''},staff.cookie)).status,403);
  assert.equal((await post('/admin/create',item,staff.cookie,'https://example.invalid')).status,403);
  for(const changes of [{price:'1.25'},{weight:'-2'},{type:'other'},{sku:'Bad SKU'},{shipping:'unknown'}]){
    assert.equal((await post('/admin/create',{...item,...changes},staff.cookie)).status,422);
  }
  assert.equal((await post('/admin/create',item,staff.cookie)).status,303);
  assert.equal((await post('/admin/create',item,staff.cookie)).status,409);
  const preview='/admin/preview/garden-kit';
  assert.equal((await get(preview)).status,401);
  const privateView=await get(preview,staff.cookie);
  assert.equal(privateView.headers.get('x-robots-tag'),'noindex, nofollow');
  assert.match(await privateView.text(),/Sample notes/);
  const listed=async()=> (await (await get('/api/products')).json()).map(p=>p.id);
  assert.equal((await listed()).includes(item.sku),false);
  assert.equal((await get('/products/garden-kit')).status,404);
  assert.equal((await order('garden-kit')).status,404);
  const apply=(action,data,user=staff)=>post('/admin/garden-kit/'+action,{...data,csrf:user.csrf},user.cookie);
  const variant={...item,sku:'kit-two',name:'Double kit',pack:'2 kits',price:'23456',version:'1'};
  assert.equal((await apply('variant',variant)).status,303);
  assert.equal((await apply('edit',{...item,version:'1'})).status,409);
  assert.equal((await apply('edit',{...item,version:'2',price:'12445'})).status,303);
  assert.equal((await apply('publish',{version:3})).status,403);
  assert.equal((await apply('publish',{version:3},owner)).status,303);

  const html=await (await get('/products/garden-kit')).text();
  assert.match(html,/href="\/products\/kit-two"/);
  assert.ok((await listed()).includes('kit-two'));
  const key=randomUUID();
  const created=await order('kit-two',key);
  assert.equal(created.status,201);
  assert.equal((await created.json()).subtotalMinor,23456);
  assert.equal((await apply('edit',{...variant,price:'34050',name:'Revised kit',version:4})).status,303);
  assert.equal((await apply('variant',{...variant,sku:'kit-three',version:5})).status,303);
  assert.equal((await get('/products/kit-three')).status,404);
  assert.ok(!(await listed()).includes('kit-three'));
  assert.doesNotMatch(await (await get('/products/kit-two')).text(),/Revised kit|kit-three/);
  assert.match(await (await get('/admin/preview/kit-two',staff.cookie)).text(),/Revised kit/);
  assert.equal((await get('/admin/preview/kit-two')).status,401);
  assert.match(await (await get('/admin',owner.cookie)).text(),/Public v4 · unpublished changes v6/);
  assert.equal((await apply('publish',{version:5},owner)).status,409);
  assert.equal((await apply('publish',{version:6},staff)).status,403);
  // A bad persisted working variant must not partially publish the other variants.
  db.prepare("UPDATE products SET shipping='invalid' WHERE id='kit-three'").run();
  assert.equal((await apply('publish',{version:6},owner)).status,422);
  const oldPrice=await order('kit-two');
  assert.equal((await oldPrice.json()).subtotalMinor,23456);
  assert.equal((await get('/products/kit-three')).status,404);
  assert.equal((await apply('edit',{...variant,sku:'kit-three',version:6})).status,303);
  assert.equal((await apply('publish',{version:7},owner)).status,303);
  assert.match(await (await get('/products/kit-two')).text(),/Revised kit/);
  assert.ok((await listed()).includes('kit-three'));
  assert.equal((await (await order('kit-two')).json()).subtotalMinor,34050);
  assert.equal((await (await order('kit-two',key)).json()).subtotalMinor,23456);
  assert.equal((await apply('unpublish',{version:8},owner)).status,303);
  assert.match(await (await get('/admin',owner.cookie)).text(),/Retired · private/);
  assert.equal((await get('/products/kit-two')).status,404);
  assert.equal((await order('kit-two')).status,404);
  assert.equal((await order('kit-two',key)).status,200);
  assert.equal(db.prepare("SELECT unit_minor FROM order_items WHERE product_id='kit-two'").get().unit_minor,23456);
  assert.deepEqual(db.prepare("SELECT action FROM audit WHERE target='garden-kit' ORDER BY id").all().map(r=>r.action),
    ['create','variant','edit','publish','edit','variant','edit','publish','unpublish']);
  const again=openDatabase(path);
  assert.equal(again.prepare("SELECT status FROM listings WHERE id='garden-kit'").get().status,'draft');
  again.close();
  assert.equal((await apply('publish',{version:9},owner)).status,303);
  assert.equal((await get('/products/kit-two')).status,200);
  assert.equal((await post('/admin/logout',{csrf:staff.csrf},staff.cookie)).status,303);
  assert.equal((await get(preview,staff.cookie)).status,401);
});

test('upgrade preserves a legacy SKU, its edited price and a saved order snapshot',async t=>{
  const {DatabaseSync}=await import('node:sqlite');
  const dir=await mkdtemp(join(tmpdir(),'hari-migrate-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const path=join(dir,'old.sqlite');
  const legacy=new DatabaseSync(path);
  legacy.exec(`
    CREATE TABLE products(id TEXT PRIMARY KEY,name TEXT NOT NULL,category TEXT NOT NULL,
      price_minor INTEGER NOT NULL,details TEXT NOT NULL,art TEXT NOT NULL,tone TEXT NOT NULL,ink TEXT NOT NULL) STRICT;
    INSERT INTO products VALUES('pot','Sample legacy pot','Pots',12345,'1 pot','pot','#eeeeee','#333333');
    CREATE TABLE orders(id TEXT PRIMARY KEY,request_key TEXT UNIQUE NOT NULL,cart_json TEXT NOT NULL,
      currency TEXT NOT NULL,subtotal_minor INTEGER NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP) STRICT;
    CREATE TABLE order_items(order_id TEXT REFERENCES orders(id),product_id TEXT REFERENCES products(id),
      name TEXT NOT NULL,quantity INTEGER NOT NULL,unit_minor INTEGER NOT NULL,PRIMARY KEY(order_id,product_id)) STRICT;
    INSERT INTO orders(id,request_key,cart_json,currency,subtotal_minor) VALUES('old','test','[]','INR',9000);
    INSERT INTO order_items VALUES('old','pot','Original sample pot',1,9000);
  `);
  legacy.close();
  const db=openDatabase(path);
  try {
    assert.equal(db.prepare("SELECT price_minor FROM products WHERE id='pot'").get().price_minor,12345);
    assert.equal(db.prepare("SELECT status FROM listings WHERE id='pot'").get().status,'active');
    assert.deepEqual({...db.prepare("SELECT name,unit_minor FROM order_items WHERE order_id='old'").get()},
      {name:'Original sample pot',unit_minor:9000});
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  } finally { db.close(); }
});
