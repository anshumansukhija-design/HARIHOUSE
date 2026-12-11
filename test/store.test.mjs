import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../src/server.mjs';

const open=async(dbPath)=>{
 const server=createApp({dbPath});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 return {base:'http://127.0.0.1:'+server.address().port,close:()=>new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()))};
};
const order=(base,items,key=randomUUID())=>fetch(base+'/api/demo-orders',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify({items})});
test('serves the storefront, assets, and seeded SQLite products',async(t)=>{
 const app=await open(':memory:');t.after(app.close);
 const html=await fetch(app.base);assert.equal(html.status,200);const page=await html.text();assert.match(page,/Garden essentials/);assert.match(page,/<title>Hari House/);assert.match(page,/Har ghar,<br>kai ped\./);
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
