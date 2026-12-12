import {randomBytes,randomUUID} from 'node:crypto';
import {digest,fail,transaction} from './catalogue.mjs';

const proofLife=5*60_000;
const opaque=/^[a-f0-9]{64}$/;
const purposes=new Set(['sign-in','register','link']);
const providers=new Set(['google','phone']);
const newToken=()=>randomBytes(32).toString('hex');
const bindingHash=s=>digest('customer-provider-binding:'+s);
const stateHash=s=>digest('customer-provider-intent:'+s);

export function migrateCustomerIdentities(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS customer_identity_accounts(
  id TEXT PRIMARY KEY, created_ms INTEGER NOT NULL
 ) STRICT;
 CREATE TABLE IF NOT EXISTS customer_provider_identities(
  provider TEXT NOT NULL CHECK(provider IN ('google','phone')),
  authority TEXT NOT NULL, subject TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES customer_identity_accounts(id),
  linked_ms INTEGER NOT NULL, PRIMARY KEY(provider,authority,subject),
  UNIQUE(account_id,provider)
 ) STRICT;
 CREATE TABLE IF NOT EXISTS customer_provider_intents(
  state_hash TEXT PRIMARY KEY, binding_hash TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK(purpose IN ('sign-in','register','link')),
  provider TEXT NOT NULL CHECK(provider IN ('google','phone')),
  nonce_hash TEXT NOT NULL, account_id TEXT REFERENCES customer_identity_accounts(id), expires_ms INTEGER NOT NULL,
  CHECK((purpose='link')=(account_id IS NOT NULL))
 ) STRICT;
 CREATE INDEX IF NOT EXISTS customer_intent_expiry ON customer_provider_intents(expires_ms);
 CREATE UNIQUE INDEX IF NOT EXISTS customer_one_intent_per_provider ON customer_provider_intents(binding_hash,provider);
 `);
}

export function requireFreshLink(db,session,now){
 if(!session?.accountId||!Number.isSafeInteger(session.authenticatedAt)||session.authenticatedAt>now||now-session.authenticatedAt>=proofLife||
  !db.prepare('SELECT 1 FROM customer_identity_accounts WHERE id=?').get(session.accountId))
  throw fail(403,'Sign in again to link a sign-in method.');
 return session.accountId;
}

export function linkedCustomerMethods(db,accountId){
 return db.prepare('SELECT provider FROM customer_provider_identities WHERE account_id=? ORDER BY provider')
  .all(accountId).map(row=>row.provider);
}

// Internal only. The future adapter supplies a server-owned browser binding, and
// for linking a freshly authenticated live customer context. No HTTP handler calls this yet.
export function startCustomerIdentity(db,{provider,purpose,binding,session=null},now){
 if(!providers.has(provider)||!purposes.has(purpose)||!opaque.test(binding??''))
  throw fail(422,'Choose a supported customer sign-in method.');
 const state=newToken(),nonce=newToken(),hash=bindingHash(binding);
 return transaction(db,()=>{
  const accountId=purpose==='link'?requireFreshLink(db,session,now):null;
  db.prepare('DELETE FROM customer_provider_intents WHERE expires_ms<=?').run(now);
  db.prepare('DELETE FROM customer_provider_intents WHERE binding_hash=? AND provider=?').run(hash,provider);
  db.prepare('INSERT INTO customer_provider_intents VALUES(?,?,?,?,?,?,?)')
   .run(stateHash(state),hash,purpose,provider,digest(nonce),accountId,now+proofLife);
  return {state,nonce};
 });
}

export function revokeCustomerIdentityIntents(db,binding){
 if(typeof binding!=='string'||!opaque.test(binding))throw fail(403,'Open your account before changing this sign-in session.');
 db.prepare('DELETE FROM customer_provider_intents WHERE binding_hash=?').run(bindingHash(binding));
}

const failure=()=>fail(401,'Invalid or expired customer sign-in attempt.');
export function readCustomerIdentityIntent(db,{state,binding,provider,session=null},now){
 if(!opaque.test(state??'')||!opaque.test(binding??''))throw failure();
 const intent=db.prepare('SELECT * FROM customer_provider_intents WHERE state_hash=? AND binding_hash=? AND expires_ms>?')
  .get(stateHash(state),bindingHash(binding),now);
 if(!intent||intent.provider!==provider)throw failure();
 if(intent.purpose==='link'&&requireFreshLink(db,session,now)!==intent.account_id)throw failure();
 return intent;
}

function stableIdentity(assertion){
 if(assertion?.verified!==true||!providers.has(assertion.provider)||
  typeof assertion.subject!=='string'||!/^[!-~]{1,255}$/.test(assertion.subject))
  throw failure();
 if(assertion.provider==='google'){
  if(!['accounts.google.com','https://accounts.google.com'].includes(assertion.issuer))throw failure();
  return {provider:'google',authority:'https://accounts.google.com',subject:assertion.subject};
 }
 // The future SMS adapter must verify the challenge and give a stable,
 // non-reassigned provider subject. A raw phone number is not an account identifier.
 if(typeof assertion.issuer!=='string'||!/^phone:[a-z0-9-]{1,60}$/.test(assertion.issuer)||
    assertion.stableSubject!==true||!/^[a-zA-Z0-9_:-]+$/.test(assertion.subject)||/^[\d-]+$/.test(assertion.subject))
  throw failure();
 return {provider:'phone',authority:assertion.issuer,subject:assertion.subject};
}

// Internal post-verification boundary, not a provider verifier. The caller must
// authenticate the assertion with the provider before invoking this function,
// including signature, audience and lifetime for Google and proof of the bound
// challenge for phone. Browser-supplied claims must never be passed through.
export function finishVerifiedCustomerIdentity(db,{state,binding,assertion,session=null},now){
 if(!opaque.test(state??'')||!opaque.test(binding??'')||!opaque.test(assertion?.nonce??''))throw failure();
 const {provider,authority,subject}=stableIdentity(assertion);
 const key=stateHash(state);
 return transaction(db,()=>{
  const intent=readCustomerIdentityIntent(db,{state,binding,provider,session},now);
  if(intent.nonce_hash!==digest(assertion.nonce))throw failure();
  const find=db.prepare('SELECT account_id FROM customer_provider_identities WHERE provider=? AND authority=? AND subject=?');
  const existing=find.get(provider,authority,subject);
  if(intent.purpose==='link'){
   const target=intent.account_id;
   db.prepare('DELETE FROM customer_provider_intents WHERE state_hash=?').run(key);
   if(existing)return existing.account_id===target?{status:'linked',accountId:target}:{status:'identity-unavailable'};
   if(db.prepare('SELECT 1 FROM customer_provider_identities WHERE account_id=? AND provider=?').get(target,provider))
    return {status:'identity-unavailable'};
   db.prepare('INSERT INTO customer_provider_identities VALUES(?,?,?,?,?)').run(provider,authority,subject,target,now);
   return {status:'linked',accountId:target};
  }
  db.prepare('DELETE FROM customer_provider_intents WHERE state_hash=?').run(key);
  if(existing)return {status:'known-account',accountId:existing.account_id};
  if(intent.purpose==='sign-in')return {status:'not-registered'};
  const id=randomUUID();
  db.prepare('INSERT INTO customer_identity_accounts VALUES(?,?)').run(id,now);
  db.prepare('INSERT INTO customer_provider_identities VALUES(?,?,?,?,?)').run(provider,authority,subject,id,now);
  return {status:'created-account',accountId:id};
 });
}

