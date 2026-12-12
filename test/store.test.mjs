import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createHistoricalFixtureApp as createApp} from '../test-support/historical-order-fixtures.mjs';

const open=async(dbPath)=>{
 const server=createApp({dbPath});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 return {base:'http://127.0.0.1:'+server.address().port,close:()=>new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()))};
};
const order=(base,items,key=randomUUID())=>fetch(base+'/api/demo-orders',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify({items})});
test('serves the storefront, assets, and seeded SQLite products',async(t)=>{
 const app=await open(':memory:');t.after(app.close);
 const html=await fetch(app.base);assert.equal(html.status,200);const page=await html.text();assert.match(page,/Garden essentials/);assert.match(page,/<title>Hari House/);assert.match(page,/Har ghar, kai ped\./);assert.doesNotMatch(page,/class="home-banner"/);assert.ok(page.indexOf("Garden essentials")<page.indexOf("Plan your trees"));
 assert.equal((await fetch(app.base+'/shop.js')).status,200);
 const data=await (await fetch(app.base+'/api/products')).json();
 assert.equal(data.length,8);assert.equal(data.find(p=>p.id==='basil').priceMinor,8900);
});
test('uses server prices and persists the order and retry key across restart',async(t)=>{
 const dir=await mkdtemp(join(tmpdir(),'garden-test-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const path=join(dir,'shop.sqlite');const first=await open(path);
 const key=randomUUID();const items=[{id:'pot',quantity:1,priceMinor:1},{id:'basil',quantity:2}];
 let result;
 try{
  const response=await order(first.base,items,key);assert.equal(response.status,201);
  result=await response.json();assert.equal(result.subtotalMinor,42700);assert.equal(result.demo,true);
 }finally{await first.close()}
 const second=await open(path);t.after(second.close);
 const retry=await order(second.base,items.toReversed(),key);assert.equal(retry.status,200);assert.deepEqual(await retry.json(),result);
 assert.equal((await order(second.base,[{id:'pot',quantity:2}],key)).status,409);
});
test('rejects empty carts, duplicates, invalid quantities, unknown products and invalid methods',async(t)=>{
 const app=await open(':memory:');t.after(app.close);
 for(const items of [[],[{id:'basil',quantity:0}],[{id:'basil',quantity:1.5}],[{id:'basil',quantity:100}],[{id:'pot',quantity:1},{id:'pot',quantity:2}]]){
  assert.equal((await order(app.base,items)).status,400);
 }
 assert.equal((await order(app.base,[{id:'unknown',quantity:1}])).status,404);
 assert.equal((await fetch(app.base+'/api/demo-orders')).status,405);
});

test('every catalogue item has a canonical HTML detail page with its SQLite price and package', async t => {
 const app=await open(':memory:'); t.after(app.close);
 const products=await (await fetch(app.base+'/api/products')).json();
 for(const product of products){
  const path='/products/'+product.id;
  const response=await fetch(app.base+path);
  assert.equal(response.status,200);
  assert.match(response.headers.get('content-security-policy'),/default-src 'self'/);
  const html=await response.text();
  assert.ok(html.includes('<h1>'+product.name+'</h1>'));
  assert.ok(html.includes('rel="canonical" href="'+path+'"'));
  assert.ok(html.includes('₹'+product.price.toFixed(2)));
  assert.ok(html.includes('<dd>'+product.details.split(' · ')[0]+'</dd>'));
 }
});

test('invalid and unknown product paths return a navigable HTML 404', async t => {
 const app=await open(':memory:'); t.after(app.close);
 for(const path of ['/products','/products/','/products/missing','/products/BASIL','/products/basil/','/products/%62asil','/products/%','/products/basil/extra']){
  const res=await fetch(app.base+path);
  assert.equal(res.status,404);
  const html=await res.text();
  assert.match(html,/<h1>Product not found<\/h1>/);
  assert.ok(html.includes('href="/#shop"'));
 }
});

test('detail reads current database text and escapes it in the page', async t => {
 const dir=await mkdtemp(join(tmpdir(),'product-page-'));
 const path=join(dir,'shop.sqlite');
 const app=await open(path);
 t.after(async()=>{await app.close();await rm(dir,{recursive:true,force:true});});
 const db=new DatabaseSync(path);
 try {
  db.prepare('UPDATE products SET name=?,details=?,price_minor=? WHERE id=?')
    .run('Pot & saucer','1 <sample> · shelf & table',12345,'pot');
 } finally { db.close(); }
 const html=await (await fetch(app.base+'/products/pot')).text();
 assert.ok(html.includes('<h1>Pot &amp; saucer</h1>'));
 assert.ok(html.includes('<dd>1 &lt;sample&gt;</dd>'));
 assert.ok(html.includes('₹123.45'));
});
