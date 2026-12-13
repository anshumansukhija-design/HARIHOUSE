import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';

test('CSV physical counts handle 100 long SKUs, stale stock and active holds',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'count-csv-')),dbPath=join(dir,'store.sqlite');
 const db=openDatabase(dbPath),server=createApp({dbPath});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{await new Promise(r=>server.close(r));db.close();await rm(dir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+server.address().port,path='/admin/inventory/batch/count/csv';
 const get=(route,user)=>fetch(base+route,{headers:{cookie:user?.cookie??''}});
 const post=(route,body,user)=>fetch(base+route,{method:'POST',redirect:'manual',headers:{origin:base,cookie:user?.cookie??''},body});
 async function login(name,role){
  const r=await post('/admin/login',new URLSearchParams({code:issueTicket(db,name,role)}));
  const cookie=r.headers.get('set-cookie').split(';')[0];
  const csrf=(await (await get('/admin',{cookie})).text()).match(/name="csrf" value="([^"]+)"/)[1];
  return {cookie,csrf};
 }
 const owner=await login('receipt-owner','owner'),other=await login('receipt-owner','owner'),staff=await login('receipt-staff','staff');
 const skus=Array.from({length:100},(_,i)=>'receipt-'+String(i).padStart(32,'0'));
 for(const sku of skus){
  db.prepare("INSERT INTO listings(id,type,status,version) VALUES(?,'seeds','active',1234567890123)").run(sku);
  db.prepare(`INSERT INTO products(id,name,category,price_minor,details,art,tone,ink,listing_id)
   SELECT ?,name,category,price_minor,details,art,tone,ink,? FROM products WHERE id='basil'`).run(sku,sku);
  db.prepare("INSERT INTO stock_movements(sku,revision,kind,delta,balance,reason,actor) VALUES(?,1,'opening',100000000,100000000,'Test','receipt-owner')").run(sku);
 }
 const csv='sku,counted_units\r\n'+skus.map((id,i)=>'"'+id+'",'+(i===0?100000000:i===99?0:123456789)).join('\r\n')+'\r\n';
 const upload=(content,u=owner)=>{
  const body=new FormData();
  for(const [key,value] of Object.entries({csrf:u.csrf,action:'review',reason:'Physical count'}))body.set(key,value);
  body.set('file',new Blob([content]),'stock.csv');
  return post(path,body,u);
 };
 const confirm=(token,u=owner,route=path)=>post(route,new URLSearchParams({action:'confirm',reviewed:'on',csrf:u.csrf,review:token}),u);
 const adjustments=()=>db.prepare("SELECT count(*) AS n FROM stock_movements WHERE kind='adjustment'").get().n;
 assert.equal((await get(path)).status,401);
 assert.equal((await get(path+'/sample',staff)).status,403);
 assert.match(await (await get(path+'/sample',owner)).text(),/^sku,counted_units\r\n/);
 assert.equal((await upload(csv,staff)).status,403);
 for(const [content,status,message] of [
  ['sku,quantity\nbasil,5',422,/Row 1/],['sku,counted_units\na,1\na,0',422,/Row 3: Duplicate/],
  ['sku,counted_units\n"abc,3',422,/Row 2/],['sku,counted_units\nbasil,-1',422,/Row 2/],
  ['sku,counted_units\nmissing,0',409,/Row 2.*Unknown/],['sku,counted_units\nbasil,0',409,/Row 2.*opening count/],
  [csv+'extra,0',422,/Row 102/],['x'.repeat(16385),413,/16 KiB/]
 ]){
  const r=await upload(content);assert.equal(r.status,status);assert.match(await r.text(),message);
 }
 await t.test('blank worksheets paginate eligible SKUs and round-trip into count review',async()=>{
  const sheet='/admin/inventory/batch/count/worksheet';
  for(const route of [sheet,sheet+'/download']){
   assert.equal((await get(route)).status,401);
   assert.equal((await get(route,staff)).status,403);
  }
  for(const route of [path,path.slice(0,-4)])assert.match(await (await get(route,owner)).text(),/Stocktake worksheets/);
  const snapshot=()=>db.prepare('SELECT * FROM stock_movements ORDER BY sku,revision').all();
  const before=snapshot();
  const file=await get(sheet+'/download',owner);
  assert.equal(file.headers.get('content-type'),'text/csv; charset=utf-8');
  assert.equal(file.headers.get('cache-control'),'private, no-store');
  assert.match(file.headers.get('content-disposition'),/^attachment; filename="stocktake-/);
  assert.match(file.headers.get('x-robots-tag'),/noindex/);
  const blank=await file.text();
  assert.equal(blank,'sku,counted_units\r\n'+skus.map(sku=>'"'+sku+'",\r\n').join(''));
  assert.equal((await upload(blank)).status,422);
  const filled=blank.replace(/,(?=\r\n)/g,',0');
  assert.equal((await upload(filled)).status,200);
  assert.deepEqual(snapshot(),before);
  assert.doesNotMatch(await (await get(sheet,owner)).text(),/Next batch/);
  db.prepare("INSERT INTO stock_movements(sku,revision,kind,delta,balance,reason,actor) VALUES('pot',1,'opening',0,0,'Private test','receipt-owner')").run();
  const first=await (await get(sheet,owner)).text();
  const next=first.match(/href="([^"]+)">Next batch/)[1].replaceAll('&amp;','&');
  const second=await (await get(next,owner)).text();
  assert.match(second,/1 SKU\(s\)/);
  const previous=second.match(/href="([^"]+)">Previous batch/)[1].replaceAll('&amp;','&');
  assert.match(await (await get(previous,owner)).text(),/100 SKU\(s\)/);
  const single=await (await get(sheet+'/download?q=terracotta',owner)).text();
  assert.equal(single,'sku,counted_units\r\n"pot",\r\n');
  db.prepare("UPDATE listings SET status='draft' WHERE id='pot'").run();
  assert.equal((await get(sheet+'/download?q=terracotta',owner)).status,404);
  assert.equal((await get(sheet+'/download?q=basil-no-such-sku',owner)).status,404);
 });
 async function review(){
  const result=await upload(csv);assert.equal(result.status,200);
  const html=await result.text();assert.equal((html.match(/ counted · /g)??[]).length,100);
  assert.match(html,/100000000 counted · Unchanged/);assert.match(html,/0 counted · Adjustment -(?:100000000|99999999)/);
  return html.match(/name="review" value="([^"]+)"/)[1];
 }
 const last=skus.at(-1),original=await review();
 assert.ok(original.length>16384);
 assert.equal((await confirm(original,other)).status,409);
 assert.equal((await confirm(original,staff)).status,403);
 assert.equal((await confirm(original,owner,'/admin/inventory/batch/count')).status,413);
 assert.equal((await confirm(original,owner,'/admin/inventory/batch/receipt/csv')).status,409);
 db.prepare("INSERT INTO demo_holds VALUES('count-hold','[]','[]',100,?,'held')").run(Date.now()+600000);
 db.prepare("INSERT INTO demo_hold_lines VALUES('count-hold',?,1)").run(last);
 const held=await confirm(original);
 assert.equal(held.status,409);assert.match(await held.text(),/Row 101.*active demo holds/);
 db.exec("UPDATE demo_holds SET status='released' WHERE request_key='count-hold'");
 db.exec("INSERT INTO orders VALUES('count-order','count-key','[]','INR',100,CURRENT_TIMESTAMP)");
 db.prepare("INSERT INTO demo_stock_consumptions(order_id,sku,stock_revision,units) VALUES('count-order',?,1,1)").run(last);
 assert.equal((await confirm(original)).status,409);
 assert.equal(adjustments(),0);
 const result=await confirm(await review());
 assert.equal(result.status,200);
 assert.match(await result.text(),/Adjustments recorded: 99. Unchanged counts: 1/);
 assert.equal(adjustments(),99);
 assert.equal(db.prepare("SELECT count(*) AS n FROM stock_movements WHERE kind='receipt'").get().n,0);
 assert.equal(db.prepare('SELECT balance FROM stock_movements WHERE sku=? AND revision=2').get(last).balance,0);
});
