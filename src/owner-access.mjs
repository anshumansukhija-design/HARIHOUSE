import {randomBytes,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {audit,digest,fail,token,transaction} from './catalogue.mjs';

const derive=promisify(scrypt);
const dummySalt=randomBytes(16);
const dummyHash=Buffer.alloc(32);
const operatorName=/^[a-z][a-z0-9-]{0,31}$/;
const recoveryFormat=/^[a-f0-9]{64}$/;
const recoveryDigest=code=>Buffer.from(digest('hari-house-owner-recovery-v1:'+code),'hex');
const windowMs=15*60*1000;
let busy=false;

export function migrateOwnerAccess(db){
 db.exec(`
  CREATE TABLE IF NOT EXISTS owner_passphrases (
    actor TEXT PRIMARY KEY REFERENCES operators(name), salt BLOB NOT NULL, verifier BLOB NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS owner_enrollment (
    session_hash TEXT PRIMARY KEY REFERENCES sessions(hash) ON DELETE CASCADE, until_ms INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS owner_recovery (
    actor TEXT PRIMARY KEY REFERENCES operators(name),
    verifier BLOB NOT NULL CHECK(length(verifier)=32)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS owner_recovery_budget (
    id INTEGER PRIMARY KEY CHECK(id=1), started INTEGER NOT NULL, attempts INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS owner_login_budget (
    id INTEGER PRIMARY KEY CHECK(id=1), started INTEGER NOT NULL, attempts INTEGER NOT NULL
  ) STRICT;
 `);
}

export function issueSession(db,actor,ticket=false){
 const secret=token(), hash=digest(secret),now=Date.now();
 db.prepare('DELETE FROM sessions WHERE expires<=?').run(now);
 db.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(hash,actor,token(),now+3600000);
 db.prepare("INSERT INTO recent_owner_auth SELECT ?,? FROM operators WHERE name=? AND role='owner'").run(hash,now+300000,actor);
 if(ticket)db.prepare("INSERT INTO owner_enrollment SELECT ?,? FROM operators WHERE name=? AND role='owner'").run(hash,now+300000,actor);
 audit(db,actor,'sign-in',actor,0);
 return secret;
}

function canEnroll(db,actor,hash){
 return !!db.prepare(`SELECT 1 FROM owner_enrollment e JOIN sessions s ON s.hash=e.session_hash
  JOIN operators o ON o.name=s.actor WHERE s.hash=? AND s.actor=? AND o.role='owner' AND min(e.until_ms,s.expires)>?`)
  .get(hash,actor,Date.now());
}

export function enrollmentOpen(db,user,hash){
 if(user.role!=='owner')throw fail(403,'Owner access required.');
 return canEnroll(db,user.name,hash);
}

async function verifier(passphrase,salt){
 if(busy)throw fail(429,'Please try again later.');
 busy=true;
 try{return await derive(passphrase,salt,32,{N:131072,r:8,p:1,maxmem:192*1024*1024});}
 finally{busy=false;}
}

function newPassphrase(form){
 const value=form.get('passphrase')??'';
 if([...value].length<15||Buffer.byteLength(value)>256||value!==form.get('confirm'))
  throw fail(422,'Use matching passphrases of at least 15 characters and at most 256 UTF-8 bytes.');
 return value;
}

function replaceCredentials(db,actor,salt,result,code,action){
 db.prepare('INSERT INTO owner_passphrases VALUES(?,?,?) ON CONFLICT(actor) DO UPDATE SET salt=excluded.salt,verifier=excluded.verifier').run(actor,salt,result);
 db.prepare('DELETE FROM owner_recovery WHERE actor=?').run(actor);
 if(code)db.prepare('INSERT INTO owner_recovery VALUES(?,?)').run(actor,recoveryDigest(code));
 db.prepare('DELETE FROM sessions WHERE actor=?').run(actor);
 db.prepare('DELETE FROM tickets WHERE actor=?').run(actor);
 db.exec('DELETE FROM owner_login_budget; DELETE FROM owner_recovery_budget');
 audit(db,actor,action,actor,0);
}

export async function enroll(db,user,hash,form){
 const requireFresh=()=>{if(!enrollmentOpen(db,user,hash))throw fail(403,'Sign in with a fresh owner ticket to set a passphrase.');};
 requireFresh();
 const value=newPassphrase(form),salt=randomBytes(16),result=await verifier(value,salt);
 const code=form.get('recovery')==='1'?token():null;
 return transaction(db,()=>{
  requireFresh();
  replaceCredentials(db,user.name,salt,result,code,'set-local-passphrase');
  return code;
 });
}

export async function recoverOwner(db,form){
 const denied=()=>fail(401,'Invalid operator name or recovery code.');
 const name=form.get('name')??'',code=form.get('code')??'';
 if(!operatorName.test(name)||!recoveryFormat.test(code))throw denied();
 const value=newPassphrase(form);
 if(busy)throw fail(429,'Please try again later.');
 const now=Date.now();
 transaction(db,()=>{
  const budget=db.prepare('SELECT * FROM owner_recovery_budget WHERE id=1').get();
  if(!budget||budget.started+windowMs<=now){
   db.prepare('INSERT OR REPLACE INTO owner_recovery_budget VALUES(1,?,1)').run(now);
   return;
  }
  if(budget.attempts>=8)throw fail(429,'Please try again later.');
  db.exec('UPDATE owner_recovery_budget SET attempts=attempts+1 WHERE id=1');
 });
 const read=db.prepare("SELECT r.verifier FROM owner_recovery r JOIN operators o ON r.actor=o.name JOIN owner_passphrases p ON p.actor=o.name WHERE o.name=? AND o.role='owner'");
 const presented=recoveryDigest(code);
 const verifyCode=()=>{
  const found=read.get(name);
  if(!timingSafeEqual(presented,found?.verifier??dummyHash)||!found)throw denied();
 };
 verifyCode();
 const salt=randomBytes(16),result=await verifier(value,salt),next=token();
 return transaction(db,()=>{
  verifyCode();
  replaceCredentials(db,name,salt,result,next,'recover-local-owner');
  return next;
 });
}

export async function passphraseLogin(db,form){
 const denied=()=>fail(401,'Invalid operator name or passphrase.');
 const name=form.get('name')??'',value=form.get('passphrase')??'';
 if(!operatorName.test(name)||!value||Buffer.byteLength(value)>256)throw denied();
 if(busy)throw fail(429,'Please try again later.');
 const now=Date.now();
 // Reserve an attempt before asynchronous work. One shared row bounds unknown-name traffic.
 const started=transaction(db,()=>{
  const row=db.prepare('SELECT * FROM owner_login_budget WHERE id=1').get();
  if(!row||row.started+windowMs<=now){
   db.prepare('INSERT OR REPLACE INTO owner_login_budget VALUES(1,?,1)').run(now);
   return now;
  }
  if(row.attempts>=8)throw fail(429,'Please try again later.');
  db.exec('UPDATE owner_login_budget SET attempts=attempts+1 WHERE id=1');
  return row.started;
 });
 const lookup=db.prepare("SELECT salt,verifier FROM owner_passphrases JOIN operators ON actor=name WHERE name=? AND role='owner'");
 const stored=lookup.get(name);
 const candidate=await verifier(value,stored?.salt??dummySalt);
 return transaction(db,()=>{
  const current=lookup.get(name);
  if(!timingSafeEqual(candidate,current?.verifier??dummyHash)||!current)throw denied();
  db.prepare('UPDATE owner_login_budget SET attempts=max(0,attempts-1) WHERE started=?').run(started);
  return issueSession(db,name);
 });
}
