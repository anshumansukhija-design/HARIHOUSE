import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {openDatabase} from '../src/server.mjs';
import {phonePreviewFlow} from '../src/phone-preview-auth.mjs';

const makeBinding=()=>randomBytes(32).toString('hex');
test('phone preview binds proof, caps attempts and rejects expiry without storing a phone number',async()=>{
 const db=openDatabase(':memory:');
 try{
  let now=1_800_000_000_000,nonce,subject='stable-phone-preview-account',stable=true,handle='fixture-old-handle';
  const provider={async start(input){nonce=input.nonce;return {handle};},
   async resend(){handle='fixture-new-handle';return {handle};},
   async verify({handle:presented,code}){return {verified:presented===handle&&code==='123456',issuer:'phone:preview',
    subject,stableSubject:stable,nonce};}};
  const flow=phonePreviewFlow(db,{issuer:'phone:preview',provider},()=>now);
  const binding=makeBinding(),begin=()=>flow.start({binding,purpose:'register',phone:'+910000000001'});
  const attempt=await begin(),input={...attempt,binding};
  await assert.rejects(begin(),{status:429});
  await assert.rejects(flow.verify({...input,binding:makeBinding(),code:'123456'}),{status:401});
  await assert.rejects(flow.verify({...input,code:'000000'}),{status:401});
  now+=30_001;
  await flow.resend(input);assert.equal(flow.status(input).attemptsRemaining,4);
  const saved=db.prepare('SELECT * FROM customer_phone_challenges').get();
  assert.doesNotMatch(JSON.stringify(saved),/910000000001|123456/);
  stable=false;await assert.rejects(flow.verify({...input,code:'123456'}),{status:401});
  stable=true;subject='+910000000001';await assert.rejects(flow.verify({...input,code:'123456'}),{status:401});
  subject='stable-phone-preview-account';
  for(let n=0;n<2;n++)await assert.rejects(flow.verify({...input,code:'000000'}),{status:401});
  await assert.rejects(flow.verify({...input,code:'123456'}),{status:429});
  assert.equal(db.prepare('SELECT count(*) n FROM customer_identity_accounts').get().n,0);
  now+=300_001;
  await assert.rejects(flow.verify({...input,code:'123456'}),{status:401});
  const next=await begin();
  const result=await flow.verify({...next,binding,code:'123456'});
  assert.equal(result.status,'created-account');
  assert.equal(db.prepare('SELECT count(*) n FROM customer_phone_challenges').get().n,0);
  const second=await flow.start({binding:makeBinding(),purpose:'sign-in',phone:'+910000000001'});
  assert.ok(second.state);
 }finally{db.close();}
});

