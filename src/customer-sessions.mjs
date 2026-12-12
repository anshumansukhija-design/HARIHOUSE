import {randomBytes,timingSafeEqual} from 'node:crypto';
import {digest,fail,transaction} from './catalogue.mjs';
import {publicOrigin} from './sitemap.mjs';
import {googleCustomerFlow} from './google-customer-flow.mjs';
import {revokeCustomerIdentityIntents} from './customer-identities.mjs';

const cookieName='__Host-hari-customer';
const ttl=60*60_000;
const opaque=/^[a-f0-9]{64}$/;
const randomToken=()=>randomBytes(32).toString('hex');
const tokenHash=value=>digest('hari-customer-session-v1:'+value);
const formatCookie=(value,maxAge)=>cookieName+'='+value+'; Path=/; Max-Age='+maxAge+'; Secure; HttpOnly; SameSite=Lax';

export function migrateCustomerSessions(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS customer_live_sessions(
   hash TEXT PRIMARY KEY,
   account_id TEXT NOT NULL REFERENCES customer_identity_accounts(id),
   csrf TEXT NOT NULL, authenticated_ms INTEGER NOT NULL, expires_ms INTEGER NOT NULL,
   CHECK(expires_ms>authenticated_ms)
 ) STRICT;
 CREATE INDEX IF NOT EXISTS customer_session_expiry ON customer_live_sessions(expires_ms);
 `);
}
function readToken(header){
 if(typeof header!=='string')return null;
 const entries=header.split(';').map(v=>v.trim()).filter(v=>v.startsWith(cookieName+'='));
 const value=entries.length===1?entries[0].slice(cookieName.length+1):null;
 return opaque.test(value??'')?value:null;
}

export function readLiveCustomerSession(db,cookieHeader,now){
 const token=readToken(cookieHeader);
 if(!token)return null;
 return db.prepare(`SELECT account_id AS accountId,csrf,authenticated_ms AS authenticatedAt,expires_ms AS expiresAt
  FROM customer_live_sessions WHERE hash=? AND expires_ms>?`).get(tokenHash(token),now)??null;
}

// Internal only: this is reachable exclusively after the trusted provider flow
// returns a completed sign-in or registration, not from a request account ID.
function issueCustomerSession(db,accountId,cookieHeader,now){
 const token=randomToken(),csrf=randomToken(),previous=readToken(cookieHeader);
 return transaction(db,()=>{
  db.prepare('DELETE FROM customer_live_sessions WHERE expires_ms<=?').run(now);
  if(previous)db.prepare('DELETE FROM customer_live_sessions WHERE hash=?').run(tokenHash(previous));
  db.prepare('INSERT INTO customer_live_sessions VALUES(?,?,?,?,?)').run(tokenHash(token),accountId,csrf,now,now+ttl);
  return formatCookie(token,ttl/1000);
 });
}

// Receives only the internal result of a trusted, completed provider flow.
export function acceptVerifiedCustomerSession(db,result,cookieHeader,now){
 if(!['known-account','created-account'].includes(result.status))return {status:result.status,setCookie:null};
 return {status:result.status,setCookie:issueCustomerSession(db,result.accountId,cookieHeader,now)};
}

// The future HTTPS route supplies the configured store origin and server-owned
// browser binding; neither should be derived from a user-specified URL.
export function signOutLiveCustomer(db,{cookieHeader,csrf,requestOrigin,storeOrigin,binding},now){
 const expected=publicOrigin(storeOrigin);
 if(!expected||requestOrigin!==expected)throw fail(403,'Open your account to sign out.');
 return transaction(db,()=>{
  const session=readLiveCustomerSession(db,cookieHeader,now);
  if(!session)throw fail(401,'This customer session has ended.');
  if(typeof csrf!=='string'||!opaque.test(csrf)||!timingSafeEqual(Buffer.from(csrf),Buffer.from(session.csrf)))
   throw fail(403,'Open your account to sign out.');
  db.prepare('DELETE FROM customer_live_sessions WHERE hash=?').run(tokenHash(readToken(cookieHeader)));
  revokeCustomerIdentityIntents(db,binding);
  return formatCookie('',0);
 });
}

// An adapter for a future HTTPS callback, not an HTTP route. No production
// application calls this builder until an owner-approved provider is wired.
export function googleCustomerSessionFlow(db,options,now=Date.now){
 const provider=googleCustomerFlow(db,options,now);
 const session=cookieHeader=>readLiveCustomerSession(db,cookieHeader,now());
 return Object.freeze({
  start({binding,purpose,cookieHeader}){
   return provider.start({binding,purpose,session:session(cookieHeader)});
  },
  async finish({binding,state,code,cookieHeader}){
   const result=await provider.finish({binding,state,code,readSession:()=>session(cookieHeader)});
   return acceptVerifiedCustomerSession(db,result,cookieHeader,now());
  },
 });
}

