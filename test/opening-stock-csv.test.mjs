import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';

test('owner reviews and atomically confirms up to 100 opening counts from CSV',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'count-csv-')),dbPath=join(dir,'store.sqlite');
 const db=openDatabase(dbPath),server=createApp({dbPath});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{await new Promise(r=>server.close(r));db.close();await rm(dir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+server.address().port,path='/admin/inventory/batch/opening/csv';
 const get=(route,user)=>fetch(base+route,{headers:{cookie:user?.cookie??''}});
 const post=(route,body,user)=>fetch(base+route,{method:'POST',redirect:'manual',headers:{origin:base,cookie:user?.cookie??''},body});
 async function login(name,role){
  const r=await post('/admin/login',new URLSearchParams({code:issueTicket(db,name,role)}));
  const cookie=r.headers.get('set-cookie').split(';')[0];
  const csrf=(await (await get('/admin',{cookie})).text()).match(/name="csrf" value="([^"]+)"/)[1];
  return {cookie,csrf};
 }
 const owner=await login('opening-owner','owner'),other=await login('opening-owner','owner'),staff=await login('opening-staff','staff');
 const skus=Array.from({length:100},(_,i)=>'opening-'+String(i).padStart(32,'0'));
 for(const sku of skus){
  db.prepare("INSERT INTO listings(id,type,status,version) VALUES(?,'seeds','active',1234567890123)").run(sku);
  db.prepare(`INSERT INTO products(id,name,category,price_minor,details,art,tone,ink,listing_id)
   SELECT ?,name,category,price_minor,details,art,tone,ink,? FROM products WHERE id='basil'`).run(sku,sku);
 }
 const csv='sku,opening_units\r\n'+skus.map((id,i)=>'"'+id+'",'+(i===0?100000000:i===99?0:123456789)).join('\r\n')+'\r\n';
 const upload=(content,u=owner,route=path)=>{
  const body=new FormData();
  for(const [key,value] of Object.entries({csrf:u.csrf,action:'review',reason:'Opening shelf count'}))body.set(key,value);
  body.set('file',new Blob([content]),'stock.csv');
  return post(route,body,u);
 };
 const confirm=(token,u=owner,route=path)=>post(route,new URLSearchParams({action:'confirm',reviewed:'on',csrf:u.csrf,review:token}),u);
 const ledger=()=>db.prepare('SELECT sku,balance,kind,actor,reason FROM stock_movements ORDER BY sku').all();
 const review=async(file=csv)=>{
  const r=await upload(file);assert.equal(r.status,200);
  const page=await r.text();assert.ok(page.includes('action="'+path+'"'));
  return page.match(/name="review" value="([^"]+)"/)[1];
 };
 for(const route of [path,path+'/sample']){
  assert.equal((await get(route)).status,401);
  assert.equal((await get(route,staff)).status,403);
 }
 const opening='/admin/inventory?view=opening';
 assert.ok((await (await get(opening,owner)).text()).includes(path));
 assert.ok(!(await (await get(opening,staff)).text()).includes(path));
 assert.equal(await (await get(path+'/sample',owner)).text(),'sku,opening_units\r\nbasil,0\r\npot,2\r\n');
 assert.equal((await upload(csv,staff)).status,403);
 for(const [file,status,row] of [
  ['sku,counted_units\nbasil,1',422,1],['sku,opening_units\nbasil,',422,2],
  ['sku,opening_units\nbasil,0\nbasil,1',422,3],['sku,opening_units\nmissing,2',409,2],
  [csv+'extra,0',422,102]
 ]){
  const r=await upload(file);assert.equal(r.status,status);assert.match(await r.text(),new RegExp('Row '+row+'\\b'));
 }
 const token=await review();
 assert.equal((await confirm(token,other)).status,409);
 assert.equal((await confirm(token,staff)).status,403);
 const small=await review('sku,opening_units\npot,1');
 for(const route of [path.slice(0,-4),'/admin/inventory/batch/count/csv','/admin/inventory/batch/receipt/csv'])
  assert.equal((await confirm(small,owner,route)).status,409);
 const last=skus.at(-1);
 db.prepare('UPDATE listings SET version=version+1 WHERE id=?').run(last);
 assert.equal((await confirm(token)).status,409);
 const republished=await review();
 db.prepare("UPDATE listings SET status='draft' WHERE id=?").run(last);
 assert.equal((await confirm(republished)).status,409);
 assert.deepEqual(ledger(),[]);
 db.prepare("UPDATE listings SET status='active' WHERE id=?").run(last);
 const overlapping=await review('sku,opening_units\nbasil,3\n'+last+',99');
 const fresh=await review();
 assert.equal((await confirm(fresh)).status,200);
 const saved=ledger();
 assert.equal(saved.length,100);
 assert.equal(saved.at(-1).balance,0);
 assert.equal(saved[0].balance,100000000);
 assert.ok(saved.every(r=>r.kind==='opening'&&r.actor==='opening-owner'&&r.reason==='Opening shelf count'));
 assert.equal((await confirm(fresh)).status,409);
 assert.equal((await confirm(overlapping)).status,409);
 assert.deepEqual(ledger(),saved);
});
