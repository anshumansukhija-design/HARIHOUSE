import {createHash,createHmac} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,openDatabase} from '../src/server.mjs';
import {orderWriter} from '../src/order-writer.mjs';
import {transaction,fail as problem} from '../src/catalogue.mjs';
import {holdBasket,releaseBasket} from '../src/reservations.mjs';
import {demoCodEnabled,paymentChoice,paymentFields} from '../src/demo-payment.mjs';
import {normalizeCoupon,quoteDemoCheckout} from '../src/coupons.mjs';
import {checkoutOtpForHold,checkoutOtpPolicy,sendCheckoutOtp,verifyCheckoutOtp} from '../src/checkout-otp.mjs';
import {customerDemoAllowed} from '../src/customer-demo.mjs';
import {smtpPort} from '../src/smtp-sample.mjs';

// For historical, synthetic order fixtures in the regression suite only. The real app
// does not import this file and has no option that enables the retired endpoints.
const retired=new Set(['/api/demo-orders','/api/demo-holds','/api/demo-checkout-otp/send','/api/demo-checkout-otp/verify']);
const keyPattern=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const json=(res,status,value)=>res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}).end(JSON.stringify(value));

function fixtureTracking(db,id,retryKey,now){
 const token=createHmac('sha256','deterministic synthetic test fixtures only').update(id+':'+retryKey).digest('hex');
 const hash=createHash('sha256').update(token).digest('hex');
 db.prepare('INSERT OR IGNORE INTO order_tracking_links VALUES(?,?,?)').run(id,hash,now+30*86_400_000);
 return '/track#'+token;
}

async function body(req){
 if(!/^application\/json(?:\s*;|\s*$)/i.test(req.headers['content-type']||''))throw problem(415,'Expected JSON.');
 const chunks=[];let length=0;
 for await(const chunk of req){length+=chunk.length;if(length>8192)throw problem(413,'Order is too large.');chunks.push(chunk);}
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{throw problem(400,'Invalid JSON.')}
}
function normalize(data){
 if(!Array.isArray(data?.items)||data.items.length<1||data.items.length>12)throw problem(400,'Choose 1 to 12 products.');
 const seen=new Set();
 return data.items.map(item=>{
  if(!item||typeof item.id!=='string'||!/^[a-z][a-z0-9-]{0,39}$/.test(item.id)||seen.has(item.id)||!Number.isInteger(item.quantity)||item.quantity<1||item.quantity>99)
   throw problem(400,'Each product must appear once and have a quantity from 1 to 99.');
  seen.add(item.id);return {id:item.id,quantity:item.quantity};
 }).sort((a,b)=>a.id.localeCompare(b.id));
}
export function createHistoricalFixtureApp(options){
 const dir=options.dbPath===':memory:'?mkdtempSync(join(tmpdir(),'hari-history-fixtures-')):null;
 const dbPath=dir?join(dir,'store.sqlite'):options.dbPath;
 if(!dbPath)throw Error('Choose an isolated test database.');
 const now=options.now??Date.now,customerOtpEnabled=options.customerOtpEnabled??false,smtpCapturePort=smtpPort(options.smtpTestPort);
 const app=createApp({...options,dbPath}),db=openDatabase(dbPath);
 const {catalogueLines,saveOrderInTransaction}=orderWriter(db,now,customerOtpEnabled);
 const createOrder=(...args)=>transaction(db,()=>saveOrderInTransaction(...args));
 const normal=app.listeners('request')[0];
 app.removeListener('request',normal);
 app.on('request',async(req,res)=>{
  const path=req.url.split('?',1)[0];
  if(!retired.has(path))return normal(req,res);
  try{
   if(req.socket.remoteAddress!=='127.0.0.1')throw problem(404,'Fixture route unavailable.');
   if((path==='/api/demo-checkout-otp/send'||path==='/api/demo-checkout-otp/verify')&&req.method==='POST'){
    if(!customerDemoAllowed(req,customerOtpEnabled))throw problem(404,'Local checkout verification is off.');
    const host=req.headers.host,origin=req.headers.origin;
    if(origin!=='http://'+host&&origin!=='https://'+host)
     throw problem(403,'Open the local checkout to request or verify a code.');
    const key=req.headers['idempotency-key'];
    if(!keyPattern.test(key||''))throw problem(400,'Missing or invalid checkout key.');
    if(!checkoutOtpPolicy(db,customerOtpEnabled,'cod-demo'))
     return json(res,404,{verificationRequired:false,error:'Local checkout verification is off.'});
    const data=await body(req);
    if(!checkoutOtpForHold(db,key.toLowerCase(),now(),customerOtpEnabled).required)
     return json(res,409,{verificationRequired:false,error:'This demo basket does not require verification.'});
    if(path.endsWith('/send'))await sendCheckoutOtp(db,key.toLowerCase(),smtpCapturePort,now);
    else verifyCheckoutOtp(db,key.toLowerCase(),data?.code,now());
    return json(res,200,{demo:true,verified:path.endsWith('/verify')});
   }
   if(path==='/api/demo-holds'&&(req.method==='POST'||req.method==='DELETE')){
    if(req.headers['sec-fetch-site']==='cross-site')throw problem(403,'Open the development store to review a demo basket.');
    const key=req.headers['idempotency-key'];
    if(!keyPattern.test(key||''))throw problem(400,'Missing or invalid retry key.');
    if(req.method==='DELETE'){
     releaseBasket(db,key.toLowerCase(),now());
     return res.writeHead(204).end();
    }
    const draft=await body(req);
    const items=normalize(draft);
    const coupon=normalizeCoupon(draft.coupon);
    const choice=paymentChoice(draft.paymentDemo);
    if(choice==='cod-demo'&&!demoCodEnabled(db))throw problem(409,'The cash-on-delivery simulation is off.');
    if(choice==='cod-demo'&&draft.pin===undefined)throw problem(422,'Enter a test PIN to simulate cash on delivery.');
    if(coupon&&draft.pin===undefined)throw problem(422,'Enter a test PIN to use a coupon.');
    const delivery=draft.pin===undefined?undefined:{pin:draft.pin,coupon,choice,quote:()=>({...quoteDemoCheckout(db,draft.pin,items,coupon??'',now()),...paymentFields(choice)})};
    const result=holdBasket(db,key.toLowerCase(),JSON.stringify(items),()=>catalogueLines(items),now(),delivery);
    return json(res,result.status,{...result.value,verificationRequired:checkoutOtpPolicy(db,customerOtpEnabled,choice)});
   }
   if(path==='/api/demo-orders'&&req.method==='POST'){
    if(req.headers['sec-fetch-site']==='cross-site')throw problem(403,'Open the development store to place a demo order.');
    const key=req.headers['idempotency-key'];
    if(!keyPattern.test(key||''))throw problem(400,'Missing or invalid retry key.');
    const draft=await body(req);
    const {status,...order}=createOrder(normalize(draft),key.toLowerCase(),draft.pin,normalizeCoupon(draft.coupon),
     paymentChoice(draft.paymentDemo));
    return json(res,status,{...order,trackingPath:fixtureTracking(db,order.id,key.toLowerCase(),now()),demo:true});
   }
   return json(res,405,{error:'Fixture method not allowed.'});
  }catch(e){
   if(!e.status)console.error(e);
   if(!res.destroyed)json(res,e.status??500,{error:e.status?e.message:'Fixture error.'});
  }
 });
 app.on('close',()=>{db.close();if(dir)rmSync(dir,{recursive:true,force:true});});
 return app;
}

