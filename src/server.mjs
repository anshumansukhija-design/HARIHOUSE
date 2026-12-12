import {accountCheckout,migrateAccountCheckout} from './account-checkout.mjs';
import {accountCart,migrateAccountCart} from './account-cart.mjs';
import {accountSaved,migrateAccountSaved} from './account-saved-items.mjs';
import {accountPlan,migrateAccountPlan} from './account-planting-plan.mjs';
import {migrateStaffAccess} from './staff-access.mjs';
import {migrateOwnerAccess} from './owner-access.mjs';
import {photoBytes} from './product-photo.mjs';
import {demoCodEnabled,migrateDemoPayment,orderPaymentChoice,paymentChoice,paymentFields,saveOrderPaymentChoice} from './demo-payment.mjs';
import {migratePolicies,policyPage} from './policies.mjs';
import {migrateReorderLevels} from './inventory.mjs';
import {helpPage,migrateHelp} from './help.mjs';
import {publishedLight,publishedSpaces} from '../public/catalogue-browse.mjs';
import {accountOrders} from './account-orders.mjs';
import {guestOrderSummary} from './order-summary.mjs';
import {assertCheckoutOtp,checkoutOtpForHold,checkoutOtpPolicy,migrateCheckoutOtp,sendCheckoutOtp,verifyCheckoutOtp} from './checkout-otp.mjs';
import {customerDemo,customerDemoAllowed,migrateCustomerDemo} from './customer-demo.mjs';
import {integrationPresence,migrateIntegrations} from './integrations.mjs';
import {migrateMessages} from './messages.mjs';
import {smtpPort} from './smtp-sample.mjs';
import {migrateCoupons,normalizeCoupon,quoteDemoCheckout,saveCouponUse,savedCouponUse} from './coupons.mjs';
import {guideIndex,guidePage,migrateGuides} from './guides.mjs';
import {migrateSitemap,publicOrigin,robotsText,sitemapDocument} from './sitemap.mjs';
import {migrateStorefront,renderHome} from './storefront.mjs';
import {migrateReturns} from './returns.mjs';
import {guestSupport,migrateSupport,openSupportCase} from './support.mjs';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync, readFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {missingProduct, productPage} from './product-page.mjs';
import {admin} from './admin.mjs';
import {migrate,careProfile,productSeo,variantPhotoInfo,transaction} from './catalogue.mjs';
import {availableStock,expireReservations,holdBasket,migrateReservations,releaseBasket,validateAndConsume} from './reservations.mjs';
import seed from './seed.mjs';
import {guestTracking,requestCancellation,migrateOrders,trackingPath} from './orders.mjs';
import {migrateDelivery} from './delivery.mjs';

const assets = new Map([
  ['/shop.css', ['shop.css','text/css; charset=utf-8']],
  ['/html.mjs', ['html.mjs','text/javascript; charset=utf-8']],
  ['/cart-store.mjs', ['cart-store.mjs','text/javascript; charset=utf-8']],
  ['/product-delivery.js', ['product-delivery.js','text/javascript; charset=utf-8']],
  ['/account-cart.js', ['account-cart.js','text/javascript; charset=utf-8']],
  ['/product-cart.js', ['product-cart.js','text/javascript; charset=utf-8']],
  ['/catalogue-backup-format.mjs', ['catalogue-backup-format.mjs','text/javascript; charset=utf-8']],
  ['/operations-backup-format.mjs', ['operations-backup-format.mjs','text/javascript; charset=utf-8']],
  ['/recovered-records.mjs', ['recovered-records.mjs','text/javascript; charset=utf-8']],
  ['/operations-backup-check.js', ['operations-backup-check.js','text/javascript; charset=utf-8']],
  ['/catalogue-backup-check.js', ['catalogue-backup-check.js','text/javascript; charset=utf-8']],
  ['/catalogue-browse.mjs', ['catalogue-browse.mjs','text/javascript; charset=utf-8']],
  ['/bulk-products.js', ['bulk-products.js','text/javascript; charset=utf-8']],
  ['/checkout-recovery.mjs', ['checkout-recovery.mjs','text/javascript; charset=utf-8']],
  ['/product-photo.js', ['product-photo.js','text/javascript; charset=utf-8']],
  ['/shop.js', ['shop.js','text/javascript; charset=utf-8']],
  ['/order-summary', ['order-summary.html','text/html; charset=utf-8']],
  ['/print-order.js', ['print-order.js','text/javascript; charset=utf-8']],
  ['/order-summary.mjs', ['order-summary.mjs','text/javascript; charset=utf-8']],
  ['/tree-plan', ['tree-plan.html','text/html; charset=utf-8']],
  ['/tree-plan.js', ['tree-plan.js','text/javascript; charset=utf-8']],
  ['/tree-plan-store.mjs', ['tree-plan-store.mjs','text/javascript; charset=utf-8']],
  ['/saved', ['saved.html','text/html; charset=utf-8']],
  ['/saved.js', ['saved.js','text/javascript; charset=utf-8']],
  ['/track', ['track.html','text/html; charset=utf-8']],
  ['/tracking.js', ['tracking.js','text/javascript; charset=utf-8']],
  ['/support.js', ['support.js','text/javascript; charset=utf-8']],
]);
const headers = {
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'no-referrer',
  'Cache-Control':'no-store',
};
const json = (res,status,value)=>res.writeHead(status,{...headers,'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify(value));
const problem=(status,message)=>Object.assign(new Error(message),{status});
const keyPattern=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function body(req){
 if(!/^application\/json(?:\s*;|\s*$)/i.test(req.headers['content-type']||''))throw problem(415,'Expected JSON.');
 const chunks=[];let length=0;
 for await(const chunk of req){
  length+=chunk.length;
  if(length>8192)throw problem(413,'Order is too large.');
  chunks.push(chunk);
 }
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}
 catch{throw problem(400,'Invalid JSON.')}
}
function normalize(input){
 if(!input||!Array.isArray(input.items)||input.items.length<1||input.items.length>12)throw problem(400,'Choose 1 to 12 products.');
 const seen=new Set();
 const items=input.items.map(item=>{
  if(!item||typeof item.id!=='string'||!/^[a-z][a-z0-9-]{0,39}$/.test(item.id)||seen.has(item.id)||!Number.isInteger(item.quantity)||item.quantity<1||item.quantity>99)throw problem(400,'Each product must appear once and have a quantity from 1 to 99.');
  seen.add(item.id);return {id:item.id,quantity:item.quantity};
 });
 return items.sort((a,b)=>a.id.localeCompare(b.id));
}
export function openDatabase(dbPath='data/gardening.sqlite'){
 if(dbPath!==':memory:')mkdirSync(dirname(dbPath),{recursive:true});
 const db=new DatabaseSync(dbPath);
 // A verified recovery download is for inspection; it cannot replace the active store.
 if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='recovered_demo_copy'").get()){
  db.close();
  throw Error('This recovered demo copy is for inspection only and cannot start the store.');
 }
 db.exec(`
  PRAGMA foreign_keys=ON;
  PRAGMA busy_timeout=3000;
  CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL, price_minor INTEGER NOT NULL CHECK(price_minor>=0),
    details TEXT NOT NULL, art TEXT NOT NULL, tone TEXT NOT NULL, ink TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY, request_key TEXT UNIQUE NOT NULL, cart_json TEXT NOT NULL,
    currency TEXT NOT NULL CHECK(currency='INR'), subtotal_minor INTEGER NOT NULL CHECK(subtotal_minor>=0),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) STRICT;
  CREATE INDEX IF NOT EXISTS orders_created_at ON orders(created_at,id);
  CREATE TABLE IF NOT EXISTS order_items (
    order_id TEXT NOT NULL REFERENCES orders(id), product_id TEXT NOT NULL REFERENCES products(id), name TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 99), unit_minor INTEGER NOT NULL CHECK(unit_minor>=0),
    PRIMARY KEY(order_id,product_id)
  ) STRICT;
 `);
 migrate(db,()=>{
   const insertSeed=db.prepare('INSERT OR IGNORE INTO products(id,name,category,price_minor,details,art,tone,ink) VALUES(?,?,?,?,?,?,?,?)');
   for(const p of seed)insertSeed.run(p.id,p.name,p.category,p.price*100,p.details,p.art,p.tone,p.ink);
 });
 migrateReservations(db);
 migrateReorderLevels(db);
 migrateDelivery(db);
 migrateOwnerAccess(db);
 migrateStaffAccess(db);
 migrateOrders(db);
 migrateDemoPayment(db);
 migrateSupport(db);
 migrateReturns(db);
 migrateCoupons(db);
 migrateStorefront(db);
 migrateHelp(db);
 migratePolicies(db);
 migrateGuides(db);
 migrateSitemap(db);
 migrateMessages(db);
 migrateIntegrations(db);
 migrateCustomerDemo(db);
 migrateAccountPlan(db);
 migrateAccountSaved(db);
 migrateAccountCart(db);
 migrateCheckoutOtp(db);
 migrateAccountCheckout(db);
 return db;
}

export function createApp({dbPath,now=Date.now,origin=process.env.HARI_PUBLIC_ORIGIN,smtpTestPort=process.env.HARI_SMTP_TEST_PORT,integrationEnv=process.env,customerOtpEnabled=process.env.HARI_DEMO_CUSTOMER_OTP==='1'}={}){
 const canonicalOrigin=publicOrigin(origin);
 const smtpCapturePort=smtpPort(smtpTestPort);
 const integrationRefs=integrationPresence(integrationEnv);
 const db=openDatabase(dbPath);
 const products=db.prepare(`SELECT v.id,v.name,v.category,v.price_minor,v.details,v.art,v.tone,v.ink,
  json_extract(c.published,'$.light') AS light,
  CASE WHEN json_type(c.published,'$.spaces')='array' THEN json_extract(c.published,'$.spaces') ELSE '[]' END AS space_tags, ph.published_alt AS photoAlt
  FROM public_variants v LEFT JOIN listing_care_profiles c ON c.listing_id=v.listing_id
  LEFT JOIN product_photos ph ON ph.sku=v.id
  ORDER BY v.position`);
 const getProduct=db.prepare('SELECT * FROM public_variants WHERE id=?');
 const siblings=db.prepare('SELECT id,name FROM public_variants WHERE listing_id=? ORDER BY position');
 const findOrder=db.prepare('SELECT o.id,o.cart_json,o.subtotal_minor,o.currency,p.state FROM orders o JOIN demo_order_states p ON p.order_id=o.id WHERE o.request_key=?');
 const addOrder=db.prepare('INSERT INTO orders(id,request_key,cart_json,currency,subtotal_minor) VALUES(?,?,?,?,?)');
 const addLine=db.prepare('INSERT INTO order_items VALUES(?,?,?,?,?)');
 const catalogueLines=items=>items.map(item=>{
   const product=getProduct.get(item.id);
   if(!product)throw problem(404,'One of the products is no longer available.');
   return {...item,name:product.name,unitMinor:product.price_minor};
 });
 const orderDelivery=id=>{
   const d=db.prepare('SELECT shipping_minor AS shippingMinor,synthetic_pin AS pin FROM demo_order_delivery WHERE order_id=?').get(id);
   return d??{};
 };
 const withShipping=(shipping,subtotalMinor,coupon)=>shipping.pin?{pin:shipping.pin,shippingMinor:shipping.shippingMinor,
  totalMinor:subtotalMinor+shipping.shippingMinor-(coupon?.discountMinor??0),
  ...(coupon?{couponCode:coupon.code,discountMinor:coupon.discountMinor}:{})}:{};
 const saveOrderInTransaction=(items,key,pin,coupon,choice,localCheckout,account=false)=>{
   const cart=JSON.stringify(items);
    const previous=findOrder.get(key);
    if(previous){
      if(previous.cart_json!==cart)throw problem(409,'That retry key belongs to a different cart.');
      if(choice!==orderPaymentChoice(db,previous.id))throw problem(409,'That retry key belongs to another demo payment choice.');
      const saved=orderDelivery(previous.id);
      const promotion=savedCouponUse(db,previous.id);
      if(pin!==saved.pin||coupon!==(promotion?.code??null))throw problem(409,'That retry key belongs to a different cart or delivery review.');
      const tracking=account?{}:{trackingPath:trackingPath(db,previous.id,key,now())};
      return {status:200,...tracking,id:previous.id,...(previous.state==='cancelled'?{cancelled:true}:{}),currency:previous.currency,subtotalMinor:previous.subtotal_minor,...paymentFields(choice),...withShipping(saved,previous.subtotal_minor,promotion)};
    }
    if(choice==='cod-demo'&&!demoCodEnabled(db))throw problem(409,'The cash-on-delivery simulation is off. Review your cart again.');
    if(choice==='cod-demo'&&pin===undefined)throw problem(409,'Review synthetic delivery before choosing cash on delivery.');
    const lines=catalogueLines(items);
    const checkedAt=now();
    expireReservations(db,checkedAt);
    const subtotalMinor=lines.reduce((sum,item)=>sum+item.quantity*item.unitMinor,0);
    const savedQuote=db.prepare('SELECT quote_json FROM demo_hold_delivery WHERE request_key=?').get(key);
    const heldChoice=savedQuote?JSON.parse(savedQuote.quote_json).paymentDemo??'none':'none';
    if(choice!==heldChoice)throw problem(409,'Review the cart before changing its demo payment choice.');
    if(checkoutOtpPolicy(db,customerOtpEnabled,heldChoice)){
      if(!localCheckout)throw problem(403,'This demo requires local checkout verification.');
      assertCheckoutOtp(db,key,checkedAt);
    }
    let delivery;
    if(savedQuote||pin!==undefined||coupon){
      if(!savedQuote)throw problem(409,'Review the basket and delivery fee before confirming.');
      try{delivery={...quoteDemoCheckout(db,pin,items,coupon??'',checkedAt),...paymentFields(choice)};}
      catch(error){if(error.status===422)throw problem(409,'Delivery or coupon terms changed. Review your cart again.');throw error;}
      if(!delivery.allEligible||savedQuote.quote_json!==JSON.stringify(delivery))
        throw problem(409,'Delivery or price changed. Review your cart again.');
    }
    const id=randomUUID();
    addOrder.run(id,key,cart,'INR',subtotalMinor);
    validateAndConsume(db,key,cart,lines,checkedAt,id);
    for(const line of lines)addLine.run(id,line.id,line.name,line.quantity,line.unitMinor);
    if(delivery)db.prepare('INSERT INTO demo_order_delivery VALUES(?,?,?,?)').run(id,delivery.shippingMinor,delivery.rulesVersion,delivery.pin);
    saveCouponUse(db,id,delivery,checkedAt);
    saveOrderPaymentChoice(db,id,choice);
    const tracking=account?{}:{trackingPath:trackingPath(db,id,key,checkedAt)};
    return {status:201,...tracking,id,currency:'INR',subtotalMinor,...paymentFields(choice),...withShipping(delivery??{},subtotalMinor,delivery?.coupon)};
 };
 const createOrder=(...args)=>transaction(db,()=>saveOrderInTransaction(...args));
 const server=createServer(async(req,res)=>{
  try{
   const path=req.url.split('?',1)[0];
   if(path==='/api/account/checkout'){
    if(!['GET','POST'].includes(req.method)){res.setHeader('Allow','GET, POST');throw problem(405,'Open signed-in checkout.');}
    if(req.headers['sec-fetch-site']==='cross-site')throw problem(403,'Open signed-in checkout.');
    const {status,...value}=await accountCheckout(db,req,now,customerOtpEnabled,smtpCapturePort,
     req.method==='POST'?await body(req):null,{catalogueLines,saveOrderInTransaction});
    return json(res,status,value);
   }
   if(path==='/api/account/planting-plan'||path==='/api/account/saved-items'||path==='/api/account/cart'){
    if(!['GET','POST'].includes(req.method)){res.setHeader('Allow','GET, POST');throw problem(405,'Use the signed-in account page.');}
    if(req.headers['sec-fetch-site']==='cross-site')throw problem(403,'Open the signed-in account page.');
    const feature=path.endsWith('/cart')?accountCart:path.endsWith('/saved-items')?accountSaved:accountPlan;
    return json(res,200,feature(db,req,now,customerOtpEnabled,req.method==='POST'?await body(req):null));
   }
   if(path==='/account/orders'||path.startsWith('/account/orders/'))return accountOrders(db,req,res,path,headers,now,customerOtpEnabled);
   if(path==='/account'||path.startsWith('/account/'))return await customerDemo(db,req,res,path,headers,{enabled:customerOtpEnabled,port:smtpCapturePort,now});
   if(path==='/admin'||path.startsWith('/admin/'))return await admin(db,req,res,path,headers,{origin:canonicalOrigin,now,smtpCapturePort,integrationRefs,customerOtpEnabled});
   if(req.method==='GET'&&path.startsWith('/media/products/')){
    const match=/^\/media\/products\/([a-z][a-z0-9-]{0,39})[.]jpg$/.exec(path);
    const image=match&&photoBytes(db,match[1]);
    if(!image)return json(res,404,{error:'Photo not found.'});
    return res.writeHead(200,{...headers,'Content-Type':'image/jpeg'}).end(image);
   }
   if(req.method==='GET' && (path==='/products' || path.startsWith('/products/'))){
    const match=/^\/products\/([a-z][a-z0-9-]{0,39})$/.exec(path);
    const product=match && getProduct.get(match[1]);
    const seo=product?productSeo(db,product.id):null;
    return res.writeHead(product ? 200 : 404,{...headers,...(seo?.noindex?{'X-Robots-Tag':'noindex, follow'}:{}),'Content-Type':'text/html; charset=utf-8'})
      .end(product ? productPage(product,siblings.all(product.listing_id),false,availableStock(db,product.id,now()),careProfile(db,product.listing_id),seo,variantPhotoInfo(db,product.id)) : missingProduct());
   }
   if(req.method==='GET'&&path.startsWith('/policies/')){
    try{
     const page=policyPage(db,path.slice('/policies/'.length));
     return res.writeHead(200,{...headers,'Content-Type':'text/html; charset=utf-8'}).end(page);
    }catch(error){
     if(error.status!==404)throw error;
     return res.writeHead(404,{...headers,'Content-Type':'text/html; charset=utf-8','X-Robots-Tag':'noindex'}).end(
      '<!doctype html><html lang="en"><meta charset="utf-8"><title>Policy not found | Hari House</title><link rel="stylesheet" href="/shop.css"><main class="wrap admin"><h1>Policy not found</h1><a href="/help">Back to Help &amp; Contact</a></main></html>');
    }
   }
   if(req.method==='GET'&&path==='/help')return res.writeHead(200,{...headers,'Content-Type':'text/html; charset=utf-8'}).end(helpPage(db));
   if(req.method==='GET'&&path==='/robots.txt')
    return res.writeHead(200,{...headers,'Content-Type':'text/plain; charset=utf-8'}).end(robotsText(db,canonicalOrigin));
   if(req.method==='GET'&&path==='/sitemap.xml'){
    const map=sitemapDocument(db,canonicalOrigin,now());
    if(map.status===503)return res.writeHead(503,{...headers,'Content-Type':'text/plain; charset=utf-8','Retry-After':'300'}).end('Sitemap temporarily unavailable.');
    if(map.status===404)return res.writeHead(404,{...headers,'Content-Type':'text/plain; charset=utf-8'}).end('Sitemap not enabled.');
    return res.writeHead(200,{...headers,'Content-Type':'application/xml; charset=utf-8'}).end(map.xml);
   }
   if(req.method==='GET'&&(path==='/guides'||path.startsWith('/guides/'))){
    try{
     const m=/^\/guides\/([a-z][a-z0-9-]{0,59})$/.exec(path);
     if(path!=='/guides'&&!m)throw problem(404,'Guide not found.');
     const page=m?guidePage(db,m[1]):guideIndex(db,new URL(req.url,'http://localhost').searchParams);
     return res.writeHead(200,{...headers,'Content-Type':'text/html; charset=utf-8'}).end(page);
    }catch(e){
     if(e.status!==404)throw e;
     return res.writeHead(404,{...headers,'Content-Type':'text/html; charset=utf-8','X-Robots-Tag':'noindex'}).end('<!doctype html><html lang="en"><meta charset="utf-8"><title>Guide not found</title><link rel="stylesheet" href="/shop.css"><main class="wrap admin"><h1>Guide not found</h1><a href="/guides">Back to growing guides</a></main></html>');
    }
   }
   if(req.method==='GET'&&path==='/')return res.writeHead(200,{...headers,'Content-Type':'text/html; charset=utf-8'}).end(renderHome(db,{accountLink:customerDemoAllowed(req,customerOtpEnabled)}));
   if(req.method==='GET'&&assets.has(path)){
    const [file,type]=assets.get(path);
    return res.writeHead(200,{...headers,...((path==='/track'||path==='/order-summary'||path==='/saved'||path==='/tree-plan')?{'X-Robots-Tag':'noindex, nofollow'}:{}),'Content-Type':type}).end(readFileSync(new URL('../public/'+file,import.meta.url)));
   }
   if(path==='/api/products'&&req.method==='GET'){
    return json(res,200,products.all().map(({price_minor,light,space_tags,...p})=>({...p,light:publishedLight(light),spaces:publishedSpaces(JSON.parse(space_tags)),price:price_minor/100,priceMinor:price_minor,currency:'INR'})));
   }
   if((path==='/api/demo-support'||path==='/api/demo-support/create')&&req.method==='POST'){
    if(req.headers['sec-fetch-site']==='cross-site')throw problem(403,'Open order support from the private tracking link.');
    const data=await body(req);
    if(path==='/api/demo-support')return json(res,200,guestSupport(db,data?.token,now()));
    const result=openSupportCase(db,data,now());
    return json(res,result.status,result.data);
   }
   if(path==='/api/demo-order-summary'&&req.method==='POST'){
    res.setHeader('X-Robots-Tag','noindex, nofollow');
    if(req.headers['sec-fetch-site']==='cross-site')throw problem(403,'Open the order summary from this store.');
    return json(res,200,guestOrderSummary(db,(await body(req))?.token,now()));
   }
   if(path==='/api/demo-cancellation-request'&&req.method==='POST'){
    if(req.headers['sec-fetch-site']==='cross-site')throw problem(403,'Open the private tracking page.');
    return json(res,200,requestCancellation(db,(await body(req))?.token,now()));
   }
   if(path==='/api/demo-tracking'&&req.method==='POST'){
    if(req.headers['sec-fetch-site']==='cross-site')throw problem(403,'Open the private tracking link in this store.');
    return json(res,200,guestTracking(db,(await body(req))?.token,now()));
   }
   if(path==='/api/demo-delivery'&&req.method==='POST'){
    if(req.headers['sec-fetch-site']==='cross-site')throw problem(403,'Open the development store to check delivery.');
    const draft=await body(req);
    return json(res,200,quoteDemoCheckout(db,draft.pin,normalize(draft),draft.coupon,now()));
   }
   if((path==='/api/demo-checkout-otp/send'||path==='/api/demo-checkout-otp/verify')&&req.method==='POST'){
    if(!customerDemoAllowed(req,customerOtpEnabled))throw problem(404,'Local checkout verification is off.');
    const host=req.headers.host,origin=req.headers.origin;
    if(origin!=='http://'+host&&origin!=='https://'+host)
     throw problem(403,'Open the local checkout to request or verify a code.');
    const key=req.headers['idempotency-key'];
    if(!keyPattern.test(key||''))throw problem(400,'Missing or invalid checko…2645 tokens truncated…/head>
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
