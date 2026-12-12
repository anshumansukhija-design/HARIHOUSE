import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {openDatabase} from '../src/server.mjs';
import {googleCustomerFlow} from '../src/google-customer-flow.mjs';

const origin='https://hari-house.example.com';
const clientId='example-test-client.apps.googleusercontent.com';
const secret=()=>randomBytes(32);
const opaque=()=>secret().toString('hex');

function fixture(db,overrides={}){
 let promiseResult,exchange=0,verify=0,time=1_800_000_000_000,options;
 const client={
  async getToken(o){exchange++;options=o;if(overrides.exchangeError)throw Error('provider private context');return {tokens:{id_token:'opaque-test-token',access_token:'not_used'}};},
  async verifyIdToken(o){
   verify++;assert.deepEqual(o,{audience:clientId,idToken:'opaque-test-token'});
   if(overrides.verifyError)throw Error('provider private token error');
   return {getPayload:()=>promiseResult};
  }
 };
 return {flow:googleCustomerFlow(db,{clientId,origin,verifierKey:secret(),client},()=>time),
  claims(payload){promiseResult=payload;},advance(ms){time+=ms;},
  get exchange(){return exchange;},get verify(){return verify;},get options(){return options;}};
}
const claims=(url,fields={})=>({aud:clientId,iss:'https://accounts.google.com',sub:'test-stable-subject',
 nonce:url.searchParams.get('nonce'),email:'ignore@example.test',...fields});
const query=(url,binding)=>({binding,state:url.searchParams.get('state'),code:'synthetic-code'});

test('Google request uses a fixed callback, minimal scope and PKCE; a returning subject keeps the same account',async()=>{
 const db=openDatabase(':memory:');
 try{
  const f=fixture(db),binding=opaque();
  const register=new URL(f.flow.start({binding,purpose:'register'}).authorizationUrl);
  assert.equal(register.origin,'https://accounts.google.com');
  assert.equal(register.pathname,'/o/oauth2/v2/auth');
  assert.equal(register.searchParams.get('redirect_uri'),origin+'/auth/google/callback');
  assert.equal(register.searchParams.get('scope'),'openid');
  assert.equal(register.searchParams.get('response_type'),'code');
  assert.equal(register.searchParams.get('code_challenge_method'),'S256');
  assert.equal(register.searchParams.has('code_verifier'),false);
  f.claims(claims(register));const created=await f.flow.finish(query(register,binding));
  assert.equal(created.status,'created-account');
  assert.equal(f.options.redirect_uri,origin+'/auth/google/callback');
  assert.equal(f.options.client_id,clientId);
  assert.equal(createHash('sha256').update(f.options.codeVerifier).digest('base64url'),register.searchParams.get('code_challenge'));
  assert.deepEqual(Object.keys(created).sort(),['accountId','status']);
  await assert.rejects(f.flow.finish(query(register,binding)),{status:401});
  assert.equal(f.exchange,1);
  const returning=new URL(f.flow.start({binding,purpose:'sign-in'}).authorizationUrl);
  assert.notEqual(returning.searchParams.get('code_challenge'),register.searchParams.get('code_challenge'));
  f.claims(claims(returning,{email:'different@example.test'}));
  assert.deepEqual(await f.flow.finish(query(returning,binding)),{status:'known-account',accountId:created.accountId});
  assert.equal(f.verify,2);
 }finally{db.close();}
});

test('Google state and binding are checked before exchange, and mismatched or unverified claims cannot change accounts',async()=>{
 const db=openDatabase(':memory:');
 try{
  const f=fixture(db),binding=opaque();
  const url=new URL(f.flow.start({binding,purpose:'register'}).authorizationUrl),input=query(url,binding);
  await assert.rejects(f.flow.finish({...input,state:opaque()}),{status:401});
  await assert.rejects(f.flow.finish({...input,binding:opaque()}),{status:401});
  await assert.rejects(f.flow.finish({...input,code:' '}),{status:401});
  assert.equal(f.exchange,0);
  for(const patch of [{nonce:opaque()},{aud:'different-client'}, {azp:'different-client'}, {iss:'https://other.example.com'}]){
   f.claims(claims(url,patch));
   await assert.rejects(f.flow.finish(input),{status:401});
  }
  const x=fixture(db,{verifyError:true});
  const next=new URL(x.flow.start({binding,purpose:'register'}).authorizationUrl);
  await assert.rejects(x.flow.finish(query(next,binding)),{status:401,message:'Google sign-in could not be verified. Start again.'});
  const elapsed=new URL(f.flow.start({binding,purpose:'register'}).authorizationUrl);
  f.advance(300_000);
  await assert.rejects(f.flow.finish(query(elapsed,binding)),{status:401});
  assert.equal(f.exchange,4);
  assert.equal(db.prepare('SELECT count(*) n FROM customer_identity_accounts').get().n,0);
  assert.throws(()=>googleCustomerFlow(db,{clientId,origin:'http://example.com',verifierKey:secret(),client:{}}),{status:503});
 }finally{db.close();}
});

