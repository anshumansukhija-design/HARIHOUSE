import {MAX_PRODUCTS,MAX_QUANTITY} from './cart-store.mjs';

const key='hari-house-demo-checkout-v1';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const sku=/^[a-z][a-z0-9-]{0,39}$/;
const amount=n=>Number.isSafeInteger(n)&&n>=0;

function clean(value){
 const {orderKey,basket,quote}=value??{};
 if(typeof orderKey!=='string'||!uuid.test(orderKey)||!basket||!quote||
    typeof basket.pin!=='string'||!/^0\d{5}$/.test(basket.pin)||
    (basket.paymentDemo!==undefined&&basket.paymentDemo!=='cod-demo')||typeof basket.coupon!=='string'||basket.coupon.length>32||!Array.isArray(basket.items)||
    !basket.items.length||basket.items.length>MAX_PRODUCTS)return null;
 const seen=new Set(),items=[];
 for(const row of basket.items){
  if(!row||typeof row.id!=='string'||!sku.test(row.id)||Object.hasOwn(Object.prototype,row.id)||seen.has(row.id)||
    !Number.isInteger(row.quantity)||row.quantity<1||row.quantity>MAX_QUANTITY)return null;
  seen.add(row.id);items.push({id:row.id,quantity:row.quantity});
 }
 const {subtotalMinor,shippingMinor,totalMinor,expiresAt,verificationRequired}=quote;
 const discountMinor=quote.discountMinor??0;
 if(![subtotalMinor,shippingMinor,totalMinor,discountMinor,expiresAt].every(amount)||
   discountMinor>subtotalMinor||subtotalMinor+shippingMinor-discountMinor!==totalMinor)return null;
 const payment=basket.paymentDemo==='cod-demo'?{paymentDemo:'cod-demo'}:{};
 if(basket.paymentDemo!==quote.paymentDemo)return null;
 return {orderKey,basket:{pin:basket.pin,coupon:basket.coupon,items,...payment},
  quote:{subtotalMinor,shippingMinor,totalMinor,discountMinor,expiresAt,verificationRequired:verificationRequired===true,...payment},
  uncertain:value.uncertain===true,verifiedHint:value.verifiedHint===true};
}
export function readCheckout(storage){
 const raw=storage.getItem(key);
 if(!raw||raw.length>8192)return null;
 try{return clean(JSON.parse(raw))}catch{return null}
}
export function writeCheckout(storage,value){
 const snapshot=clean(value);
 if(!snapshot)throw Error('Invalid checkout snapshot.');
 storage.setItem(key,JSON.stringify(snapshot));
}
export function clearCheckout(storage){storage.removeItem(key)}
