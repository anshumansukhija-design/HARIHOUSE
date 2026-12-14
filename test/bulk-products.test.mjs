import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';

test('bulk product CSV previews exact input and creates new private drafts atomically',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-bulk-')),dbPath=join(dir,'demo.sqlite');
 let clock=Date.parse('2026-12-11T12:00:00Z');
 const db=openDatabase(dbPath),server=createApp({dbPath,now:()=>clock});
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
 const owner=await login('bulk-owner','owner'),staff=await login('bulk-staff','staff');
 const root='/admin/bulk-products',preview=root+'/preview',create=root+'/create';
 const head='sku,type,name,pack,price,shipping,weight,note,care';
 const first='seed-demo,seeds,"Seeds, ""demo""",1 packet,8900,standard,,,Draft care';
 const second='pot-demo,pots,Sample pot,1 pot,24900,fragile,250,,';
 const batch=head+'\r\n'+first+'\r\n'+second+'\r\n';
 const token=markup=>Object.fromEntries(['signature','expiry'].map(k=>[k,markup.match(new RegExp('name="'+k+'" value="([^"]+)"'))[1]]));
 const previewBatch=async csv=>{
  const r=await post(preview,{csv},owner);
  assert.equal(r.status,200,await r.clone().text());
  return await r.text();
 };
 const count=()=>db.prepare("SELECT count(*) AS n FROM products WHERE id IN ('seed-demo','pot-demo')").get().n;

 assert.equal((await get(root)).status,401);
 assert.equal((await get(root,staff)).status,403);
 assert.equal((await post(preview,{csv:batch},staff)).status,403);
 assert.equal((await post(create,{csv:batch},owner)).status,409);
 for(const invalid of [head+'\n'+first+'\n'+first,head+'\n'+first+'\n'+second.replace('24900','-1'),
   head+'\nseed-bad,seeds,"broken', head+'\n'+second.replace('24900','₹249')]){
  assert.equal((await post(preview,{csv:invalid},owner)).status,422);
  assert.equal(count(),0);
 }
 assert.equal((await post(preview,{csv:head+'\n'+second.replace('pot-demo','pot')},owner)).status,409);
 const markup=await previewBatch(batch);
 assert.match(markup,/Seeds, &quot;demo&quot;/);
 assert.match(markup,/Nothing has been saved or published/);
 const auth=token(markup);
 assert.equal(count(),0);
 assert.equal((await post(create,{csv:batch.replace('8900','100'),...auth},owner)).status,409);
 assert.equal((await post(create,{csv:batch,...auth},staff)).status,403);
 clock+=600000;
 assert.equal((await post(create,{csv:batch,...auth},owner)).status,409);
 assert.equal(count(),0);
 const auth2=token(await previewBatch(batch));
 assert.equal((await post('/admin/create',{sku:'pot-demo',type:'pots',name:'Already created',pack:'1 pot',price:123,
   shipping:'standard'},owner)).status,303);
 const stale=await post(create,{csv:batch,...auth2},owner);
 assert.equal(stale.status,409);
 assert.equal(count(),1); // No other draft was added.
 assert.equal(db.prepare("SELECT price_minor FROM products WHERE id='pot-demo'").get().price_minor,123);
 const ready=batch.replaceAll('pot-demo','another-demo');
 const result=await post(create,{csv:ready,...token(await previewBatch(ready))},owner);
 assert.equal(result.status,201);
 assert.match(await result.text(),/Created 2 private draft\(s\)/);
 assert.equal((await get('/products/seed-demo')).status,404);
 assert.equal((await get('/products/another-demo')).status,404);
 assert.match(await read('/admin/listing/seed-demo',owner),/Draft · private/);
 assert.deepEqual(db.prepare("SELECT target FROM audit WHERE action='bulk-create' ORDER BY id").all().map(x=>x.target),['seed-demo','another-demo']);
 assert.equal((await post('/admin/seed-demo/publish',{version:1},owner)).status,303);
 assert.equal((await get('/products/seed-demo')).status,200);
 await t.test('100-row multibyte file survives review and confirmation as private drafts',async t=>{
  const ids=Array.from({length:100},(_,i)=>'sample-pack-'+String(i+1).padStart(3,'0'));
  const name='苗'.repeat(95),pack='包'.repeat(100),note='土'.repeat(200),care='水'.repeat(400);
  const rows=ids.map((sku,i)=>[sku,'seeds',name+(i+1),pack,8900,'standard',250,note,care].join(','));
  const csv=[head,...rows].join('\r\n');
  assert.ok(Buffer.byteLength(csv)>230000);
  const submit=content=>post(preview,{csv:content},owner);
  assert.equal((await submit(csv+'\n'+rows[0])).status,422);
  const duplicate=await submit([head,...rows.slice(0,-1),rows[0]].join('\n'));
  assert.equal(duplicate.status,422);assert.match(await duplicate.text(),/Product row 100: .*more than once/);
  const tooLarge=await submit('x'.repeat(256*1024+1));
  assert.equal(tooLarge.status,422);assert.match(await tooLarge.text(),/256 KiB/);
  assert.equal((await submit('x'.repeat(800000))).status,413);
  const batchPreview=await previewBatch(csv);
  assert.equal((batchPreview.match(/<summary>/g)??[]).length,100);
  const signed=token(batchPreview);
  const stale=csv.replace(ids[99],'sample-conflict');
  const staleAuth=token(await previewBatch(stale));
  assert.equal((await post('/admin/create',{sku:'sample-conflict',type:'pots',name:'Existing draft',pack:'1 pot',price:400,shipping:'standard'},owner)).status,303);
  const conflict=await post(create,{csv:stale,...staleAuth},owner);
  assert.equal(conflict.status,409);assert.match(await conflict.text(),/Product row 100/);
  const draftCount=()=>db.prepare("SELECT count(*) AS n FROM listings WHERE id LIKE 'sample-pack-%' AND status='draft'").get().n;
  assert.equal(draftCount(),0);
  assert.equal((await post(create,{csv,...signed},owner)).status,201);
  assert.equal(draftCount(),100);
  assert.equal((await post(create,{csv,...signed},owner)).status,409);
  const products=await (await get('/api/products')).json();
  assert.ok(products.every(p=>!ids.includes(p.id)));
  assert.equal((await get('/products/'+ids[99])).status,404);
  const saved=db.prepare('SELECT name,details,price_minor FROM products WHERE id=?').get(ids[99]);
  assert.equal(saved.name,name+'100');assert.equal(saved.details,pack+' · '+note);assert.equal(saved.price_minor,8900);
  await t.test('review one page of 100 imported listings and recover the next draft',async()=>{
   const queue='/admin/publish-drafts',extra='sample-pack-extra';
   const extraDraft={sku:extra,type:'seeds',name:'Later sample',pack:'Packet',price:500,shipping:'standard'};
   assert.equal((await post('/admin/create',extraDraft,owner)).status,303);
   const filtered=queue+'?q=sample-pack';
   const page=await read(filtered,owner);
   const visible=Array.from(page.matchAll(/type="hidden" name="draft" value="([^"]+)"/g),m=>m[1]);
   assert.deepEqual(visible,ids);
   const next=page.match(/href="([^"]+)">Next page/)[1].replaceAll('&amp;','&');
   assert.match(await read(next,owner),/Review all 1 listings on this page/);
   assert.ok((await read(next,owner)).includes(extra));
   const postChoices=(route,params,user=owner)=>fetch(base+queue+route,{method:'POST',headers:{origin:base,cookie:user.cookie},
    body:new URLSearchParams([...params,['csrf',user.csrf]])});
   const select=values=>values.map(id=>['draft',id]);
   assert.equal((await postChoices('/preview',select([...ids,extra]))).status,422);
   const review=async()=>{
    const res=await postChoices('/preview',select(visible));
    assert.equal(res.status,200);
    const html=await res.text();
    const fields=Array.from(html.matchAll(/name="(selection|expiry|signature)" value="([^"]+)"/g),m=>[m[1],m[2]]);
    assert.equal(fields.filter(([name])=>name==='selection').length,100);
    return [...fields,['confirm','on']];
   };
   const stale=await review();
   const last=ids.at(-1);
   assert.equal((await post('/admin/'+last+'/edit',{...extraDraft,sku:last,version:1},owner)).status,303);
   assert.equal((await postChoices('/confirm',stale)).status,409);
   assert.equal(draftCount(),101);
   const fresh=await review();
   const other=await login('bulk-owner','owner');
   assert.equal((await postChoices('/confirm',fresh,other)).status,409);
   const result=await postChoices('/confirm',fresh);
   assert.equal(result.status,200);assert.match(await result.text(),/Published 100 listing/);
   const publicIds=(await (await get('/api/products')).json()).map(p=>p.id);
   assert.ok(ids.every(id=>publicIds.includes(id)));
   assert.equal(draftCount(),1);
   assert.equal((await get('/products/'+extra)).status,404);
   assert.ok((await read(filtered,owner)).includes('value="'+extra+'"'));
   assert.equal(db.prepare('SELECT count(*) AS n FROM stock_movements').get().n,0);
  });
 });
});
