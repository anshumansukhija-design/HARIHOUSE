import {digest,fail,transaction} from './catalogue.mjs';
import {startCustomerIdentity,readCustomerIdentityIntent,finishVerifiedCustomerIdentity,requireFreshLink} from './customer-identities.mjs';

const opaque=/^[a-f0-9]{64}$/;
const issuerFormat=/^phone:[a-z0-9-]{1,60}$/;
const handleFormat=/^[a-zA-Z0-9_-]{16,160}$/;
const synthetic=/^\+910000000[0-9]{3}$/;
const codeFormat=/^[0-9]{6}$/;
const resendDelay=30_000,attemptLimit=5,sendLimit=3,globalLimit=12,minute=60_000;

export function migratePhonePreview(db){
 db.exec(`
  CREATE TABLE IF NOT EXISTS customer_phone_challenges(
   state_hash TEXT PRIMARY KEY REFERENCES customer_provider_intents(state_hash) ON DELETE CASCADE,
   handle TEXT, sent_ms INTEGER NOT NULL, sends INTEGER NOT NULL,
   attempts INTEGER NOT NULL DEFAULT 0, busy INTEGER NOT NULL CHECK(busy IN (0,1))
  ) STRICT;
  CREATE TABLE IF NOT EXISTS customer_phone_send_limits(
   binding_hash TEXT PRIMARY KEY, sent_ms INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS customer_phone_global_limit(
   id INTEGER PRIMARY KEY CHECK(id=1), window_ms INTEGER NOT NULL, count INTEGER NOT NULL
  ) STRICT;
 `);
}

function sendBudget(db,binding,now){
 const key=digest('hari-phone-preview-rate:'+binding);
 const last=db.prepare('SELECT sent_ms FROM customer_phone_send_limits WHERE binding_hash=?').get(key);
 if(last&&last.sent_ms+resendDelay>now)throw fail(429,'Wait 30 seconds before requesting another test code.');
 const global=db.prepare('SELECT window_ms,count FROM customer_phone_global_limit WHERE id=1').get();
 if(global&&global.window_ms+minute>now){
  if(global.count>=globalLimit)throw fail(429,'Too many test code requests. Try again shortly.');
  db.exec('UPDATE customer_phone_global_limit SET count=count+1 WHERE id=1');
 }else db.prepare('INSERT OR REPLACE INTO customer_phone_global_limit VALUES(1,?,1)').run(now);
 db.prepare('DELETE FROM customer_phone_send_limits WHERE sent_ms<=?').run(now-resendDelay);
 db.prepare('INSERT INTO customer_phone_send_limits VALUES(?,?)').run(key,now);
}

// Offline-preview bridge only. The caller provides an isolated synthetic provider,
// never a live SMS transport. The service stores no phone number or OTP.
export function phonePreviewFlow(db,{issuer,provider},now=Date.now){
 if(typeof issuer!=='string'||!issuerFormat.test(issuer)||
    !['start','resend','verify'].every(method=>typeof provider?.[method]==='function'))
  throw fail(503,'Test phone sign-in is not configured.');
 function row(state,binding,session){
  const intent=readCustomerIdentityIntent(db,{state,binding,provider:'phone',session},now());
  const challenge=db.prepare('SELECT * FROM customer_phone_challenges WHERE state_hash=?').get(intent.state_hash);
  if(!challenge)throw fail(401,'Request a new test code.');
  return {intent,challenge};
 }
 function finishSend(key,handle){
  if(typeof handle!=='string'||!handleFormat.test(handle))throw fail(503,'The test provider could not issue a code.');
  const changed=db.prepare('UPDATE customer_phone_challenges SET handle=?,busy=0 WHERE state_hash=? AND busy=1').run(handle,key);
  if(!changed.changes)throw fail(401,'Request a new test code.');
 }
 function unlock(key){db.prepare('UPDATE customer_phone_challenges SET busy=0 WHERE state_hash=?').run(key);}
 return Object.freeze({
  async start({binding,purpose,phone,readSession=()=>null}){
   if(!opaque.test(binding??'')||!['sign-in','register','link'].includes(purpose)||typeof phone!=='string'||!synthetic.test(phone))
    throw fail(422,'Use a sample number such as +910000000001, not a real phone number.');
   const clock=now(),session=readSession();
   if(purpose==='link')requireFreshLink(db,session,clock);
   transaction(db,()=>sendBudget(db,binding,clock));
   const {state,nonce}=startCustomerIdentity(db,{provider:'phone',purpose,binding,session},clock);
   const intent=readCustomerIdentityIntent(db,{state,binding,provider:'phone',session},clock),key=intent.state_hash;
   db.prepare('INSERT INTO customer_phone_challenges(state_hash,handle,sent_ms,sends,busy) VALUES(?,NULL,?,1,1)').run(key,clock);
   try{finishSend(key,(await provider.start({phone,nonce}))?.handle);}
   catch{unlock(key);throw fail(503,'The test provider could not issue a code. Try again after 30 seconds.');}
   return {state};
  },
  status({binding,state,readSession=()=>null}){
   const {intent,challenge}=row(state,binding,readSession());
   return {expiresAt:intent.expires_ms,resendAt:challenge.sent_ms+resendDelay,
    attemptsRemaining:attemptLimit-challenge.attempts,resendsRemaining:sendLimit-challenge.sends};
  },
  async resend({binding,state,readSession=()=>null}){
   const {intent,challenge}=transaction(db,()=>{
    const data=row(state,binding,readSession()),{challenge:c}=data;
    if(c.busy||!c.handle||c.attempts>=attemptLimit||c.sends>=sendLimit)
     throw fail(409,'You cannot resend this test code. Start again if needed.');
    const clock=now();
    sendBudget(db,binding,clock);
    db.prepare('UPDATE customer_phone_challenges SET sent_ms=?,sends=sends+1,busy=1 WHERE state_hash=?').run(clock,data.intent.state_hash);
    return data;
   });
   try{finishSend(intent.state_hash,(await provider.resend({handle:challenge.handle}))?.handle);}
   catch{
    db.prepare('UPDATE customer_phone_challenges SET handle=NULL,busy=0 WHERE state_hash=?').run(intent.state_hash);
    throw fail(503,'The test provider could not resend the code. Start again after 30 seconds.');
   }
  },
  async verify({binding,state,code,readSession=()=>null}){
   if(typeof code!=='string'||!codeFormat.test(code))throw fail(422,'Enter the six-digit test code.');
   const {intent,challenge}=transaction(db,()=>{
    const data=row(state,binding,readSession()),{challenge:c}=data;
    if(c.attempts>=attemptLimit)throw fail(429,'Too many attempts. Request a new test code.');
    if(c.busy||!c.handle)throw fail(409,'The test code is not available. Try again.');
    db.prepare('UPDATE customer_phone_challenges SET busy=1,attempts=attempts+1 WHERE state_hash=?').run(data.intent.state_hash);
    return data;
   });
   try{
    let proof;
    try{proof=await provider.verify({handle:challenge.handle,code});}
    catch{throw fail(503,'The test provider could not verify the code.');}
    if(proof?.verified!==true||proof.issuer!==issuer)throw fail(401,'The test code was not accepted.');
    return finishVerifiedCustomerIdentity(db,{binding,state,session:readSession(),assertion:{provider:'phone',verified:true,issuer,
      stableSubject:proof.stableSubject,subject:proof.subject,nonce:proof.nonce}},now());
   }finally{unlock(intent.state_hash);}
  },
 });
}

