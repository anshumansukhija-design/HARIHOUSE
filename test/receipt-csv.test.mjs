import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';

test('CSV receipt reviews 100 long SKUs and records the signed batch once',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'receipt-csv-')),dbPath=join(dir,'store.sqlite');
 const db=openDatabase(dbPath),server=createApp({dbPath});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{await new Promise(r=>server.close(r));db.close();await rm(dir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+server.address().port,path='/admin/inventory/batch/receipt/csv';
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
 const csv='sku,quantity\r\n'+skus.map(id=>'"'+id+'",123456789').join('\r\n')+'\r\n';
 const upload=(content,u=owner)=>{
  const body=new FormData();
  for(const [key,value] of Object.entries({csrf:u.csrf,action:'review',reason:'Incoming demo stock',batch:'LOT-100'}))body.set(key,value);
  body.set('file',new Blob([content]),'stock.csv');
  return post(path,body,u);
 };
 const confirm=(token,u=owner)=>post(path,new URLSearchParams({action:'confirm',reviewed:'on',csrf:u.csrf,review:token}),u);
 const receipts=()=>db.prepare("SELECT count(*) AS n FROM stock_movements WHERE kind='receipt'").get().n;
 assert.equal((await get(path)).status,401);
 assert.equal((await get(path+'/sample',staff)).status,403);
 assert.match(await (await get(path+'/sample',owner)).text(),/^sku,quantity\r\n/);
 assert.equal((await upload(csv,staff)).status,403);
 for(const [content,status,message] of [
  ['sku,quantity\na,1\n\nb,2',422,/Row 3/],['sku,quantity\na,1\na,1',422,/Row 3: Duplicate/],
  ['sku,quantity\n"abc,3',422,/Row 2/],['sku,quantity\nbasil,0',422,/Row 2/],
  ['sku,quantity\nmissing,1',409,/Row 2.*Unknown/],['sku,quantity\nbasil,1',409,/Row 2.*opening count/],
  ['sku,quantity\n'+skus[0]+',1000000000',422,/Row 2.*Projected/],
  [csv+'extra,1',422,/Row 102/],['x'.repeat(16385),413,/16 KiB/]
 ]){
  const result=await upload(content);assert.equal(result.status,status);assert.match(await result.text(),message);
 }
 async function review(){
  const result=await upload(csv);assert.equal(result.status,200);
  const html=await result.text();assert.equal((html.match(/ received = /g)??[]).length,100);
  return html.match(/name="review" value="([^"]+)"/)[1];
 }
 const original=await review();
 assert.ok(original.length>16384,'exercises the larger confirmation transport');
 assert.equal((await confirm(original,other)).status,409);
 assert.equal((await confirm(original,staff)).status,403);
 const last=skus.at(-1);
 db.prepare("UPDATE listings SET status='draft',version=2 WHERE id=?").run(last);
 assert.equal((await confirm(original)).status,409);
 assert.match(await (await upload(csv)).text(),/Row 101.*unpublished/);
 db.prepare("UPDATE listings SET status='active',version=3 WHERE id=?").run(last);
 const stale=await review();
 db.prepare("INSERT INTO orders VALUES('fixture','fixture','[]','INR',1,CURRENT_TIMESTAMP)").run();
 db.prepare("INSERT INTO demo_stock_consumptions(order_id,sku,stock_revision,units) VALUES('fixture',?,1,1)").run(last);
 assert.equal((await confirm(stale)).status,409);
 assert.equal(receipts(),0);
 const token=await review();
 assert.equal((await confirm(token)).status,200);
 assert.equal((await confirm(token)).status,409);
 assert.equal(receipts(),100);
 const history=await get('/admin/inventory/receipts/history/download?batch=LOT-100',owner);
 assert.equal((await history.text()).trim().split('\r\n').length,101);
 assert.equal(db.prepare("SELECT count(*) AS n FROM stock_movements WHERE kind='receipt' AND delta=123456789 AND batch='LOT-100' AND reason='Incoming demo stock'").get().n,100);
 assert.equal(db.prepare('SELECT balance FROM stock_movements WHERE sku=? AND revision=2').get(last).balance,223456788);
});
