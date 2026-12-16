import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';

test('Admin catalogue search finds variants, distinguishes publication states, and pages read-only',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-catalogue-search-')),dbPath=join(dir,'store.sqlite');
 const db=openDatabase(dbPath),server=createApp({dbPath});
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
  const cookie=r.headers.getSetCookie()[0].split(';')[0];
  return {cookie,csrf:(await read('/admin',{cookie})).match(/name="csrf" value="([^"]+)"/)[1]};
 };
 const owner=await login('catalogue-search-owner','owner'),staff=await login('catalogue-search-staff','staff');
 const pot={type:'pots',pack:'One pot',price:27900,shipping:'standard'};
 assert.equal((await post('/admin/pot/edit',{...pot,version:1,sku:'pot',name:'Revised <Pot>'},staff)).status,303);
 assert.equal((await post('/admin/pot/variant',{...pot,version:2,sku:'extra-pot',name:'Extra large pot'},staff)).status,303);
 assert.equal((await post('/admin/create',{...pot,sku:'private-pot',name:'Private pot'},staff)).status,303);
 assert.equal((await post('/admin/trowel/unpublish',{version:1},owner)).status,303);
 const find=(q,state='all',page=1)=>'/admin?'+new URLSearchParams({q,state,page:String(page)});
 assert.equal((await get(find('pot'))).status,401);
 const current=await get(find('TERRACOTTA GROW','published'),staff);
 assert.equal(current.status,200);
 assert.match(current.headers.get('cache-control'),/no-store/);
 assert.match(current.headers.get('x-robots-tag'),/noindex/);
 const html=await current.text();
 assert.match(html,/href="\/admin\/listing\/pot\?catalogue=1[^"]*">Revised &lt;Pot&gt;/);
 assert.match(html,/Currently published as Terracotta Grow Pot/);
 assert.match(await read(find('extra-pot','pending'),owner),/Extra large pot<\/a>\s+· SKU extra-pot · Listing pot/);
 assert.doesNotMatch(await read(find('private-pot','published'),owner),/href="\/admin\/listing\/private-pot(?:\?[^"]*)?"/);
 assert.match(await read(find('private-pot','draft'),staff),/Draft · private/);
 assert.match(await read(find('trowel','retired'),owner),/Retired · private/);
 assert.doesNotMatch(await read(find('trowel','draft'),owner),/href="\/admin\/listing\/trowel(?:\?[^"]*)?"/);
 assert.equal((await get('/products/private-pot')).status,404);
 assert.equal((await get('/products/extra-pot')).status,404);
 for(let i=1;i<=26;i++){
  const sku='paging-'+String(i).padStart(2,'0');
  db.prepare("INSERT INTO listings(id,type,status,version) VALUES(?,'seeds','draft',1)").run(sku);
  db.prepare(`INSERT INTO products(id,name,category,price_minor,details,art,tone,ink,listing_id,shipping)
   SELECT ?,?,category,price_minor,details,art,tone,ink,?,shipping FROM products WHERE id='basil'`).run(sku,'Paging sample '+i,sku);
 }
 const v=db.prepare('PRAGMA data_version').get().data_version;
 const first=await read(find('paging','draft'),staff);
 assert.match(first,/26<\/strong> matching listing/);
 assert.match(first,/Page 1 of 2/);
 assert.match(first,/q=paging&amp;state=draft&amp;page=2#catalogue-listings/);
 assert.doesNotMatch(first,/href="\/admin\/listing\/paging-01(?:\?[^"]*)?"/);
 const last=await read(find('paging','draft',999),staff);
 assert.match(last,/Page 2 of 2/);
 assert.match(last,/href="\/admin\/listing\/paging-01(?:\?[^"]*)?"/);
 assert.doesNotMatch(last,/href="\/admin\/listing\/paging-02(?:\?[^"]*)?"/);
 assert.equal(db.prepare('PRAGMA data_version').get().data_version,v);
 const context='?catalogue=1&q=paging&state=draft&page=2';
 const back='/admin?q=paging&amp;state=draft&amp;page=2#catalogue-listings';
 assert.ok(last.includes('/admin/listing/paging-01'+context.replaceAll('&','&amp;')));
 const detail=await read('/admin/listing/paging-01'+context,staff);
 assert.ok(detail.includes('href="'+back+'">Back to catalogue results'));
 assert.ok(detail.includes('/admin/paging-01/edit'+context.replaceAll('&','&amp;')));
 const editResult=await post('/admin/paging-01/edit'+context,{version:1,sku:'paging-01',type:'seeds',
  name:'Paging renamed',price:9700,pack:'One packet',shipping:'standard'},staff);
 assert.equal(editResult.status,303);
 assert.equal(editResult.headers.get('location'),'/admin/listing/paging-01'+context);
 const seo=await post('/admin/paging-01/product-seo'+context,{version:2,sku:'paging-01',seo_title:'Paging search title'},staff);
 assert.equal(seo.status,303);
 assert.equal(seo.headers.get('location'),'/admin/listing/paging-01'+context+'&seo=paging-01#seo-paging-01');
 const publish=await post('/admin/paging-01/publish'+context,{version:3},owner);
 assert.equal(publish.status,303);
 assert.equal(publish.headers.get('location'),'/admin/listing/paging-01'+context);
 assert.ok((await read(publish.headers.get('location'),owner)).includes(back));
 const remaining=await read('/admin?q=paging&state=draft&page=2',staff);
 assert.match(remaining,/25<\/strong> matching listing/);
 assert.doesNotMatch(remaining,/href="\/admin\/listing\/paging-01/);
 const unrelated=await read('/admin/listing/pot?return=https://example.invalid',staff);
 assert.match(unrelated,/href="\/admin#catalogue-listings">Back to catalogue results/);
 assert.doesNotMatch(unrelated,/example\.invalid/);
 assert.match(await read(find('<not-a-product>','invalid'),owner),/value="&lt;not-a-product&gt;"/);
});
