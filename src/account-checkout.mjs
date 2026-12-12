import {captureOrderCancellationRules} from './product-cancellation.mjs';
import {randomUUID} from 'node:crypto';
import {fail,transaction} from './catalogue.mjs';
import {normalizeCoupon,quoteDemoCheckout} from './coupons.mjs';
import {demoCodEnabled,paymentChoice,paymentFields} from './demo-payment.mjs';
import {checkoutOtpPolicy,sendCheckoutOtp,verifyCheckoutOtp} from './checkout-otp.mjs';
import {holdBasketInTransaction,reservationByKey} from './reservations.mjs';
import {requireShopper,requireShopperWrite} from './shopper-data.mjs';
import {readAccountCart} from './account-cart.mjs';

export function migrateAccountCheckout(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS demo_account_orders(
  order_id TEXT PRIMARY KEY REFERENCES orders(id),profile_id TEXT NOT NULL REFERENCES demo_shopper_profiles(id)
 ) STRICT;
 CREATE INDEX IF NOT EXISTS demo_account_order_owner ON demo_account_orders(profile_id,order_id);
 CREATE TABLE IF NOT EXISTS demo_account_checkout(
  profile_id TEXT PRIMARY KEY REFERENCES demo_shopper_profiles(id),
  review_version INTEGER NOT NULL CHECK(review_version>=1),
  cart_revision INTEGER NOT NULL,
  request_key TEXT NOT NULL UNIQUE REFERENCES demo_holds(request_key),
  pin TEXT NOT NULL,
  coupon TEXT,
  choice TEXT NOT NULL CHECK(choice IN ('none','cod-demo')),
  order_id TEXT REFERENCES demo_account_orders(order_id)
 ) STRICT;`);
}

const attempt=(db,id)=>db.prepare('SELECT * FROM demo_account_checkout WHERE profile_id=?').get(id);
const active=(hold,clock)=>hold?.status==='held'&&hold.expires_ms>clock;
function view(db,profile,now){
 const current=attempt(db,profile),clock=now(),cart=readAccountCart(db,profile);
 const out={status:200,cart,codAvailable:demoCodEnabled(db),review:null,order:null,demo:true};
 if(!current)return out;
 if(current.order_id){
  const saved=db.prepare(`SELECT o.id,o.subtotal_minor,s.state,d.shipping_minor,
   coalesce(c.discount_minor,0) AS discount FROM demo_account_orders a
   JOIN orders o ON o.id=a.order_id JOIN demo_order_states s ON s.order_id=o.id
   JOIN demo_order_delivery d ON d.order_id=o.id LEFT JOIN demo_coupon_uses c ON c.order_id=o.id
   WHERE a.profile_id=? AND a.order_id=?`).get(profile,current.order_id);
  out.order={id:saved.id,state:saved.state,subtotalMinor:saved.subtotal_minor,shippingMinor:saved.shipping_minor,
   discountMinor:saved.discount,totalMinor:saved.subtotal_minor+saved.shipping_minor-saved.discount,
   paymentDemo:current.choice,reviewVersion:current.review_version};
  return out;
 }
 const hold=reservationByKey(db,current.request_key);
 if(!active(hold,clock))return out;
 const quote=JSON.parse(db.prepare('SELECT quote_json FROM demo_hold_delivery WHERE request_key=?').get(current.request_key).quote_json);
 const verified=!!db.prepare('SELECT 1 FROM checkout_otp_challenges WHERE request_key=? AND ready=1 AND verified=1 AND expires_ms>?').get(current.request_key,clock);
 out.review={version:current.review_version,stale:cart.revision!==current.cart_revision,expiresAt:hold.expires_ms,
  subtotalMinor:hold.subtotal_minor,shippingMinor:quote.shippingMinor,totalMinor:quote.totalMinor,discountMinor:quote.coupon?.discountMinor??0,
  pin:current.pin,coupon:current.coupon??'',paymentDemo:current.choice,
  verificationRequired:checkoutOtpPolicy(db,true,current.choice),verified};
 return out;
}

function checkReview(current,version){
 if(!current||current.review_version!==version)throw fail(409,'This checkout review changed. Open your cart again.');
}

export async function accountCheckout(db,req,now,enabled,port,input,{catalogueLines,saveOrderInTransaction}){
 const access=()=>requireShopper(db,req,now,enabled);
 if(req.method==='GET'){
  const shopper=access();
  return {...view(db,shopper.id,now),csrf:shopper.csrf};
 }
 const authorize=()=>{const shopper=access();requireShopperWrite(req,shopper);return shopper;};
 const action=input?.action;
 if(action==='send-code'||action==='verify-code'){
  const shopper=authorize(),current=attempt(db,shopper.id);
  checkReview(current,input.reviewVersion);
  if(current.order_id||!active(reservationByKey(db,current.request_key),now())||
     readAccountCart(db,shopper.id).revision!==current.cart_revision)throw fail(409,'Review your cart again before verifying.');
  if(!checkoutOtpPolicy(db,true,current.choice))throw fail(409,'This review does not require verification.');
  if(action==='send-code')await sendCheckoutOtp(db,current.request_key,port,now);
  else verifyCheckoutOtp(db,current.request_key,input.code,now());
  authorize();
  return view(db,shopper.id,now);
 }
 return transaction(db,()=>{
  const shopper=authorize(),profile=shopper.id,current=attempt(db,profile),clock=now();
  if(action==='review'){
   const cart=readAccountCart(db,profile),choice=paymentChoice(input.paymentDemo),coupon=normalizeCoupon(input.coupon),pin=input.pin;
   if(cart.revision!==input.cartRevision)throw fail(409,'Your cart changed. Review the latest items first.');
   if(!cart.items.length||cart.items.some(r=>!r.product))throw fail(422,'Add available products and remove withdrawn items before reviewing.');
   if(choice==='cod-demo'&&!demoCodEnabled(db))throw fail(409,'The cash-on-delivery simulation is off.');
   if(current&&!current.order_id&&active(reservationByKey(db,current.request_key),clock)){
    if(current.cart_revision===cart.revision&&current.pin===pin&&current.coupon===coupon&&current.choice===choice)
     return view(db,profile,now);
    throw fail(409,'Release your current stock hold before reviewing different details.');
   }
   const items=cart.items.map(({id,quantity})=>({id,quantity}));
   const key='acct-'+randomUUID(),result=holdBasketInTransaction(db,key,JSON.stringify(items),
    ()=>catalogueLines(items),clock,{pin,coupon,choice,quote:()=>({...quoteDemoCheckout(db,pin,items,coupon??'',clock),...paymentFields(choice)})});
   db.prepare(`INSERT INTO demo_account_checkout VALUES(?,?,?,?,?,?,?,NULL) ON CONFLICT(profile_id) DO UPDATE SET
    review_version=excluded.review_version,cart_revision=excluded.cart_revision,request_key=excluded.request_key,
    pin=excluded.pin,coupon=excluded.coupon,choice=excluded.choice,order_id=NULL`)
    .run(profile,(current?.review_version??0)+1,cart.revision,key,pin,coupon,choice);
   return {...view(db,profile,now),status:result.status};
  }
  if(action!=='release'&&action!=='confirm')throw fail(422,'Choose a checkout action.');
  checkReview(current,input.reviewVersion);
  if(current.order_id)return view(db,profile,now);
  if(action==='release'){
   db.prepare("UPDATE demo_holds SET status='released' WHERE request_key=? AND status='held'").run(current.request_key);
   return view(db,profile,now);
  }
  const hold=reservationByKey(db,current.request_key);
  if(!active(hold,clock))throw fail(410,'The stock hold expired or was released. Review the cart again.');
  if(readAccountCart(db,profile).revision!==current.cart_revision)throw fail(409,'Your cart changed. Release the hold and review it again.');
  const placed=saveOrderInTransaction(JSON.parse(hold.cart_json),current.request_key,current.pin,current.coupon,current.choice,true,true);
  db.prepare('INSERT INTO demo_account_orders VALUES(?,?)').run(placed.id,profile);
  captureOrderCancellationRules(db,placed.id);
  db.prepare('UPDATE demo_account_checkout SET order_id=? WHERE profile_id=?').run(placed.id,profile);
  db.prepare('DELETE FROM demo_account_cart_items WHERE profile_id=?').run(profile);
  db.prepare('UPDATE demo_account_carts SET revision=revision+1 WHERE profile_id=?').run(profile);
  return {...view(db,profile,now),status:201};
 });
}
