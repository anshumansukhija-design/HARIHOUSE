import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {randomBytes} from 'node:crypto';
import {openDatabase,createApp} from '../src/server.mjs';
import {customerAuthHandler} from '../src/customer-auth-http.mjs';
import {readLiveCustomerSession} from '../src/customer-sessions.mjs';

const origin='https://hari-house.example.com';
const clientId='fake-browser-test.apps.googleusercontent.com';
const cookie=s=>s.split(';')[0];
const csrf=html=>html.match(/name="csrf" value="([^"]+)"/)?.[1];

test('preview handles browser-bound Google redirects and creates and removes a private customer session',async()=>{
 const db=openDatabase(':memory:');let now=1_800_000_000_000;
 try{
  let nonce,subject='fixture-customer',exchanges=0,phoneNonce,phoneHandle='sample-phone-handle',phoneSends=0,phoneSubject='stable-preview-phone-owner';
  const auth=customerAuthHandler(db,{origin,clientId,verifierKey:randomBytes(32),client:{
   async getToken(){exchanges++;return {tokens:{id_token:'private-provider-token'}};},
   async verifyIdToken(){return {getPayload:()=>({aud:clientId,iss:'https://accounts.google.com',sub:subject,nonce})};},
  },phone:{issuer:'phone:test-preview',provider:{
   async start({nonce}){phoneNonce=nonce;phoneSends++;return {handle:phoneHandle};},
   async resend(){phoneSends++;phoneHandle='resend-phone-handle';return {handle:phoneHandle};},
   async verify({handle,code}){return {verified:handle===phoneHandle&&code==='123456',issuer:'phone:test-preview',
    subject:phoneSubject,stableSubject:true,nonce:phoneNonce};},
  }}},()=>now);
  const run=async(url,{method='GET',headers={},encrypted=true,data=null}={})=>{
   const req=Object.assign(Readable.from(data?[Buffer.from(new URLSearchParams(data).toString())]:[]),{url,method,
    headers:{host:'hari-house.example.com','content-type':'application/x-www-form-urlencoded',...headers},socket:{encrypted}});
   const res={headers:{},setHeader(k,v){this.headers[k]=v;},writeHead(s,h){this.status=s;Object.assign(this.headers,h);return this;},
    end(text=''){this.body=text;return this;}};
   const matched=await auth(req,res,url.split('?')[0],{});
   return {...res,matched};
  };
  const path='/auth/customer',start='/auth/google/start',callback='/auth/google/callback';
  const page=await run(path);
  assert.equal(page.status,200);
  assert.equal(page.headers['Cache-Control'],'private, no-store');
  assert.equal(page.headers['X-Robots-Tag'],'noindex, nofollow');
  assert.match(page.body,/Sign in with Google/);
  assert.match(page.headers['Set-Cookie'],/HttpOnly; SameSite=Lax/);
  assert.equal((await run(path,{encrypted:false,headers:{'x-forwarded-proto':'https'}})).status,404);
  assert.equal((await run(path,{headers:{host:'other.example.com'}})).status,404);
  const browser=cookie(page.headers['Set-Cookie']),post={method:'POST',data:{csrf:csrf(page.body),purpose:'register'},headers:{cookie:browser,origin}};
  assert.equal((await run(start,{...post,headers:{cookie:browser,origin:'https://other.example.com'}})).status,403);
  assert.equal((await run(start,{...post,data:{...post.data,csrf:'bad'}})).status,403);
  assert.equal((await run(start,{...post,data:{...post.data,purpose:'link'}})).status,403);
  const prepared=await run(start,post);
  assert.equal(prepared.status,303);
  const url=new URL(prepared.headers.Location);
  assert.equal(url.hostname,'accounts.google.com');
  assert.equal(url.searchParams.get('redirect_uri'),origin+callback);
  assert.equal(url.searchParams.get('code_challenge_method'),'S256');
  nonce=url.searchParams.get('nonce');
  const target=callback+'?'+new URLSearchParams({state:url.searchParams.get('state'),code:'provider-code'});
  const failed=await run(target);
  assert.equal(failed.headers.Location,path+'?result=failed');
  assert.equal(exchanges,0);
  const duplicate=await run(target+'&code=duplicate',{headers:{cookie:browser}});
  assert.equal(duplicate.headers.Location,path+'?result=failed');
  assert.equal(exchanges,0);
  const token=await run(target,{headers:{cookie:browser}});
  assert.equal(token.status,303);
  assert.equal(token.headers.Location,path);
  assert.equal(token.headers['Referrer-Policy'],'no-referrer');
  assert.doesNotMatch(JSON.stringify(token),/provider-code|private-provider-token/);
  assert.equal(exchanges,1);
  assert.equal((await run(target,{headers:{cookie:browser}})).headers.Location,path+'?result=failed');
  assert.equal(exchanges,1);
  const sessionCookie=cookie(token.headers['Set-Cookie'][0]),both=browser+'; '+sessionCookie;
  const signedIn=await run(path,{headers:{cookie:both}});
  assert.match(signedIn.body,/Signed in to your customer account/);
  assert.doesNotMatch(signedIn.body,/fixture-customer|provider-code|private-provider-token/);
  const cartPath='/auth/customer/cart';
  assert.match(signedIn.body,/Open preview cart/);
  assert.equal((await run(cartPath,{headers:{cookie:browser}})).status,401);
  const view=await run(cartPath,{headers:{cookie:both}});
  assert.match(view.body,/Your preview cart is empty/);
  assert.equal(view.headers['Cache-Control'],'private, no-store');
  const change={method:'POST',headers:{cookie:both,origin},data:{csrf:csrf(view.body),id:'basil',quantity:2,revision:0,profile:'sample-balcony'}};
  assert.equal((await run(cartPath,{...change,headers:{...change.headers,origin:'https://other.example.com'}})).status,403);
  assert.equal((await run(cartPath,{...change,data:{...change.data,csrf:'wrong'}})).status,403);
  assert.equal((await run(cartPath,change)).status,303);
  const stale=await run(cartPath,change);
  assert.equal(stale.status,409);
  assert.match(stale.body,/Your cart changed/);
  assert.match(stale.body,/Quantity for Sweet Basil Seeds/);
  assert.match((await run(cartPath+'?q=nonexistent',{headers:{cookie:both}})).body,/No products match/);
  const otherBrowser=async(purpose)=>{
   const screen=await run(path),binding=cookie(screen.headers['Set-Cookie']);
   const redirect=await run(start,{method:'POST',headers:{cookie:binding,origin},data:{csrf:csrf(screen.body),purpose}});
   const u=new URL(redirect.headers.Location);
   nonce=u.searchParams.get('nonce');
   const signed=await run(callback+'?'+new URLSearchParams({state:u.searchParams.get('state'),code:'test-'+purpose}),{headers:{cookie:binding}});
   return binding+'; '+cookie(signed.headers['Set-Cookie'][0]);
  };
  const sameCustomer=await otherBrowser('sign-in');
  assert.match((await run(cartPath,{headers:{cookie:sameCustomer}})).body,/Quantity for Sweet Basil Seeds/);
  subject='separate-customer';
  const otherCustomer=await otherBrowser('register');
  const isolated=await run(cartPath,{headers:{cookie:otherCustomer}});
  assert.match(isolated.body,/Your preview cart is empty/);
  assert.doesNotMatch(isolated.body,/Quantity for Sweet Basil Seeds/);
  assert.equal(db.prepare('SELECT count(*) n FROM demo_account_carts').get().n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM demo_holds').get().n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM orders').get().n,0);
  const checkout='/auth/customer/checkout';
  assert.equal((await run(checkout,{headers:{cookie:browser}})).status,401);
  const checkoutPage=await run(checkout,{headers:{cookie:both}});
  assert.match(checkoutPage.body,/Test checkout/);
  const submit=(auth,fields,anti=csrf(checkoutPage.body))=>run(checkout,{method:'POST',headers:{cookie:auth,origin},
   data:{csrf:anti,...fields}});
  assert.equal((await submit(both,{action:'review',pin:'000000',revision:1},'wrong')).status,403);
  assert.equal((await submit(both,{action:'review',pin:'123456',revision:1})).status,422);
  const review=async()=>{
   assert.equal((await submit(both,{action:'review',pin:'000000',revision:1})).status,303);
   const page=await run(checkout,{headers:{cookie:both}});
   assert.match(page.body,/₹227[.]00/);
   return page.body.match(/name="review" value="([^"]+)"/)[1];
  };
  const expired=await review();now+=300_001;
  assert.equal((await submit(both,{action:'confirm',review:expired})).status,410);
  const changed=await review();
  db.prepare("UPDATE products SET price_minor=9300 WHERE id='basil'").run();
  assert.equal((await submit(both,{action:'confirm',review:changed})).status,409);
  db.prepare("UPDATE products SET price_minor=8900 WHERE id='basil'").run();
  const reviewId=await review();
  const checkpoint=await run(checkout,{headers:{cookie:sameCustomer}});
  assert.match(checkpoint.body,/Save test receipt/);
  const otherCheckout=await run(checkout,{headers:{cookie:otherCustomer}});
  assert.equal((await submit(otherCustomer,{action:'confirm',review:reviewId},csrf(otherCheckout.body)??csrf(isolated.body))).status,409);
  const confirmed=await submit(both,{action:'confirm',review:reviewId});
  assert.equal(confirmed.status,303);
  const receipt=confirmed.headers.Location;
  const saved=await run(receipt,{headers:{cookie:both}});
  assert.match(saved.body,/Test receipt/);
  assert.match(saved.body,/₹227[.]00/);
  assert.equal((await run(receipt,{headers:{cookie:otherCustomer}})).status,404);
  assert.match((await run(cartPath,{headers:{cookie:both}})).body,/Your preview cart is empty/);
  assert.equal((await run(cartPath,{...change,data:{...change.data,revision:2,id:'pot',quantity:1}})).status,303);
  assert.equal((await submit(both,{action:'confirm',review:reviewId})).headers.Location,receipt);
  assert.match((await run(cartPath,{headers:{cookie:both}})).body,/Quantity for Terracotta Grow Pot/);
  assert.equal(db.prepare('SELECT count(*) n FROM customer_preview_receipts').get().n,1);
  for(const table of ['orders','stock_movements','demo_holds','order_tracking_links'])
   assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,0);
  const logout={method:'POST',headers:{cookie:both,origin},data:{csrf:csrf(signedIn.body)}};
  assert.equal((await run('/auth/customer/signout',{...logout,data:{csrf:csrf(page.body)}})).status,403);
  const signedOut=await run('/auth/customer/signout',logout);
  assert.equal(signedOut.status,303);
  assert.ok(signedOut.headers['Set-Cookie'].every(value=>value.includes('Max-Age=0')));
  assert.equal(readLiveCustomerSession(db,both,now),null);
  const phoneStart='/auth/phone/start',phoneCode='/auth/phone/code';
  const sample=await run(path),testBrowser=cookie(sample.headers['Set-Cookie']);
  assert.match(sample.body,/Phone code preview/);
  const sendPhone=(phone,purpose='register')=>run(phoneStart,{method:'POST',headers:{cookie:testBrowser,origin},
   data:{csrf:csrf(sample.body),phone,purpose}});
  assert.equal((await sendPhone('not-a-test-number')).status,422);
  const phoneStarted=await sendPhone('+910000000001');
  assert.equal(phoneStarted.headers.Location,phoneCode);
  assert.equal(phoneSends,1);
  const attempt=cookie(phoneStarted.headers['Set-Cookie'][1]),phoneCookies=testBrowser+'; '+attempt;
  const codePage=await run(phoneCode,{headers:{cookie:phoneCookies}});
  assert.equal(codePage.status,200);
  assert.doesNotMatch(codePage.body,/910000000001|sample-phone-handle|123456/);
  const phonePost=(action,fields={},cookieValue=phoneCookies)=>run(phoneCode,{method:'POST',headers:{cookie:cookieValue,origin},
   data:{csrf:csrf(codePage.body),action,...fields}});
  assert.equal((await phonePost('resend')).status,429);
  assert.equal((await phonePost('verify',{code:'000000'})).status,401);
  assert.match((await run(phoneCode,{headers:{cookie:phoneCookies}})).body,/Attempts left: 4/);
  now+=30_001;
  assert.equal((await phonePost('resend')).status,303);
  assert.equal(phoneSends,2);
  const registeredPhone=await phonePost('verify',{code:'123456'});
  assert.equal(registeredPhone.status,303);
  const signedPhone=cookie(registeredPhone.headers['Set-Cookie'][0]);
  assert.ok(readLiveCustomerSession(db,signedPhone,now)?.accountId);
  assert.equal((await phonePost('verify',{code:'123456'})).status,401);
  assert.equal(db.prepare('SELECT count(*) n FROM customer_phone_challenges').get().n,0);
  const unrelated=await run(path),otherPhoneBrowser=cookie(unrelated.headers['Set-Cookie']);
  assert.equal((await run(phoneCode,{headers:{cookie:otherPhoneBrowser+'; '+attempt}})).status,401);
  const googleStart=(cookieValue,anti,purpose)=>run(start,{method:'POST',headers:{cookie:cookieValue,origin},data:{csrf:anti,purpose}});
  const phoneStartWith=(cookieValue,anti,purpose)=>run(phoneStart,{method:'POST',headers:{cookie:cookieValue,origin},
   data:{csrf:anti,phone:'+910000000001',purpose}});
  const googleCallback=(prep,authCookie)=>{
   assert.equal(prep.status,303);
   const u=new URL(prep.headers.Location);nonce=u.searchParams.get('nonce');
   return run(callback+'?'+new URLSearchParams({state:u.searchParams.get('state'),code:'synthetic-link'}),{headers:{cookie:authCookie}});
  };
  // A phone registration cannot claim a Google identity already on another account.
  const phoneAuth=testBrowser+'; '+signedPhone;
  const phoneHome=await run(path,{headers:{cookie:phoneAuth}});
  const linkCsrf=html=>html.match(/action="\/auth\/(?:google|phone)\/start" method="post"><input type="hidden" name="csrf" value="([^"]+)"/)[1];
  assert.match(phoneHome.body,/Link Google to this account/);
  subject='fixture-customer';
  const conflict=await googleCallback(await googleStart(phoneAuth,linkCsrf(phoneHome.body),'link'),phoneAuth);
  assert.equal(conflict.headers.Location,path+'?result=identity-unavailable');
  assert.equal(conflict.headers['Set-Cookie'],undefined);
  const phoneId=readLiveCustomerSession(db,signedPhone,now).accountId;
  subject='google-not-yet-used';
  const linked=await googleCallback(await googleStart(phoneAuth,linkCsrf(phoneHome.body),'link'),phoneAuth);
  assert.equal(linked.headers.Location,path+'?result=linked');
  const throughGoogle=await otherBrowser('sign-in');
  assert.equal(readLiveCustomerSession(db,throughGoogle,now).accountId,phoneId);

  // Link a fresh telephone identity to the Google customer with the existing cart and receipt.
  subject='fixture-customer';
  const current=await otherBrowser('sign-in');
  const home=await run(path,{headers:{cookie:current}});
  assert.match(home.body,/Link a phone code to this account/);
  assert.equal((await phoneStartWith(otherPhoneBrowser,csrf(unrelated.body),'link')).status,403);
  phoneSubject='stable-new-phone-for-first-google';
  const phoneLink=await phoneStartWith(current,linkCsrf(home.body),'link');
  assert.equal(phoneLink.status,303);
  const linkCookies=current+'; '+cookie(phoneLink.headers['Set-Cookie'][1]);
  const linkCode=await run(phoneCode,{headers:{cookie:linkCookies}});
  const phoneLinked=await run(phoneCode,{method:'POST',headers:{cookie:linkCookies,origin},
   data:{csrf:csrf(linkCode.body),action:'verify',code:'123456'}});
  assert.equal(phoneLinked.headers.Location,path+'?result=linked');
  assert.equal(phoneLinked.headers['Set-Cookie'].length,1);
  const startAnother=await run(path),anotherBinding=cookie(startAnother.headers['Set-Cookie']);
  const newPhoneCode=await phoneStartWith(anotherBinding,csrf(startAnother.body),'sign-in');
  const nextCookies=anotherBinding+'; '+cookie(newPhoneCode.headers['Set-Cookie'][1]);
  const nextForm=await run(phoneCode,{headers:{cookie:nextCookies}});
  const returningViaPhone=await run(phoneCode,{method:'POST',headers:{cookie:nextCookies,origin},
   data:{csrf:csrf(nextForm.body),action:'verify',code:'123456'}});
  const sameViaPhone=cookie(returningViaPhone.headers['Set-Cookie'][0]);
  assert.equal(readLiveCustomerSession(db,sameViaPhone,now).accountId,readLiveCustomerSession(db,current,now).accountId);
  assert.match((await run(cartPath,{headers:{cookie:sameViaPhone}})).body,/Quantity for Terracotta Grow Pot/);
  assert.equal((await run(receipt,{headers:{cookie:sameViaPhone}})).status,200);


 }finally{db.close();}
});

test('default app does not mount the preview, and an explicit mount requires TLS',async t=>{
 assert.throws(()=>createApp({dbPath:':memory:',googleCustomerAuth:{origin}}),{status:503});
 const app=createApp({dbPath:':memory:',origin});
 await new Promise(r=>app.listen(0,'127.0.0.1',r));
 t.after(()=>new Promise(r=>app.close(r)));
 const base='http://127.0.0.1:'+app.address().port;
 for(const path of ['/auth/customer','/auth/customer/cart','/auth/customer/checkout','/auth/customer/receipt','/auth/google/start','/auth/google/callback','/auth/customer/signout','/auth/phone/start','/auth/phone/code'])
  assert.equal((await fetch(base+path,{headers:{'x-forwarded-proto':'https'}})).status,404);
});

