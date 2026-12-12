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
 const db=openDatabase(':memory:'),now=1_800_000_000_000;
 try{
  let nonce,subject='fixture-customer',exchanges=0;
  const auth=customerAuthHandler(db,{origin,clientId,verifierKey:randomBytes(32),client:{
   async getToken(){exchanges++;return {tokens:{id_token:'private-provider-token'}};},
   async verifyIdToken(){return {getPayload:()=>({aud:clientId,iss:'https://accounts.google.com',sub:subject,nonce})};},
  }},()=>now);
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
  assert.equal((await run(start,{...post,data:{...post.data,purpose:'link'}})).status,422);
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
  const logout={method:'POST',headers:{cookie:both,origin},data:{csrf:csrf(signedIn.body)}};
  assert.equal((await run('/auth/customer/signout',{...logout,data:{csrf:csrf(page.body)}})).status,403);
  const signedOut=await run('/auth/customer/signout',logout);
  assert.equal(signedOut.status,303);
  assert.ok(signedOut.headers['Set-Cookie'].every(value=>value.includes('Max-Age=0')));
  assert.equal(readLiveCustomerSession(db,both,now),null);
 }finally{db.close();}
});

test('default app does not mount the preview, and an explicit mount requires TLS',async t=>{
 assert.throws(()=>createApp({dbPath:':memory:',googleCustomerAuth:{origin}}),{status:503});
 const app=createApp({dbPath:':memory:',origin});
 await new Promise(r=>app.listen(0,'127.0.0.1',r));
 t.after(()=>new Promise(r=>app.close(r)));
 const base='http://127.0.0.1:'+app.address().port;
 for(const path of ['/auth/customer','/auth/customer/cart','/auth/google/start','/auth/google/callback','/auth/customer/signout'])
  assert.equal((await fetch(base+path,{headers:{'x-forwarded-proto':'https'}})).status,404);
});

