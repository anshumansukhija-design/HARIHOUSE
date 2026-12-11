import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readCheckout,writeCheckout,clearCheckout} from '../public/checkout-recovery.mjs';

test('a checkout recovery snapshot keeps the exact hold inputs, but no OTP or tracking token',()=>{
 const map=new Map(),storage={getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
 const orderKey=randomUUID(),basket={pin:'000000',coupon:'SPRING10',items:[{id:'pot',quantity:2}]};
 const quote={subtotalMinor:49800,shippingMinor:4900,discountMinor:4980,totalMinor:49720,expiresAt:Date.now()+300000,verificationRequired:true};
 const valid={orderKey,basket,quote,uncertain:true,verifiedHint:true,code:'999999',trackingPath:'/track#not-stored'};
 writeCheckout(storage,valid);
 assert.deepEqual(readCheckout(storage),{orderKey,basket,quote,uncertain:true,verifiedHint:true});
 assert.doesNotMatch([...map.values()][0],/999999|not-stored/);
 for(const invalid of [{...valid,orderKey:'bad'}, {...valid,basket:{...basket,pin:'110001'}},
  {...valid,basket:{...basket,items:[basket.items[0],basket.items[0]]}}, {...valid,quote:{...quote,totalMinor:1}}]){
   assert.throws(()=>writeCheckout(storage,invalid),/Invalid checkout snapshot/);
 }
 clearCheckout(storage);
 assert.equal(readCheckout(storage),null);
});
