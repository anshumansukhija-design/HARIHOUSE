import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';
import {physicalStock} from '../src/reservations.mjs';
import {openCapture} from '../test-support/smtp-capture.mjs';

async function pilot(t){
 const dir=await mkdtemp(join(tmpdir(),'hari-pilot-'));
 const dbPath=join(dir,'pilot.sqlite'),db=openDatabase(dbPath);
 const inbox=await openCapture();
 const app=createApp({dbPath,customerOtpEnabled:true,smtpTestPort:inbox.port,integrationEnv:{}});
 await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{
  await new Promise(resolve=>app.close(resolve));
  await inbox.close();
  db.close();
  await rm(dir,{recursive:true,force:true});
 });
 const base='http://127.0.0.1:'+app.address().port;
 async function request(path,options={},status=200){
  const res=await fetch(base+path,{redirect:'manual',...options});
  assert.equal(res.status,status,path);
  return res;
 }
 const get=(path,cookie)=>request(path,{headers:{cookie}});
 const form=(path,data,cookie='',status=303)=>request(path,{method:'POST',headers:{origin:base,cookie},body:new URLSearchParams(data)},status);
 const json=(path,data,cookie,csrf,status)=>request(path,{method:'POST',headers:{origin:base,cookie,'content-type':'application/json','x-hari-csrf':csrf},body:JSON.stringify(data)},status);
 const cookie=(res,name)=>res.headers.getSetCookie().find(c=>c.startsWith(name+'=')).split(';')[0];
 const owner=cookie(await form('/admin/login',{code:issueTicket(db,'pilot-owner','owner')}),'__Host-hari');
 const adminCsrf=(await (await get('/admin',owner)).text()).match(/name="csrf" value="([^"]+)"/)[1];
 const admin=(path,data,status)=>form(path,{csrf:adminCsrf,...data},owner,status);
 const challenge=cookie(await form('/account/request',{profile:'sample-gardener'}),'__Host-hari-otp');
 assert.equal(inbox.samples.length,1);
 const message=Buffer.from(inbox.samples[0].split('\r\n\r\n')[1],'base64').toString();
 const code=message.match(/Demo sign-in code: (\d{6})/)[1];
 const shopper=cookie(await form('/account/verify',{code},challenge),'__Host-hari-shopper');
 const cart='/api/account/cart',checkout='/api/account/checkout';
 const {csrf}=await (await get(cart,shopper)).json();
 async function buy(sku,quantity,expectedTotal){
  const {revision}=await (await get(cart,shopper)).json();
  const updated=await (await json(cart,{id:sku,quantity,revision},shopper,csrf,200)).json();
  const {review}=await (await json(checkout,{action:'review',pin:'000000',cartRevision:updated.revision},shopper,csrf,201)).json();
  assert.equal(review.totalMinor,expectedTotal);
  const {order,cart:cleared}=await (await json(checkout,{action:'confirm',reviewVersion:review.version},shopper,csrf,201)).json();
  assert.deepEqual(cleared.items,[]);
  return order.id;
 }
 return {request,get,form,json,owner,admin,adminCsrf,shopper,csrf,cart,buy,db};
}

test('owner and shopper rehearse two orders, cancellation, return preview and private recovery',async t=>{
 const {get,form,json,owner,admin,adminCsrf,shopper,csrf,buy,db}=await pilot(t);
 assert.match(await (await get('/admin/launch/pilot',owner)).text(),/Demo pilot walkthrough/);
 await admin('/admin/inventory/pot',{kind:'opening',revision:0,units:2,reason:'Synthetic pilot shelf'});
 const balance=()=>physicalStock(db,'pot').balance;
 assert.equal(balance(),2);

 const first=await buy('pot',1,29800),second=await buy('pot',1,29800);
 assert.notEqual(first,second);
 assert.equal(balance(),0);
 const detail=id=>'/account/orders/'+id;
 const mine=await (await get('/account/orders',shopper)).text();
 for(const id of [first,second])assert.ok(mine.includes(detail(id)));
 const adminOrder=id=>'/admin/orders/'+id;
 for(const [i,state] of ['packing','packed','dispatched','delivered'].entries()){
  await admin(adminOrder(first),{state,version:i+1});
 }
 assert.match(await (await get(detail(first),shopper)).text(),/Delivered/);
 const placed=await (await get(detail(second),shopper)).text();
 const conditions_revision=placed.match(/name="conditions_revision" value="(\d+)"/)[1];
 const order_version=placed.match(/name="order_version" value="(\d+)"/)[1];
 await form(detail(second)+'/request-cancellation',{csrf,conditions_revision,order_version},shopper);
 assert.ok((await (await get('/admin/orders?pending=1',owner)).text()).includes(adminOrder(second)));
 assert.equal(balance(),0);
 await admin(adminOrder(second)+'/approve-request',{version:1});
 await admin(adminOrder(second)+'/approve-request',{version:1},409);
 assert.equal(balance(),1);
 assert.match(await (await get(detail(second),shopper)).text(),/Cancelled/);

 const support=detail(first)+'/support';
 const requestKey=(await (await get(support,shopper)).text()).match(/name="requestKey" value="([^"]+)"/)[1];
 const opened=await form(support,{csrf,requestKey,sku:'pot',quantity:1,reason:'damaged',message:'Synthetic chipped pot'},shopper);
 const caseId=opened.headers.get('location').split('#case-')[1];
 await admin('/admin/support/'+caseId,{action:'review',version:1});
 const reviewPath='/admin/returns/'+caseId;
 await admin(reviewPath,{action:'propose',version:2,quantity:1,note:'Synthetic pilot inspection'});
 const estimate=await (await get(reviewPath,owner)).text();
 assert.match(estimate,/₹249\.00<\/strong> item-only preview/);
 assert.equal(balance(),1);

 const backup='/admin/operations-backup';
 const snapshot=await (await admin(backup,{},200)).json();
 assert.deepEqual(snapshot.operations.orders.map(o=>o.id).sort(),[first,second].sort());
 const [proposal]=snapshot.operations.demo_return_reviews;
 assert.equal(proposal.order_id,first);
 assert.equal(proposal.case_id,caseId);
 assert.equal(proposal.amount_minor,24900);
 assert.equal(proposal.quantity,1);
 assert.equal(proposal.state,'pending');
 const version=()=>db.prepare('PRAGMA data_version').get().data_version;
 const before=version();
 const {report}=await (await json(backup+'/rehearse',snapshot,owner,adminCsrf,200)).json();
 assert.equal(report.recoveryScope,'in-memory demo operations');
 assert.equal(report.orders,2);
 assert.equal(report.supportCases,1);
 assert.equal(report.returns,1);
 assert.equal(report.storeChanged,false);
 assert.equal(version(),before);
});

test('new product keeps its ordered terms and receipt after one unit is cancelled',async t=>{
 const {request,get,form,json,owner,admin,shopper,csrf,cart,buy,db}=await pilot(t);
 const sku='pilot-moon-pot',name='Pilot Moon Pot',wording='Pilot pots may be cancelled before packing within twenty minutes.';
 const product={sku,name,type:'pots',pack:'One sample pot',price:12345,shipping:'standard',weight:250};
 const created=await admin('/admin/create',product);
 assert.equal(created.headers.get('location'),'/admin/listing/'+sku);
 await request('/products/'+sku,{},404);
 const denied=await json(cart,{id:sku,quantity:2,revision:0},shopper,csrf,422);
 assert.match(await denied.text(),/no longer listed/);
 assert.deepEqual((await (await get(cart,shopper)).json()).items,[]);

 const rule=await admin('/admin/cancellation-conditions/rules/new',{title:'Pilot pot terms',window_minutes:20,notes:wording});
 const rulePath=rule.headers.get('location');
 await admin(rulePath+'/publish',{version:1,reviewed:'on'});
 await admin('/admin/'+sku+'/edit',{...product,version:1,cancellation_rule:rulePath.split('/').at(-1)});
 await admin('/admin/'+sku+'/publish',{version:2});
 assert.ok((await (await request('/products/'+sku)).text()).includes(name));
 await admin('/admin/inventory/'+sku,{kind:'opening',revision:0,units:2,reason:'Synthetic shelf count'});
 const balance=()=>physicalStock(db,sku).balance;
 assert.equal(balance(),2);
 const id=await buy(sku,2,29590);
 assert.equal(balance(),0);
 const detail='/account/orders/'+id,adminOrder='/admin/orders/'+id;
 const revised='Revised wording for later orders only.';
 await admin(rulePath+'/save',{version:2,title:'Pilot pot terms',window_minutes:30,notes:revised});
 await admin(rulePath+'/publish',{version:3,reviewed:'on'});
 assert.ok((await (await get(rulePath,owner)).text()).includes(revised));
 const shopperPage=await (await get(detail,shopper)).text();
 assert.ok(shopperPage.includes(wording));
 assert.ok(!shopperPage.includes(revised));
 await form(detail+'/item-cancellation',{csrf,version:1,sku,units:1},shopper);
 const review=await (await get(adminOrder,owner)).text();
 assert.ok(review.includes(wording));
 assert.ok(!review.includes(revised));
 assert.match(review,/Approve item cancellation/);
 assert.equal(balance(),0);
 const decision={version:1,decision:'approved'};
 await admin(adminOrder+'/item-decision',decision);
 await admin(adminOrder+'/item-decision',decision,409);
 assert.equal(balance(),1);
 assert.match(await (await get(detail,shopper)).text(),/Ordered 2 · Cancelled 1 · Remaining for fulfilment 1/);
 const slip=await (await get(adminOrder+'/packing-slip',owner)).text();
 assert.ok(slip.includes(name));
 assert.match(slip,/Quantity 1/);
 const receipt=await (await get(detail+'/print',shopper)).text();
 assert.match(receipt,/SKU pilot-moon-pot · 2 × ₹123.45/);
 assert.match(receipt,/₹295.90/);
});

test('unsaved delivery edit compares the same synthetic basket and leaves checkout on published terms',async t=>{
 const {get,owner,admin,buy,db}=await pilot(t);
 const setup='/admin/delivery-preview-setup',compare='/admin/delivery-compare';
 const edit={version:1,prefix:'000000',label:'Pilot fee',fee:7900,max:'',class:'standard'};
 assert.match(await (await get('/admin/delivery',owner)).text(),/Preview rule with a basket/);
 const version=()=>db.prepare('PRAGMA data_version').get().data_version;
 const before=version();
 const editor=await (await admin(setup,edit,200)).text();
 assert.match(editor,/name="fee"[^>]*value="7900"/);
 const basket={...edit,pin:'000000','q-basil':2};
 const result=await (await admin(compare,basket,200)).text();
 assert.match(result,/Current published quote[\s\S]+Demo delivery fee ₹49\.00[\s\S]+Proposed draft quote[\s\S]+Demo delivery fee ₹79\.00/);
 assert.match(result,/name="q-basil"[^>]*value="2"/);
 const blocked=await (await admin(compare,{...basket,class:'bulky'},200)).text();
 assert.match(blocked,/Proposed draft quote[\s\S]+Basket unavailable[\s\S]+shipping class is not offered/);
 const missing=await (await admin(compare,{...basket,pin:'099999'},200)).text();
 assert.equal((missing.match(/No synthetic delivery rule matches this PIN/g)??[]).length,2);
 for(const invalid of [{pin:'123456'},{fee:-1},{'q-basil':100}])await admin(compare,{...basket,...invalid},422);
 await admin(compare,{...basket,version:0},409);
 await admin(compare,{...basket,csrf:'invalid'},403);
 assert.equal(version(),before);
 await admin('/admin/delivery-save',edit);
 const page=await (await get('/admin/delivery-review',owner)).text();
 const proof=page.match(/name="review" value="([^"]+)"/)[1];
 const id=await buy('basil',2,22700);
 assert.equal(db.prepare('SELECT shipping_minor FROM demo_order_delivery WHERE order_id=?').get(id).shipping_minor,4900);
 await admin('/admin/delivery-publish',{version:2,review:proof,confirm:'on'});
 const later=await buy('basil',2,25700);
 const charge=db.prepare('SELECT shipping_minor FROM demo_order_delivery WHERE order_id=?');
 assert.equal(charge.get(later).shipping_minor,7900);
 assert.equal(charge.get(id).shipping_minor,4900);
});
