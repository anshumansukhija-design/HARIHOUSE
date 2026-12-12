import {createHmac,randomBytes,randomInt,timingSafeEqual} from 'node:crypto';
import {audit,fail,transaction} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';
import {sendLocalSample} from './smtp-sample.mjs';

const retryMs=30_000, globalMs=5_000,limit=5;
const scopes={all:"All demo checkout orders",cod:"Cash-on-delivery simulation only"};
const keyPattern=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function migrateCheckoutOtp(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS checkout_otp_settings(
   id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL,
   enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), last_sent INTEGER
 ) STRICT;
 INSERT OR IGNORE INTO checkout_otp_settings(id,revision,enabled,last_sent) VALUES(1,1,0,NULL);
 CREATE TABLE IF NOT EXISTS checkout_otp_secret(id INTEGER PRIMARY KEY CHECK(id=1),secret TEXT NOT NULL) STRICT;
 CREATE TABLE IF NOT EXISTS checkout_otp_challenges(
   request_key TEXT PRIMARY KEY REFERENCES demo_holds(request_key),
   answer TEXT NOT NULL,
   sent_ms INTEGER NOT NULL,
   expires_ms INTEGER NOT NULL,
   attempts INTEGER NOT NULL DEFAULT 0,
   ready INTEGER NOT NULL DEFAULT 0 CHECK(ready IN (0,1)),
   verified INTEGER NOT NULL DEFAULT 0 CHECK(verified IN (0,1))
 ) STRICT;`);
 transaction(db,()=>{
  const cols=db.prepare('PRAGMA table_info(checkout_otp_settings)').all();
  if(!cols.some(c=>c.name==='scope'))
   db.exec("ALTER TABLE checkout_otp_settings ADD COLUMN scope TEXT NOT NULL DEFAULT 'all' CHECK(scope IN ('all','cod'))");
 });
 db.prepare('INSERT OR IGNORE INTO checkout_otp_secret VALUES(1,?)').run(randomBytes(32).toString('hex'));
}
function state(db){return db.prepare('SELECT * FROM checkout_otp_settings WHERE id=1').get();}
export function checkoutOtpPolicy(db,demoMode,choice='none'){
 if(!demoMode)return false;
 const row=state(db);
 return row.enabled===1&&(row.scope==='all'||choice==='cod-demo');
}
export function checkoutOtpForHold(db,key,now,demoMode){
 const expires=verifyHold(db,key,now);
 const saved=db.prepare('SELECT quote_json FROM demo_hold_delivery WHERE request_key=?').get(key);
 const choice=saved?JSON.parse(saved.quote_json).paymentDemo:undefined;
 return {required:checkoutOtpPolicy(db,demoMode,choice),expires};
}
export function saveCheckoutOtp(db,user,form,available){
 if(user.role!=='owner')throw fail(403,'Only the owner can change checkout OTP settings.');
 return transaction(db,()=>{
  const s=state(db);
  if(form.get('revision')!==String(s.revision))throw fail(409,'OTP settings changed. Reopen the form.');
  const enabled=form.get('enabled')==='on';
  if(enabled&&!available)throw fail(422,'Local demo mode and the SMTP capture are required.');
  const scope=form.get('scope')??s.scope;
  if(!Object.hasOwn(scopes,scope))throw fail(422,'Choose a valid checkout OTP scope.');
  db.prepare('UPDATE checkout_otp_settings SET revision=revision+1,enabled=?,scope=? WHERE id=1').run(Number(enabled),scope);
  if(Boolean(s.enabled)!==enabled||s.scope!==scope)db.prepare('DELETE FROM checkout_otp_challenges').run();
  audit(db,user.name,'demo-checkout-otp-settings','checkout-otp',s.revision+1);
 });
}
export function checkoutOtpPanel(db,user,available,demoMode){
 const s=state(db);
 return `<p>Separate from customer sign-in and staff codes. This verifies only a reserved basket for a signed-in demo shopper, not a phone number or cash-on-delivery payment.</p>
 <p>Status: <strong>${checkoutOtpPolicy(db,demoMode,'cod-demo')?scopes[s.scope]:'Off'}</strong>. ${available?'Local capture configured.':'Local demo mode and the test inbox are required to enable verification.'}</p>
 ${user.role==='owner'?`<form method="post" action="/admin/checkout-otp/save">
 <input type="hidden" name="csrf" value="${h(user.csrf)}"><input type="hidden" name="revision" value="${s.revision}">
 <label><input type="checkbox" name="enabled" ${s.enabled?'checked':''} ${!available&&!s.enabled?'disabled':''}> Require a sample OTP before confirming a demo order</label>
 <label><span id="otp-scope-label">Require a code for</span><select name="scope" aria-labelledby="otp-scope-label">
 ${Object.entries(scopes).map(([key,label])=>`<option value="${key}" ${s.scope===key?'selected':''}>${label}</option>`).join('')}
 </select></label>
 <p>The cash-on-delivery choice is controlled separately in <a href="/admin/demo-payment">Demo payment</a>.</p>
 <button>Save demo OTP policy</button></form>`:''}`;
}
function validKey(key){if(typeof key!=='string'||!keyPattern.test(key.startsWith('acct-')?key.slice(5):key))throw fail(400,'Missing or invalid checkout key.');}
function verifyHold(db,key,now){
 const row=db.prepare("SELECT expires_ms FROM demo_holds WHERE request_key=? AND status='held' AND expires_ms>?").get(key,now);
 if(!row)throw fail(410,'Review the cart again. This demo stock hold is no longer active.');
 return row.expires_ms;
}
function answer(db,key,code){
 const secret=db.prepare('SELECT secret FROM checkout_otp_secret WHERE id=1').get().secret;
 return createHmac('sha256',Buffer.from(secret,'hex')).update('guest-checkout-v1:'+key+':'+code).digest();
}
export async function sendCheckoutOtp(db,key,port,now){
 validKey(key);
 if(port===null)throw fail(503,'The local OTP test inbox has not been configured.');
 const start=now(),code=String(randomInt(1000000)).padStart(6,'0');
 transaction(db,()=>{
  const exp=verifyHold(db,key,start);
  const previous=db.prepare('SELECT sent_ms,verified FROM checkout_otp_challenges WHERE request_key=?').get(key);
  if(previous?.verified)throw fail(409,'This active demo basket is already verified.');
  if(previous&&start-previous.sent_ms<retryMs)throw fail(429,'Wait 30 seconds before asking for another sample checkout code.');
  const last=state(db).last_sent;
  if(last!==null&&start-last<globalMs)throw fail(429,'Wait a few seconds before requesting a sample code.');
  db.prepare('UPDATE checkout_otp_settings SET last_sent=? WHERE id=1').run(start);
  db.prepare(`INSERT INTO checkout_otp_challenges(request_key,answer,sent_ms,expires_ms) VALUES(?,?,?,?)
   ON CONFLICT(request_key) DO UPDATE SET answer=excluded.answer,sent_ms=excluded.sent_ms,expires_ms=excluded.expires_ms,attempts=0,ready=0,verified=0`)
   .run(key,answer(db,key,code).toString('hex'),start,exp);
 });
 try{await sendLocalSample(port,{subject:'Signed-in demo checkout code',body:'Demo checkout code: '+code+'\nUse only to verify the current demo basket. This code becomes invalid when the basket hold expires.'});}
 catch{throw fail(503,'The local test inbox did not accept the sample checkout code.');}
 const updated=db.prepare('UPDATE checkout_otp_challenges SET ready=1 WHERE request_key=? AND sent_ms=? AND expires_ms>?').run(key,start,now());
 if(!updated.changes)throw fail(410,'The sample checkout code or cart hold expired.');
}
export function verifyCheckoutOtp(db,key,code,now){
 validKey(key);
 if(typeof code!=='string'||!/^\d{6}$/.test(code))throw fail(422,'Enter the six-digit checkout code.');
 const result=transaction(db,()=>{
  verifyHold(db,key,now);
  const row=db.prepare('SELECT * FROM checkout_otp_challenges WHERE request_key=? AND expires_ms>? AND ready=1').get(key,now);
  if(!row||row.attempts>=limit)return false;
  if(row.verified)return timingSafeEqual(Buffer.from(row.answer,'hex'),answer(db,key,code));
  if(!timingSafeEqual(Buffer.from(row.answer,'hex'),answer(db,key,code))){
   db.prepare('UPDATE checkout_otp_challenges SET attempts=attempts+1 WHERE request_key=?').run(key);
   return false;
  }
  db.prepare('UPDATE checkout_otp_challenges SET verified=1 WHERE request_key=?').run(key);
  return true;
 });
 if(!result)throw fail(401,'Checkout code was invalid, expired, used or reached its attempt limit.');
}
export function assertCheckoutOtp(db,key,now){
 verifyHold(db,key,now);
 const valid=db.prepare('SELECT 1 FROM checkout_otp_challenges WHERE request_key=? AND ready=1 AND verified=1 AND expires_ms>?').get(key,now);
 if(!valid)throw fail(428,'Verify the sample checkout code before confirming.');
}
