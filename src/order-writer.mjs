import {randomUUID} from 'node:crypto';
import {fail as problem} from './catalogue.mjs';
import {demoCodEnabled,orderPaymentChoice,paymentFields,saveOrderPaymentChoice} from './demo-payment.mjs';
import {assertCheckoutOtp,checkoutOtpPolicy} from './checkout-otp.mjs';
import {quoteDemoCheckout,saveCouponUse,savedCouponUse} from './coupons.mjs';
import {expireReservations,validateAndConsume} from './reservations.mjs';

// Called by signed-in checkout within the account write transaction.
export function orderWriter(db,now,customerOtpEnabled){
 const getProduct=db.prepare('SELECT * FROM public_variants WHERE id=?');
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
 const saveOrderInTransaction=(items,key,pin,coupon,choice)=>{
   const cart=JSON.stringify(items);
    const previous=findOrder.get(key);
    if(previous){
      if(previous.cart_json!==cart)throw problem(409,'That retry key belongs to a different cart.');
      if(choice!==orderPaymentChoice(db,previous.id))throw problem(409,'That retry key belongs to another demo payment choice.');
      const saved=orderDelivery(previous.id);
      const promotion=savedCouponUse(db,previous.id);
      if(pin!==saved.pin||coupon!==(promotion?.code??null))throw problem(409,'That retry key belongs to a different cart or delivery review.');
      return {status:200,id:previous.id,...(previous.state==='cancelled'?{cancelled:true}:{}),currency:previous.currency,subtotalMinor:previous.subtotal_minor,...paymentFields(choice),...withShipping(saved,previous.subtotal_minor,promotion)};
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
    if(checkoutOtpPolicy(db,customerOtpEnabled,heldChoice))assertCheckoutOtp(db,key,checkedAt);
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
    return {status:201,id,currency:'INR',subtotalMinor,...paymentFields(choice),...withShipping(delivery??{},subtotalMinor,delivery?.coupon)};
 };
 return {catalogueLines,saveOrderInTransaction};
}
