import {createHash,createHmac,randomBytes,randomInt,timingSafeEqual} from 'node:crypto';
import {fail,transaction} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';
import {sendLocalSample} from './smtp-sample.mjs';

const cooldown=30_000,life=5*60_000,maxAttempts=5,sessionLife=60*60_000;
const digest=s=>createHash('sha256').update(s).digest('hex');
const randomToken=()=>randomBytes(32).toString('hex');
const challengesCookie='__Host-hari-otp',sessionCookie='__Host-hari-shopper';

const profiles=Object.freeze({'sample-gardener':'Sample Gardener','sample-balcony':'Sample Balcony Gardener'});
const defaultProfile='sample-gardener';

export function migrateCustomerDemo(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS demo_shopper_profiles(
  id TEXT PRIMARY KEY, label TEXT NOT NULL
 ) STRICT;
 CREATE TABLE IF NOT EXISTS demo_customer_otp_secret(
  id INTEGER PRIMARY KEY CHECK(id=1),
  secret TEXT NOT NULL
 ) STRICT;
 CREATE TABLE IF NOT EXISTS demo_customer_otp_limit(
  id INTEGER PRIMARY KEY CHECK(id=1),
  last_sent INTEGER
 ) STRICT;
 INSERT OR IGNORE INTO demo_customer_otp_limit VALUES(1,NULL);
 CREATE TABLE IF NOT EXISTS demo_customer_challenges(
  hash TEXT PRIMARY KEY,
  answer TEXT NOT NULL,
  expires INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  ready INTEGER NOT NULL DEFAULT 0 CHECK(ready IN (0,1))
 ) STRICT;
 CREATE TABLE IF NOT EXISTS demo_customer_sessions(
  hash TEXT PRIMARY KEY,
  expires INTEGER NOT NULL
 ) STRICT;`);
 transaction(db,()=>{
  for(const [id,label] of Object.entries(profiles))db.prepare('INSERT OR IGNORE INTO demo_shopper_profiles VALUES(?,?)').run(id,label);
  for(const table of ['demo_customer_challenges','demo_customer_sessions']){
   const columns=db.prepare('PRAGMA table_info('+table+')').all();
   if(!columns.some(c=>c.name==='profile_id'))db.exec('ALTER TABLE '+table+' ADD COLUMN profile_id TEXT REFERENCES demo_shopper_profiles(id)');
  }
  if(!db.prepare('PRAGMA table_info(demo_customer_sessions)').all().some(c=>c.name==='csrf'))
   db.exec('ALTER TABLE demo_customer_sessions ADD COLUMN csrf TEXT');
  db.prepare('INSERT OR IGNORE INTO demo_customer_otp_secret VALUES(1,?)').run(randomToken());
 });
}

function answer(db,token,code){
 const key=db.prepare('SELECT secret FROM demo_customer_otp_secret WHERE id=1').get().secret;
 return createHmac('sha256',Buffer.from(key,'hex')).update('customer-signin-v1:'+token+':'+code).digest();
}
function received(req,name){
 const parts=(req.headers.cookie??'').split(';').map(v=>v.trim());
 const matching=parts.filter(p=>p.startsWith(name+'='));
 const value=matching.length===1?matching[0].slice(name.length+1):'';
 return /^[a-f0-9]{64}$/.test(value)?value:null;
}
function cookie(name,value,maxAge){
 return name+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+maxAge;
}
export function customerDemoAllowed(req,enabled){
 const host=req.headers.host??'';
 return Boolean(enabled&&/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)&&
  ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress));
}
async function readForm(req){
 const type=req.headers['content-type']??'';
 if(type.split(';')[0]!=='application/x-www-form-urlencoded')throw fail(415,'Use the local sign-in form.');
 let size=0;const chunks=[];
 for await(const chunk of req){size+=chunk.length;if(size>2048)throw fail(413,'Sign-in form too large.');chunks.push(chunk);}
 return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}
function current(db,token,now){
 if(!token)return null;
 return db.prepare('SELECT answer,attempts,profile_id FROM demo_customer_challenges WHERE profile_id IS NOT NULL AND hash=? AND ready=1 AND expires>?').get(digest(token),now);
}
export function shopperSession(db,req,now){
 const token=received(req,sessionCookie);
 if(!token)return null;
 return db.prepare(`SELECT p.id,p.label,s.csrf FROM demo_customer_sessions s JOIN demo_shopper_profiles p ON p.id=s.profile_id
  WHERE s.hash=? AND s.expires>? AND s.csrf IS NOT NULL`).get(digest(token),now)??null;
}

async function sendChallenge(db,port,now,profile){
 if(port===null)throw fail(503,'The local OTP test inbox has not been configured.');
 const issued=now(),token=randomToken(),code=String(randomInt(1000000)).padStart(6,'0'),hash=digest(token);
 transaction(db,()=>{
  const last=db.prepare('SELECT last_sent FROM demo_customer_otp_limit WHERE id=1').get().last_sent;
  if(last!==null&&issued-last<cooldown)throw fail(429,'Please wait 30 seconds before asking for another sample code.');
  db.prepare('UPDATE demo_customer_otp_limit SET last_sent=? WHERE id=1').run(issued);
  // One shared local inbox: a new code supersedes the previous outstanding one.
  db.prepare('DELETE FROM demo_customer_challenges').run();
  db.prepare('DELETE FROM demo_customer_sessions WHERE expires<=?').run(issued);
  db.prepare('INSERT INTO demo_customer_challenges(hash,answer,expires,profile_id) VALUES(?,?,?,?)')
   .run(hash,answer(db,token,code).toString('hex'),issued+life,profile);
 });
 try{await sendLocalSample(port,{subject:'Customer demo sign-in code',body:'Demo sign-in code: '+code+'\nUse only on the local Hari House test site. This code expires in five minutes.'});}
 catch{
  db.prepare('DELETE FROM demo_customer_challenges WHERE hash=?').run(hash);
  throw fail(503,'The local test inbox did not accept the sample code.');
 }
 const updated=db.prepare('UPDATE demo_customer_challenges SET ready=1 WHERE hash=? AND expires>?').run(hash,now());
 if(!updated.changes)throw fail(409,'This sample code expired or was replaced. Request another code.');
 return token;
}
function verifyCode(db,token,code,now){
 if(!/^\d{6}$/.test(code??''))throw fail(422,'Enter the six-digit code from the local test inbox.');
 return transaction(db,()=>{
  const row=current(db,token,now);
  if(!row||row.attempts>=maxAttempts)return {session:null,blocked:true};
  const ok=timingSafeEqual(Buffer.from(row.answer,'hex'),answer(db,token,code));
  if(!ok){
   db.prepare('UPDATE demo_customer_challenges SET attempts=attempts+1 WHERE hash=?').run(digest(token));
   return {session:null,blocked:row.attempts+1>=maxAttempts};
  }
  db.prepare('DELETE FROM demo_customer_challenges WHERE hash=?').run(digest(token));
  const session=randomToken();
  db.prepare('INSERT INTO demo_customer_sessions(hash,expires,profile_id,csrf) VALUES(?,?,?,?)').run(digest(session),now+sessionLife,row.profile_id,randomToken());
  return {session};
 });
}
function page(body){
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <title>Demo customer account | Hari House</title><meta name="robots" content="noindex, nofollow"><link rel="stylesheet" href="/shop.css"></head>
 <body><main class="wrap admin"><a href="/">Back to Hari House</a><h1>Demo customer account</h1>
 <p>Local demo only. No real email address or phone number is collected.</p>${body}</main></body></html>`;
}
function signInPanel(challenge,port){
 return (challenge&&challenge.attempts<maxAttempts?`<form method="post" action="/account/verify">
   <label>Six-digit sample code<input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" required></label>
   <button>Verify sample code</button></form>`:'<p>Request a sample code to start. Codes expire after five minutes.</p>')+
   (port===null?'<p>The local test inbox needs configuration.</p>':`<form method="post" action="/account/request"><label for="demo-shopper-profile">Demo shopper</label><select id="demo-shopper-profile" name="profile">${Object.entries(profiles).map(([id,label])=>`<option value="${id}"${challenge?.profile_id===id?' selected':''}>${h(label)}</option>`).join('')}</select><button>${challenge?'Resend sample code':'Send sample code'}</button></form><p>Sample delivery uses only the local test inbox. Resends are limited to once every 30 seconds.</p>`);
}

export async function customerDemo(db,req,res,path,headers,{enabled,port,now}){
 const secureHeaders={...headers,'Content-Type':'text/html; charset=utf-8','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'same-origin'};
 const reply=(status,html)=>res.writeHead(status,secureHeaders).end(page(html));
 const redirect=()=>res.writeHead(303,{...secureHeaders,Location:'/account'}).end();
 if(!customerDemoAllowed(req,enabled))return reply(404,'<p>Page unavailable.</p>');
 const token=received(req,challengesCookie),session=received(req,sessionCookie);
 try{
  if(req.method==='GET'&&path==='/account'){
   const shopper=shopperSession(db,req,now());
   if(shopper)return reply(200,`<p>Signed in as ${h(shopper.label)}.</p><p><a href="/tree-plan">Open account planting plan</a> · <a href="/saved">Open account Saved items</a> · <a href="/#cart">Open account cart</a> · <a href="/account/orders">My Orders</a></p><p>This test profile is separate from guest orders and staff access.</p><form method="post" action="/account/signout"><button>Sign out</button></form>`);
   return reply(200,signInPanel(current(db,token,now()),port));
  }
  if(req.method!=='POST')return reply(404,'<p>Page unavailable.</p>');
  const origin=req.headers.origin,host=req.headers.host;
  if(origin!=='http://'+host&&origin!=='https://'+host)throw fail(403,'Open the local sign-in page to continue.');
  const form=await readForm(req);
  if(path==='/account/request'){
   if(shopperSession(db,req,now()))return redirect();
   const profile=form.get('profile')??defaultProfile;
   if(!Object.hasOwn(profiles,profile))throw fail(422,'Choose a demo shopper.');
   const fresh=await sendChallenge(db,port,now,profile);
   res.setHeader('Set-Cookie',cookie(challengesCookie,fresh,life/1000));
   return redirect();
  }
  if(path==='/account/verify'){
   const result=verifyCode(db,token,form.get('code'),now());
   if(!result.session)throw fail(401,result.blocked?'This code expired, was replaced or reached the attempt limit. Request another code.':'The code was not accepted. Try again.');
   if(session)db.prepare('DELETE FROM demo_customer_sessions WHERE hash=?').run(digest(session));
   res.setHeader('Set-Cookie',[cookie(challengesCookie,'',0),cookie(sessionCookie,result.session,sessionLife/1000)]);
   return redirect();
  }
  if(path==='/account/signout'){
   if(session)db.prepare('DELETE FROM demo_customer_sessions WHERE hash=?').run(digest(session));
   res.setHeader('Set-Cookie',cookie(sessionCookie,'',0));
   return redirect();
  }
  return reply(404,'<p>Page unavailable.</p>');
 }catch(error){
  if(!error.status)throw error;
  return reply(error.status,`<p role="alert">${h(error.message)}</p><a href="/account">Back to sign-in</a>`);
 }
}
