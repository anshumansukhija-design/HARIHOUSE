import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';
import {csvRows} from '../src/csv.mjs';

test('owner catalogue setup follows draft, publication and opening-stock transitions',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-launch-')),dbPath=join(dir,'demo.sqlite');
 const db=openDatabase(dbPath),server=createApp({dbPath,origin:null,integrationEnv:{HARI_SMTP_PASSWORD:'sample-secret-must-not-render'}});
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
 const owner=await login('launch-owner','owner'),staff=await login('launch-staff','staff'),path='/admin/catalogue-setup';
 assert.equal((await get(path)).status,401);
 assert.equal((await get(path,staff)).status,403);
 for(const route of ['/admin','/admin/operations','/admin/launch']){
  assert.ok((await read(route,owner)).includes('href="'+path+'"'));
  assert.ok(!(await read(route,staff)).includes('href="'+path+'"'));
 }
 async function counts(drafts,missing,tracked,zero){
  const version=()=>db.prepare('PRAGMA data_version').get().data_version;
  const before=version(),res=await get(path,owner);
  assert.equal(res.status,200);
  assert.match(res.headers.get('cache-control'),/no-store/);
  assert.match(res.headers.get('x-robots-tag'),/noindex/);
  const html=await res.text();
  assert.ok(html.includes('<strong>'+drafts+'</strong> private, non-retired listings'));
  assert.ok(html.includes('<strong>'+missing+'</strong> published SKUs need'));
  assert.ok(html.includes('<strong>'+tracked+'</strong> published SKUs have'));
  assert.ok(html.includes('<strong>'+zero+'</strong> with a current balance of zero'));
  assert.match(html,/href="\/admin\/catalogue-setup\/photos"/);
  assert.doesNotMatch(html,/<form/);
  assert.equal(version(),before);
 }
 const checks=path+'/checks';
 assert.equal((await get(checks)).status,401);
 assert.equal((await get(checks,staff)).status,403);
 const baselineVersion=db.prepare('PRAGMA data_version').get().data_version;
 assert.match(await read(path,owner),/href="\/admin\/catalogue-setup\/checks"/);
 const originalCheck=await get(checks+'?q=basil',owner);
 assert.match(originalCheck.headers.get('cache-control'),/no-store/);
 assert.match(originalCheck.headers.get('x-robots-tag'),/noindex/);
 const originalHtml=await originalCheck.text();
 assert.match(originalHtml,/No photo yet; storefront uses an illustration/);
 assert.match(originalHtml,/Opening count not recorded/);
 assert.match(originalHtml,/No published weight/);
 assert.match(originalHtml,/Missing: Light, Watering, Where to grow it, Space when mature/);
 assert.doesNotMatch(originalHtml,/Terracotta Grow Pot/);
 assert.equal(db.prepare('PRAGMA data_version').get().data_version,baselineVersion);
 await counts(0,8,0,0);
 const hidden=(html,key)=>html.match(new RegExp('name="'+key+'" value="([^"]+)"'))[1];
 const csv='sku,type,name,pack,price,shipping,weight,note,care\nsetup-pot,pots,Pilot pot,One pot,200,standard,,,';
 const bulk='/admin/bulk-products';
 const preview=await (await post(bulk+'/preview',{csv},owner)).text();
 const imported=await post(bulk+'/create',{csv,signature:hidden(preview,'signature'),expiry:hidden(preview,'expiry')},owner);
 assert.equal(imported.status,201);
 assert.match(await imported.text(),/href="\/admin\/publish-drafts"/);
 await counts(1,8,0,0);
 const photos=path+'/photos?q=setup-pot';
 assert.doesNotMatch(await read(photos,owner),/SKU setup-pot/);
 const publish='/admin/publish-drafts';
 const review=await (await post(publish+'/preview',{draft:'setup-pot'},owner)).text();
 const result=await post(publish+'/confirm',{selection:hidden(review,'selection'),expiry:hidden(review,'expiry'),signature:hidden(review,'signature'),confirm:'on'},owner);
 assert.equal(result.status,200);
 assert.match(await result.text(),/href="\/admin\/inventory\?view=opening"/);
 await counts(0,9,0,0);
 assert.match(await read(photos,owner),/SKU setup-pot/);
 const batch='/admin/inventory/batch/opening';
 const proposed=await (await post(batch,{action:'review','qty:setup-pot:2':'0','qty:basil:1':'4',reason:'Synthetic opening'},owner)).text();
 const saved=await post(batch,{action:'confirm',review:hidden(proposed,'review'),reviewed:'on'},owner);
 assert.equal(saved.status,200);
 assert.ok((await saved.text()).includes('href="'+path+'"'));
 await counts(0,7,2,1);
 const zeroCheck=await read(checks+'?q=setup-pot&gaps=1',owner);
 assert.match(zeroCheck,/0 units on hand \(recorded count\)/);
 assert.match(zeroCheck,/Not checked for this product type/);
 const editBasil=await post('/admin/basil/edit',{version:1,sku:'basil',type:'seeds',name:'Sweet Basil Seeds',
  pack:'One packet',price:8900,shipping:'standard',weight:30},staff);
 assert.equal(editBasil.status,303);
 assert.equal((await post('/admin/basil/care-profile',{version:2,light:'sun',water:'Sample watering',
  placement:'Sample spot',space:'Sample spacing'},staff)).status,303);
 const pending=await read(checks+'?q=basil',owner);
 assert.match(pending,/4 units on hand/);
 assert.match(pending,/No published weight; 30 g saved in draft/);
 assert.match(pending,/Missing: Light, Watering/);
 assert.equal((await post('/admin/basil/publish',{version:3},owner)).status,303);
 db.exec("INSERT INTO product_photos(sku,draft,draft_alt,published,published_alt) VALUES('basil',x'01','Synthetic test',x'01','Synthetic test')");
 const prepared=await read(checks+'?q=basil',owner);
 assert.match(prepared,/Published photo available/);
 assert.match(prepared,/30 g published/);
 assert.match(prepared,/All four fields published/);
 assert.match(await read(checks+'?q=basil&gaps=1',owner),/No published SKUs match this view/);

 assert.equal((await post('/admin/setup-pot/unpublish',{version:2},owner)).status,303);
 await counts(0,7,1,0);
 assert.doesNotMatch(await read(photos,owner),/SKU setup-pot/);
 assert.match(await read(checks+'?q=setup-pot',owner),/No published SKUs match this view/);
 const exportPath=checks+'/download';
 assert.equal((await get(exportPath)).status,401);
 assert.equal((await get(exportPath,staff)).status,403);
 const report=async(params)=>{
  const res=await get(exportPath+'?'+new URLSearchParams(params),owner);
  assert.equal(res.status,200,await res.clone().text());
  assert.equal(res.headers.get('content-type'),'text/csv; charset=utf-8');
  assert.match(res.headers.get('content-disposition'),/attachment; filename="hari-house-demo-catalogue-checks-\d{4}-\d{2}-\d{2}\.csv"/);
  assert.equal(res.headers.get('cache-control'),'private, no-store');
  assert.match(res.headers.get('x-robots-tag'),/noindex/);
  return csvRows((await res.text()).replaceAll('\r\n','\n'));
 };
 const basilReport=await report({q:'basil'});
 assert.deepEqual(basilReport[1],['basil','Sweet Basil Seeds','yes','yes','recorded','4','30','30','complete','']);
 assert.equal((await report({q:'basil',gaps:'1'})).length,1);
 assert.equal((await report({q:'setup-pot'})).length,1);
 for(let i=1;i<=26;i++){
  const id='export-batch-'+String(i).padStart(2,'0');
  db.prepare("INSERT INTO listings(id,type,status,version) VALUES(?,'seeds','active',1)").run(id);
  db.prepare(`INSERT INTO products(id,name,category,price_minor,details,art,tone,ink,listing_id,shipping)
   SELECT ?,?,category,price_minor,details,art,tone,ink,?,shipping FROM products WHERE id='basil'`)
   .run(id,i===1?'=Synthetic export':'Export batch '+i,id);
 }
 const page2=await read(checks+'?q=export-batch&gaps=1&page=2',owner);
 assert.match(page2,/href="\/admin\/catalogue-setup\/checks\/download\?q=export-batch&amp;gaps=1"/);
 assert.doesNotMatch(page2,/SKU export-batch-01</);
 const versionBeforeExport=db.prepare('PRAGMA data_version').get().data_version;
 const filtered=await report({q:'export-batch',gaps:'1',page:'2'});
 assert.equal(filtered.length,27);
 assert.deepEqual(filtered[1].slice(0,8),['export-batch-01',"'=Synthetic export",'no','no','not_recorded','','','']);
 assert.equal(filtered.at(-1)[0],'export-batch-26');
 assert.equal(db.prepare('PRAGMA data_version').get().data_version,versionBeforeExport);
 assert.equal((await post(path,{action:'publish'},owner)).status,404);
});
