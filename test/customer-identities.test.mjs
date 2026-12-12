import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {openDatabase,createApp} from '../src/server.mjs';
import {startCustomerIdentity,finishVerifiedCustomerIdentity} from '../src/customer-identities.mjs';

const freshBinding=()=>randomBytes(32).toString('hex');
const now=1_800_000_000_000;

test('known Google subjects sign in without merging same-email accounts',()=>{
 const db=openDatabase(':memory:');
 try{
  const binding=freshBinding();
  const apply=(purpose,subject,extra={})=>{
   const issued=startCustomerIdentity(db,{provider:'google',purpose,binding},now);
   return finishVerifiedCustomerIdentity(db,{state:issued.state,binding,assertion:{verified:true,provider:'google',
    nonce:issued.nonce,issuer:'accounts.google.com',subject,...extra}},now+1);
  };
  assert.deepEqual(apply('sign-in','unknown'),{status:'not-registered'});
  const first=apply('register','google-first',{email:'shared@example.test'}),second=apply('register','google-second',{email:'shared@example.test'});
  assert.equal(first.status,'created-account');
  assert.notEqual(first.accountId,second.accountId);
  assert.deepEqual(apply('sign-in','google-first',{email:'changed@example.test',issuer:'https://accounts.google.com'}),{status:'known-account',accountId:first.accountId});
  assert.deepEqual(apply('register','google-first'),{status:'known-account',accountId:first.accountId});
  assert.equal(db.prepare('SELECT count(*) n FROM customer_identity_accounts').get().n,2);
  assert.equal(db.prepare('SELECT count(*) n FROM demo_shopper_profiles').get().n,2);
  assert.equal(db.prepare('SELECT count(*) n FROM operators').get().n,0);
  assert.equal(db.prepare("SELECT count(*) n FROM customer_provider_identities WHERE subject LIKE '%@%'").get().n,0);
 }finally{db.close();}
});

test('browser binding, nonce, provider, expiry and replay are checked before any account writes',()=>{
 const db=openDatabase(':memory:');
 try{
  const binding=freshBinding(),start=()=>startCustomerIdentity(db,{provider:'google',purpose:'register',binding},now);
  const replaced=start(),current=start();
  const assertion={verified:true,provider:'google',nonce:current.nonce,issuer:'https://accounts.google.com',subject:'google-stable'};
  const request={state:current.state,binding,assertion};
  const finish=(patch={},at=now+1)=>finishVerifiedCustomerIdentity(db,{...request,...patch},at);
  for(const patch of [{state:replaced.state},{binding:freshBinding()},
   {assertion:{...assertion,nonce:freshBinding()}},{assertion:{...assertion,verified:false}},
   {assertion:{...assertion,issuer:'https://untrusted.example.test'}},
   {assertion:{...assertion,provider:'phone',issuer:'phone:test',stableSubject:true}}])
   assert.throws(()=>finish(patch),{status:401});
  assert.throws(()=>finish({},now+300_000),{status:401});
  assert.equal(db.prepare('SELECT count(*) n FROM customer_identity_accounts').get().n,0);
  const stored=db.prepare('SELECT * FROM customer_provider_intents').get();
  assert.ok(!Object.values(stored).includes(current.state)&&!Object.values(stored).includes(current.nonce)&&!Object.values(stored).includes(binding));
  assert.equal(finish().status,'created-account');
  assert.throws(()=>finish(),{status:401});
  assert.equal(db.prepare('SELECT count(*) n FROM customer_provider_intents').get().n,0);
 }finally{db.close();}
});

test('linking requires fresh account consent, never claims demo identities, and prohibits silent replacement',()=>{
 const db=openDatabase(':memory:');
 try{
  const binding=freshBinding();
  const register=subject=>{
   const q=startCustomerIdentity(db,{provider:'google',purpose:'register',binding},now);
   return finishVerifiedCustomerIdentity(db,{state:q.state,binding,assertion:{verified:true,provider:'google',issuer:'accounts.google.com',subject,nonce:q.nonce}},now+1).accountId;
  };
  const first=register('first'),second=register('second');
  const session=accountId=>({accountId,authenticatedAt:now});
  const start=accountId=>startCustomerIdentity(db,{provider:'phone',purpose:'link',binding,session:session(accountId)},now+1);
  assert.throws(()=>start('sample-gardener'),{status:403});
  const a=start(first);
  const link=(intent,accountId,subject,extra={},context=session(accountId))=>finishVerifiedCustomerIdentity(db,
   {state:intent.state,binding,session:context,assertion:{verified:true,provider:'phone',issuer:'phone:test-project',subject,nonce:intent.nonce,stableSubject:true,...extra}},now+2);
  assert.throws(()=>link(a,second,'stable-id-one'),{status:401});
  assert.throws(()=>link(a,first,'stable-id-one',{},null),{status:403});
  assert.throws(()=>link(a,first,'+919999999999'),{status:401});
  assert.throws(()=>link(a,first,'stable-id-one',{stableSubject:false}),{status:401});
  assert.deepEqual(link(a,first,'stable-id-one'),{status:'linked',accountId:first});
  assert.deepEqual(link(start(first),first,'stable-id-one'),{status:'linked',accountId:first});
  assert.deepEqual(link(start(first),first,'new-unrelated-number'),{status:'identity-unavailable'});
  assert.deepEqual(link(start(second),second,'stable-id-one'),{status:'identity-unavailable'});
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
 }finally{db.close();}
});

test('provider callback and account-linking routes are not enabled',async t=>{
 const app=createApp({dbPath:':memory:',customerOtpEnabled:true});
 await new Promise(r=>app.listen(0,'127.0.0.1',r));
 t.after(()=>new Promise(r=>app.close(r)));
 const base='http://127.0.0.1:'+app.address().port;
 for(const path of ['/auth/google/callback','/auth/phone/verify','/account/identity/link'])
  assert.equal((await fetch(base+path)).status,404);
 assert.equal((await fetch(base+'/api/account/checkout')).status,401);
});

