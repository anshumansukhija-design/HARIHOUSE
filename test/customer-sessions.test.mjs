import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {openDatabase,createApp} from '../src/server.mjs';
import {googleCustomerSessionFlow,readLiveCustomerSession,signOutLiveCustomer} from '../src/customer-sessions.mjs';

const origin='https://hari-house.example.com';
const clientId='customer-test.apps.googleusercontent.com';
const random=()=>randomBytes(32).toString('hex');
const cookiePart=s=>s.split(';')[0];
function fixture(db){
 const binding=random();let now=1_800_000_000_000,sessionClaims,delay=async()=>{};
 const client={
  async getToken(){await delay();return {tokens:{id_token:'synthetic-token'}};},
  async verifyIdToken(){return {getPayload:()=>sessionClaims};}
 };
 const flow=googleCustomerSessionFlow(db,{clientId,origin,verifierKey:randomBytes(32),client},()=>now);
 const begin=(purpose,subject,cookieHeader)=>{
  const url=new URL(flow.start({binding,purpose,cookieHeader}).authorizationUrl);
  sessionClaims={iss:'accounts.google.com',sub:subject,aud:clientId,nonce:url.searchParams.get('nonce')};
  return {binding,state:url.searchParams.get('state'),code:'synthetic-code',cookieHeader};
 };
 return {flow,binding,begin,get now(){return now;},advance(ms){now+=ms;},delay(fn){delay=fn;}};
}

test('verified Google success rotates distinct live shopper sessions without trusting other cookies',async()=>{
 const db=openDatabase(':memory:');
 try{
  const f=fixture(db),finish=(...args)=>f.flow.finish(f.begin(...args));
  const unknown=await finish('sign-in','unknown');
  assert.deepEqual(unknown,{status:'not-registered',setCookie:null});
  const first=await finish('register','person-first');
  assert.equal(first.status,'created-account');
  assert.match(first.setCookie,/^__Host-hari-customer=[a-f0-9]{64}; Path=\/; Max-Age=3600; Secure; HttpOnly; SameSite=Lax$/);
  const old=cookiePart(first.setCookie),a=readLiveCustomerSession(db,old,f.now);
  assert.ok(a.accountId);
  assert.equal(readLiveCustomerSession(db,old+'; '+old,f.now),null);
  assert.equal(readLiveCustomerSession(db,old.replace('__Host-hari-customer','__Host-hari-shopper'),f.now),null);
  assert.equal(readLiveCustomerSession(db,old.replace('__Host-hari-customer','__Host-hari'),f.now),null);
  assert.equal(db.prepare('SELECT 1 FROM customer_live_sessions WHERE hash=?').get(old.split('=')[1]),undefined);
  const independent=fixture(db),second=await independent.flow.finish(independent.begin('sign-in','person-first')),
   independentCookie=cookiePart(second.setCookie);
  assert.equal(readLiveCustomerSession(db,independentCookie,f.now).accountId,a.accountId);
  const switched=await finish('register','person-second',old);
  const newer=cookiePart(switched.setCookie),b=readLiveCustomerSession(db,newer,f.now);
  assert.notEqual(b.accountId,a.accountId);
  assert.notEqual(b.csrf,a.csrf);
  assert.equal(readLiveCustomerSession(db,old,f.now),null);
  assert.equal(readLiveCustomerSession(db,independentCookie,f.now).accountId,a.accountId);
  f.advance(60*60_000);
  assert.equal(readLiveCustomerSession(db,newer,f.now),null);
  assert.equal(db.prepare('SELECT count(*) n FROM demo_customer_sessions').get().n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM sessions').get().n,0);
 }finally{db.close();}
});

test('logout requires origin and CSRF and invalidates an in-flight provider callback for that browser',async()=>{
 const db=openDatabase(':memory:');
 try{
  const f=fixture(db);
  const first=await f.flow.finish(f.begin('register','person-first'));
  const cookieHeader=cookiePart(first.setCookie),session=readLiveCustomerSession(db,cookieHeader,f.now);
  const end={cookieHeader,csrf:session.csrf,requestOrigin:origin,storeOrigin:origin,binding:f.binding};
  assert.throws(()=>signOutLiveCustomer(db,{...end,requestOrigin:'https://other.example.com'},f.now),{status:403});
  assert.throws(()=>signOutLiveCustomer(db,{...end,csrf:random()},f.now),{status:403});
  assert.throws(()=>signOutLiveCustomer(db,{...end,binding:'not-context'},f.now),{status:403});
  assert.ok(readLiveCustomerSession(db,cookieHeader,f.now));
  const completed=await f.flow.finish(f.begin('link','person-first',cookieHeader));
  assert.deepEqual(completed,{status:'linked',setCookie:null});
  let release;const blocked=new Promise(resolve=>{release=resolve;});
  f.delay(()=>blocked);
  const inFlight=f.flow.finish(f.begin('link','person-first',cookieHeader));
  assert.match(signOutLiveCustomer(db,end,f.now),/^__Host-hari-customer=; Path=\/; Max-Age=0;/);
  release();
  await assert.rejects(inFlight,{status:401});
  assert.equal(readLiveCustomerSession(db,cookieHeader,f.now),null);
  assert.equal(db.prepare('SELECT count(*) n FROM customer_live_sessions').get().n,0);
 }finally{db.close();}
});

test('real customer session start and callback are not exposed by the local app',async t=>{
 const app=createApp({dbPath:':memory:'});
 await new Promise(r=>app.listen(0,'127.0.0.1',r));
 t.after(()=>new Promise(r=>app.close(r)));
 const base='http://127.0.0.1:'+app.address().port;
 for(const path of ['/auth/google/start','/auth/google/callback','/auth/customer/signout']){
  const r=await fetch(base+path);
  assert.equal(r.status,404);
  assert.equal(r.headers.get('Set-Cookie'),null);
 }
});

