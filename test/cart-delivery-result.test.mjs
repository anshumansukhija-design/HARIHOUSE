import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cartDeliveryResult} from '../public/cart-delivery-result.mjs';

const pin='000000',items=[
 {id:'pot',quantity:1,product:{name:'Terracotta Grow Pot'}},
 {id:'sapling',quantity:2,product:{name:'<Demo sapling>'}}
];
const lines=items.map(({id,quantity},i)=>({id,quantity,eligible:i===0,reason:i===0?null:'Shipping class unavailable & test only'}));
const quote={demo:true,pin,shippingMinor:4900,allEligible:false,lines};

test('mixed demo cart lists only blocked items by cart name and does not imply a partial fee or reservation',()=>{
 const html=cartDeliveryResult(quote,pin,items);
 assert.match(html,/can’t ship to test PIN 000000/);
 assert.equal(cartDeliveryResult({...quote,lines:[...lines].reverse()},pin,items),html);
 assert.match(html,/&lt;Demo sapling&gt;<\/strong> \(×2\): Shipping class unavailable &amp; test only/);
 assert.match(html,/Change the test PIN or adjust the listed items/);
 assert.match(html,/cart is unchanged and no stock was reserved/);
 assert.doesNotMatch(html,/<Demo sapling>|Terracotta Grow Pot|₹49/);
});
test('demo fee appears only for an eligible, matching response',()=>{
 const ok={...quote,allEligible:true,lines:lines.map(line=>({...line,eligible:true}))};
 assert.match(cartDeliveryResult(ok,pin,items),/Estimated demo delivery: ₹49\. No stock reserved/);
 for(const invalid of [{...ok,pin:'000001'},{...ok,lines:[ok.lines[0],ok.lines[0]]},
  {...ok,lines},{...ok,lines:[{...lines[0],quantity:99},lines[1]]},{...ok,shippingMinor:-1}]){
  assert.throws(()=>cartDeliveryResult(invalid,pin,items),/Could not read/);
 }
});
