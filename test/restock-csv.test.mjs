import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';

test('inventory search and private restock CSV agree and use published titles',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-restock-csv-')),dbPath=join(dir,'demo.sqlite');
 const db=openDatabase(dbPath),server=createApp({dbPath,now:()=>Date.parse('2026-12-11T10:30:00Z')});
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
 const owner=await login('restock-owner','owner'),staff=await login('restock-staff','staff');
 const stock=(sku,units)=>post('/admin/inventory/'+sku,{revision:0,kind:'opening',units,reason:'Private inventory reason'},owner);
 assert.equal((await stock('pot',1)).status,303);
 assert.equal((await stock('mix',0)).status,303);
 assert.equal((await stock('trowel',0)).status,303);
 db.prepare("UPDATE products SET name=? WHERE id='pot'").run('+ Sample pot, "small"');
 assert.equal((await post('/admin/pot/edit',{version:1,type:'pots',sku:'pot',name:'Private draft pot',care:'',
   pack:'Small pack',price:24900,shipping:'standard'},owner)).status,303);
 assert.equal((await post('/admin/trowel/unpublish',{version:1},owner)).status,303);
 const path='/admin/inventory?view=restock&q=SAMPLE+POT', csv='/admin/inventory/restock.csv';
 assert.equal((await get(csv)).status,401);
 assert.equal((await get(csv,staff)).status,403);
 assert.doesNotMatch(await read(path,staff),/Download restock CSV/);
 const filtered=await read(path,owner);
 assert.match(filtered,/\+ Sample pot, &quot;small&quot;/);
 assert.match(filtered,/restock\.csv\?q=SAMPLE\+POT/);
 assert.doesNotMatch(filtered,/All-Purpose Potting Mix|Wooden-Handle Trowel|Private draft pot/);
 assert.match(await read('/admin/inventory?q=BASIL',staff),/Sweet Basil Seeds/);
 assert.match(await read('/admin/inventory?q=%25',staff),/No SKUs match/);
 assert.equal((await get(csv+'?q='+('a'.repeat(101)),owner)).status,422);

 const file=await get(csv+'?q=SAMPLE+POT',owner);
 assert.equal(file.status,200);
 assert.equal(file.headers.get('cache-control'),'no-store');
 assert.equal(file.headers.get('x-robots-tag'),'noindex, nofollow');
 assert.equal(file.headers.get('content-disposition'),'attachment; filename="hari-house-demo-restock-2026-12-11.csv"');
 assert.equal(await file.text(),"SKU,Product,Recorded on-hand units,Low-stock threshold\r\n\"pot\",\"'+ Sample pot, \"\"small\"\"\",1,5\r\n");
 const full=await read(csv,owner);
 assert.match(full,/"mix","All-Purpose Potting Mix",0,5/);
 assert.doesNotMatch(full,/trowel|Private inventory reason|restock-owner|Private draft pot/);
});
