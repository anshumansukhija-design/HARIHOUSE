import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';

test('launch readiness is private, read-only, current, and never reports demo settings as production-ready',async t=>{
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
 const owner=await login('launch-owner','owner'),staff=await login('launch-staff','staff'),path='/admin/launch';
 await t.test('owner pilot links use existing read-only entry points and respect local OTP availability',async()=>{
  const pilot=path+'/pilot';
  const version=()=>db.prepare('PRAGMA data_version').get().data_version;
  const before=version();
  assert.equal((await get(pilot)).status,401);
  assert.equal((await get(pilot,staff)).status,403);
  assert.ok((await read(path,owner)).includes('href="'+pilot+'"'));
  const result=await get(pilot,owner);
  assert.equal(result.status,200);
  assert.equal(result.headers.get('cache-control'),'no-store');
  assert.match(result.headers.get('x-robots-tag'),/noindex/);
  const guide=await result.text();
  assert.match(guide,/Skip the order-dependent steps/);
  assert.doesNotMatch(guide,/method="post"|href="\/account/);
  assert.match(guide,/Check your three demo order records/);
  assert.equal((guide.match(/<li><h2>/g)??[]).length,8);
  assert.match(guide,/Place three separate demo orders/);
  assert.match(guide,/Skip this rehearsal until local sample sign-in/);
  assert.doesNotMatch(guide,/href="\/tree-plan"|Choose ideas to add to your cart/);
  assert.match(guide,/Start packing in batches/);
  assert.match(guide,/Review marking this batch packed/);
  assert.match(guide,/sort=packed-oldest/);
  for(const [,href] of guide.matchAll(/href="([^"]+)"/g)){
   const url=href.replaceAll('&amp;','&');
   const destination=await get(url,owner);
   assert.equal(destination.status,200,url);await destination.text();
  }
  assert.equal((await post(pilot,{action:'run'},owner)).status,404);
  assert.equal(version(),before);
  const enabled=createApp({dbPath,customerOtpEnabled:true,smtpTestPort:2525});
  await new Promise(resolve=>enabled.listen(0,'127.0.0.1',resolve));
  try{
   const origin='http://127.0.0.1:'+enabled.address().port;
   const page=await (await fetch(origin+pilot,{headers:{cookie:owner.cookie}})).text();
   assert.match(page,/href="\/account">Demo account/);
   assert.match(page,/href="\/account\/orders">My Orders/);
   assert.match(page,/href="\/tree-plan">My planting plan/);
   assert.match(page,/href="\/account\/planting-plan\/cart">Choose ideas to add to your cart/);
   assert.match(page,/Add reviewed items to my cart/);
   assert.match(page,/one fewer tracked unit/);
   assert.match(page,/the idea is still saved to both spots/);
   assert.equal((await fetch(origin+'/account/planting-plan/cart',{headers:{cookie:owner.cookie}})).status,401);
   assert.equal(db.prepare('SELECT count(*) AS n FROM orders').get().n,0);
   assert.equal(db.prepare('SELECT count(*) AS n FROM demo_holds').get().n,0);
   assert.match(await (await fetch(origin+'/account')).text(),/Send sample code/);
  }finally{await new Promise(resolve=>enabled.close(resolve));}
 });
 await t.test('operations links open authorized GET screens for the signed-in role',async()=>{
  const hub='/admin/operations';
  assert.equal((await get(hub)).status,401);
  for(const [role,user] of [['owner',owner],['staff',staff]]){
   assert.ok((await read('/admin',user)).includes('href="'+hub+'"'));
   const response=await get(hub,user);
   assert.equal(response.status,200);
   assert.match(response.headers.get('x-robots-tag'),/noindex/);
   const html=await response.text();
   const links=new Set(Array.from(html.matchAll(/<a [^>]*href="([^"]+)"/g),match=>match[1]));
   for(const route of ['/admin/new','/admin/inventory','/admin/orders?pending=1','/admin/returns','/admin/guides','/admin/sitemap','/admin/coupons'])
    assert.ok(links.has(route),role+' missing '+route);
   for(const route of ['/admin/launch','/admin/catalogue-backup','/admin/publish-drafts','/admin/bulk-products','/admin/reports/orders'])
    assert.equal(links.has(route),role==='owner',route);
   for(const route of links){
    assert.match(route,/^\/admin(?:[/?]|$)/);
    const destination=await get(route,user);
    assert.equal(destination.status,200,role+' '+route);
    await destination.text();
   }
   assert.doesNotMatch(html,/<form|sample-secret-must-not-render/);
   assert.equal((await post(hub,{action:'publish'},user)).status,404);
  }
 });
 assert.equal((await get(path)).status,401);
 assert.equal((await get(path,staff)).status,403);
 assert.doesNotMatch(await read('/admin',staff),/href="\/admin\/launch"/);
 assert.match(await read('/admin',owner),/href="\/admin\/launch"/);
 const auditCount=db.prepare('SELECT count(*) AS n FROM audit');
 const before=auditCount.get().n;
 const initial=await get(path,owner);
 assert.equal(initial.headers.get('x-robots-tag'),'noindex, nofollow');
 assert.equal(initial.headers.get('cache-control'),'no-store');
 const html=await initial.text();
 assert.match(html,/Not ready for real orders/);
 assert.match(html,/8 visible variant/);
 assert.match(html,/No contact channel published/);
 assert.match(html,/1 published test rule/);
 assert.match(html,/Generate XML in Admin/);
 assert.match(html,/Canonical HTTPS setting: missing/);
 assert.match(html,/Local customer OTP mode: off/);
 assert.match(html,/Required before launch/);
 assert.match(html,/8 visible variant\(s\) without a recorded stock count/);
 assert.match(html,/Delivery: not published · Privacy: not published · Returns: not published/);
 assert.match(html,/0 demo order\(s\) with a pending cancellation request/);
 for(const route of ['/admin/policies','/admin/operations-backup','/admin/returns?state=pending','/admin/orders?pending=1','/admin/inventory?view=opening']){
  assert.ok(html.includes('href="'+route+'"'));
  assert.equal((await get(route,owner)).status,200);
 }
 assert.match(html,/No real payment, cash on delivery, refund or reconciliation/);
 assert.doesNotMatch(html,/sample-secret-must-not-render|<form/);
 assert.equal((await post(path,{action:'go-live'},owner)).status,404);
 assert.equal(auditCount.get().n,before);
 const opening='/admin/inventory?view=opening',basil='/admin/inventory/basil',pot='/admin/inventory/pot';
 assert.equal((await get(opening)).status,401);
 for(const user of [owner,staff]){
  const view=await get(opening+'&q=Basil',user);
  assert.equal(view.status,200);
  const body=await view.text();
  assert.match(body,/aria-current="page">Needs opening count \(1\)/);
  assert.match(body,/href="\/admin\/inventory\/basil"/);
  assert.doesNotMatch(body,/href="\/admin\/inventory\/pot"|Download restock CSV/);
 }
 assert.equal((await post(basil,{kind:'opening',revision:0,units:0,reason:'Synthetic launch review'},staff)).status,403);
 assert.match(await read(opening,owner),/href="\/admin\/inventory\/basil"/);
 assert.equal((await post(basil,{kind:'opening',revision:0,units:0,reason:'Synthetic launch review'},owner)).status,303);
 assert.doesNotMatch(await read(opening,owner),/href="\/admin\/inventory\/basil"/);
 assert.match(await read('/admin/inventory?view=restock',owner),/Sweet Basil Seeds.*Zero recorded/s);
 assert.match(await read(opening,owner),/href="\/admin\/inventory\/pot"/);
 assert.equal((await post('/admin/policies/delivery/save',{version:1,body:'Private demonstration wording'},owner)).status,303);
 const draft=await read(path,owner);
 assert.match(draft,/7 visible variant\(s\) without a recorded stock count/);
 assert.match(draft,/Delivery: not published \(unpublished draft\)/);
 assert.doesNotMatch(draft,/Private demonstration wording/);
 assert.equal((await post('/admin/policies/delivery/publish',{version:2,reviewed:'on'},owner)).status,303);
 assert.equal((await post('/admin/pot/unpublish',{version:1},owner)).status,303);
 assert.equal((await post('/admin/help/save',{version:1,email:'help@example.invalid'},owner)).status,303);
 assert.match(await read(path,owner),/There is an unpublished change/);
 assert.equal((await post('/admin/help/publish',{version:2},owner)).status,303);
 assert.equal((await post('/admin/sitemap-rebuild',{version:1},owner)).status,303);
 assert.doesNotMatch(await read(opening,owner),/href="\/admin\/inventory\/pot"/);
 const after=await read(path,owner);
 assert.match(after,/7 visible variant/);
 assert.match(after,/Delivery: published/);
 assert.doesNotMatch(after,/Private demonstration wording/);
 assert.match(after,/Contact details published/);
 assert.match(after,/Current XML available/);
 assert.match(after,/Not ready for real orders/);
 assert.doesNotMatch(after,/help@example.invalid|sample-secret-must-not-render/);
 assert.equal((await get('/sitemap.xml')).status,404);
 const batch='/admin/inventory/batch/opening';
 assert.equal((await get(batch)).status,401);
 assert.equal((await get(batch,staff)).status,403);
 assert.match(await read(opening,owner),/Enter a batch of opening counts/);
 assert.doesNotMatch(await read(opening,staff),/Enter a batch of opening counts/);
 const entry=await read(batch,owner);
 assert.doesNotMatch(entry,/name="qty:(?:basil|pot):/);
 const inputs=Array.from(entry.matchAll(/name="(qty:[^"]+)"/g),m=>m[1]);
 const [first,second,third]=inputs;
 const firstSku=first.split(':')[1],secondSku=second.split(':')[1],thirdSku=third.split(':')[1];
 const additions=()=>db.prepare('SELECT sku,balance FROM stock_movements ORDER BY sku').all().map(Object.values);
 const original=additions();
 const form={action:'review',reason:'Synthetic batch opening', [first]:'0',[second]:'4'};
 const reviewToken=async input=>{
  const r=await post(batch,input,owner);assert.equal(r.status,200);
  const text=await r.text();assert.match(text,/No stock counts have been saved/);
  return text.match(/name="review" value="([^"]+)"/)[1];
 };
 assert.equal((await post(batch,form,staff)).status,403);
 assert.equal((await post(batch,{...form,[second]:'-1'},owner)).status,422);
 const token=await reviewToken(form);
 assert.deepEqual(additions(),original);
 const confirm={action:'confirm',review:token,reviewed:'on'};
 assert.equal((await post(batch,{...confirm,review:token+'x'},owner)).status,409);
 assert.equal((await post(batch,{...confirm,reviewed:''},owner)).status,422);
 const owner2=await login('launch-owner','owner');
 assert.equal((await post(batch,confirm,owner2)).status,409);
 assert.equal((await post('/admin/inventory/'+secondSku,{kind:'opening',revision:0,units:2,reason:'Concurrent count'},owner)).status,303);
 assert.equal((await post(batch,confirm,owner)).status,409);
 assert.deepEqual(additions().filter(r=>r[0]!==secondSku),original);
 const ready=await reviewToken({action:'review',reason:'New opening counts',[first]:'0',[third]:'9'});
 assert.match(await (await post(batch,{...confirm,review:ready},owner)).text(),/Saved 2 opening stock count/);
 assert.equal((await post(batch,{...confirm,review:ready},owner)).status,409);
 const balances=new Map(additions());
 assert.equal(balances.get(firstSku),0);
 assert.equal(balances.get(secondSku),2);
 assert.equal(balances.get(thirdSku),9);

 await t.test('owner reviews tracked receipts and confirms against live balances',async()=>{
  const receipt='/admin/inventory/batch/receipt';
  assert.match(await read('/admin/inventory',owner),/Receive a batch of stock/);
  assert.doesNotMatch(await read('/admin/inventory',staff),/Receive a batch of stock/);
  assert.equal((await get(receipt)).status,401);
  assert.equal((await get(receipt,staff)).status,403);
  const proposal=async()=>{
   const page=await read(receipt,owner);
   const field=sku=>Array.from(page.matchAll(/name="(qty:[^"]+)"/g),m=>m[1]).find(key=>key.startsWith('qty:'+sku+':'));
   return {action:'review',reason:'Demo delivery',batch:'LOT-12',[field('basil')]:'1',[field(thirdSku)]:'3'};
  };
  const review=async(data)=>{
   const result=await post(receipt,data,owner);
   assert.equal(result.status,200);
   const html=await result.text();
   assert.match(html,/0 recorded \+ 1 received = 1 projected/);
   return html.match(/name="review" value="([^"]+)"/)[1];
  };
  const data=await proposal(),initial=additions(),field=Object.keys(data).find(k=>k.startsWith('qty:basil:'));
  assert.equal((await post(receipt,data,staff)).status,403);
  for(const value of ['0','-1','1.5','1000000001'])assert.equal((await post(receipt,{...data,[field]:value},owner)).status,422);
  assert.equal((await post(receipt,{...data,batch:'invalid@ref'},owner)).status,422);
  assert.equal((await post(receipt,{...data,'qty:pot:1:1':'2'},owner)).status,409);
  const token=await review(data),confirm={action:'confirm',reviewed:'on',review:token};
  assert.deepEqual(additions(),initial);
  assert.equal((await post(receipt,{...confirm,reviewed:''},owner)).status,422);
  assert.equal((await post(receipt,confirm,staff)).status,403);
  assert.equal((await post(receipt,confirm,owner2)).status,409);
  assert.equal((await post(batch,confirm,owner)).status,409);
  db.prepare("INSERT INTO orders VALUES('demo-consumed','demo-consumed','[]','INR',100,CURRENT_TIMESTAMP)").run();
  db.prepare("INSERT INTO demo_stock_consumptions(order_id,sku,stock_revision,units) VALUES('demo-consumed',?,1,2)").run(thirdSku);
  assert.equal((await post(receipt,confirm,owner)).status,409);
  assert.equal((await post(receipt,data,owner)).status,409);
  assert.deepEqual(additions(),initial);
  const fresh={...confirm,review:await review(await proposal())};
  assert.equal((await post(receipt,fresh,owner)).status,200);
  assert.equal((await post(receipt,fresh,owner)).status,409);
  assert.match(await read('/admin/inventory/'+thirdSku,owner),/receipt<\/strong> · \+3 → 10 units/);
  assert.match(await read('/admin/inventory/basil',owner),/Demo delivery · launch-owner.*Batch LOT-12/s);
  const receiptHistory=await read('/admin/inventory/receipts/history?batch=LOT-12',owner);
  assert.match(receiptHistory,/3 received · 10 recorded after receipt/);
  assert.match(receiptHistory,/1 received · 1 recorded after receipt/);
  const next=await proposal();
  const checked=await post(receipt,next,owner);
  const stale=(await checked.text()).match(/name="review" value="([^"]+)"/)[1];
  assert.equal((await post('/admin/'+thirdSku+'/unpublish',{version:1},owner)).status,303);
  const snapshot=additions();
  assert.equal((await post(receipt,{...confirm,review:stale},owner)).status,409);
  assert.deepEqual(additions(),snapshot);
 });

});
