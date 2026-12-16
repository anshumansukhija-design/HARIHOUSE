import {migratePackagingPresets} from './packaging-presets.mjs';
import {migrateSavedReplies} from './saved-support-replies.mjs';
import {migratePhonePreview} from './phone-preview-auth.mjs';
import {migratePreviewCheckout} from './preview-checkout.mjs';
import {customerAuthHandler} from './customer-auth-http.mjs';
import {createServer as createTlsServer} from 'node:https';
import {migrateCustomerSessions} from './customer-sessions.mjs';
import {migrateCustomerIdentities} from './customer-identities.mjs';
import {orderWriter} from './order-writer.mjs';
import {skuCancellationRule} from './product-cancellation.mjs';
import {accountCheckout,migrateAccountCheckout} from './account-checkout.mjs';
import {accountCart,migrateAccountCart,migratePreviewCart} from './account-cart.mjs';
import {accountSaved,migrateAccountSaved} from './account-saved-items.mjs';
import {plantingIdeasCart,plantingIdeasCartPath} from './planting-ideas-cart.mjs';
import {migrateLaunchPreparation} from './launch-preparation.mjs';
import {accountPlan,migrateAccountPlan,printablePlantingPlan} from './account-planting-plan.mjs';
import {migrateStaffAccess} from './staff-access.mjs';
import {migrateOwnerAccess} from './owner-access.mjs';
import {photoBytes} from './product-photo.mjs';
import {migrateDemoPayment} from './demo-payment.mjs';
import {migratePolicies,policyPage} from './policies.mjs';
import {migrateReorderLevels} from './inventory.mjs';
import {helpPage,migrateHelp} from './help.mjs';
import {publishedLight,publishedSpaces} from '../public/catalogue-browse.mjs';
import {accountOrders} from './account-orders.mjs';
import {guestOrderSummary} from './order-summary.mjs';
import {migrateCheckoutOtp} from './checkout-otp.mjs';
import {customerDemo,customerDemoAllowed,migrateCustomerDemo} from './customer-demo.mjs';
import {integrationPresence,migrateIntegrations} from './integrations.mjs';
import {migrateMessages} from './messages.mjs';
import {smtpPort} from './smtp-sample.mjs';
import {migrateCoupons,quoteDemoCheckout} from './coupons.mjs';
import {guideIndex,guidePage,migrateGuides} from './guides.mjs';
import {migrateSitemap,publicOrigin,robotsText,sitemapDocument} from './sitemap.mjs';
import {migrateStorefront,renderHome} from './storefront.mjs';
import {migrateReturns} from './returns.mjs';
import {guestSupport,migrateSupport,openSupportCase} from './support.mjs';
import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync, readFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {missingProduct, productPage} from './product-page.mjs';
import {admin} from './admin.mjs';
import {migrate,careProfile,productSeo,variantPhotoInfo,transaction} from './catalogue.mjs';
import {availableStock,migrateReservations} from './reservations.mjs';
import seed from './seed.mjs';
import {guestTracking,requestCancellation,migrateOrders} from './orders.mjs';
import {migrateDelivery} from './delivery.mjs';

const assets = new Map([
  ['/shop.css', ['shop.css','text/css; charset=utf-8']],
  ['/html.mjs', ['html.mjs','text/javascript; charset=utf-8']],
  ['/cart-delivery-result.mjs', ['cart-delivery-result.mjs','text/javascript; charset=utf-8']],
  ['/cart-limits.mjs', ['cart-limits.mjs','text/javascript; charset=utf-8']],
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
  ['/support-reply-picker.js', ['support-reply-picker.js','text/javascript; charset=utf-8']],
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
 migrateSavedReplies(db);
 migratePackagingPresets(db);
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
 migrateCustomerIdentities(db);
 migratePhonePreview(db);
 migrateCustomerSessions(db);
 migrateAccountPlan(db);
 migrateLaunchPreparation(db);
 migrateAccountSaved(db);
 migrateAccountCart(db);
 migratePreviewCart(db);
 migratePreviewCheckout(db);
 migrateCheckoutOtp(db);
 migrateAccountCheckout(db);
 return db;
}

export function createApp({dbPath,now=Date.now,origin=process.env.HARI_PUBLIC_ORIGIN,smtpTestPort=process.env.HARI_SMTP_TEST_PORT,integrationEnv=process.env,customerOtpEnabled=process.env.HARI_DEMO_CUSTOMER_OTP==='1',tls=null,googleCustomerAuth=null}={}){
 if(googleCustomerAuth&&!tls)throw problem(503,'The sign-in preview requires HTTPS.');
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
 transaction(db,()=>{
  db.prepare("UPDATE demo_holds SET status='released' WHERE status='held' AND request_key NOT GLOB 'acct-*'").run();
  db.prepare("DELETE FROM checkout_otp_challenges WHERE request_key NOT GLOB 'acct-*'").run();
 });
 const checkoutWriter=orderWriter(db,now,customerOtpEnabled);
 let auth=null;
 try{if(googleCustomerAuth)auth=customerAuthHandler(db,googleCustomerAuth,now);}
 catch(error){db.close();throw error;}
 const handler=async(req,res)=>{
  try{
   const path=req.url.split('?',1)[0];
   if(auth&&await auth(req,res,path,headers))return;
   if(path==='/api/account/checkout'){
    if(!['GET','POST'].includes(req.method)){res.setHeader('Allow','GET, POST');throw problem(405,'Open signed-in checkout.');}
    if(req.headers['sec-fetch-site']==='cross-site')throw problem(403,'Open signed-in checkout.');
    const {status,...value}=await accountCheckout(db,req,now,customerOtpEnabled,smtpCapturePort,
     req.method==='POST'?await body(req):null,checkoutWriter);
    return json(res,status,value);
   }
   if(path==='/api/account/planting-plan'||path==='/api/account/saved-items'||path==='/api/account/cart'){
    if(!['GET','POST'].includes(req.method)){res.setHeader('Allow','GET, POST');throw problem(405,'Use the signed-in account page.');}
    if(req.headers['sec-fetch-site']==='cross-site')throw problem(403,'Open the signed-in account page.');
    const feature=path.endsWith('/cart')?accountCart:path.endsWith('/saved-items')?accountSaved:accountPlan;
    return json(res,200,feature(db,req,now,customerOtpEnabled,req.method==='POST'?await body(req):null));
   }
   if(path===plantingIdeasCartPath)return await plantingIdeasCart(db,req,res,headers,now,customerOtpEnabled);
   if(path==='/account/planting-plan/print')return printablePlantingPlan(db,req,res,headers,now,customerOtpEnabled);
   if(path==='/account/orders'||path.startsWith('/account/orders/'))return await accountOrders(db,req,res,path,headers,now,customerOtpEnabled);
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
      .end(product ? productPage(product,siblings.all(product.listing_id),false,availableStock(db,product.id,now()),careProfile(db,product.listing_id),seo,variantPhotoInfo(db,product.id),skuCancellationRule(db,product.id)) : missingProduct());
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
   if(path==='/api/products'||path==='/api/demo-delivery'||path==='/api/demo-cancellation-request'||path==='/api/demo-tracking'||path==='/api/demo-order-summary'||path==='/api/demo-support'||path==='/api/demo-support/create'){
    res.setHeader('Allow',path==='/api/products'?'GET':'POST');
    return json(res,405,{error:'Method not allowed.'});
   }
   return json(res,404,{error:'Not found.'});
  }catch(error){
   if(!error.status)console.error(error);
   if(!res.destroyed)json(res,error.status||500,{error:error.status?error.message:'Unexpected server error.'});
  }
 };
 let server;
 try{server=tls?createTlsServer(tls,handler):createServer(handler);}
 catch(error){db.close();throw error;}
 server.requestTimeout=15_000;
 server.on('close',()=>db.close());
 return server;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const port=Number(process.env.PORT||3000);
 createApp().listen(port,'0.0.0.0',()=>console.log('Hari House listening on port '+port));
}
