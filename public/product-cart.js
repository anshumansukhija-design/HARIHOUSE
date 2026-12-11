import {readCart,writeCart,MAX_PRODUCTS,MAX_QUANTITY} from './cart-store.mjs';

const buy=document.querySelector('[data-cart-product]');
const sku=buy.dataset.cartProduct;
const button=buy.querySelector('button');
const status=buy.querySelector('[role="status"]');
button.hidden=false;
button.addEventListener('click',()=>{
 try{
  const cart=readCart(localStorage);
  const count=cart[sku]??0;
  if(!count&&Object.keys(cart).length>=MAX_PRODUCTS){
   status.textContent='Your cart already has 12 different products. Open the cart to make room.';
   return;
  }
  const available=Number(buy.dataset.available??MAX_QUANTITY);
  const limit=Math.min(MAX_QUANTITY,available);
  if(count>=limit){
   status.textContent=limit===MAX_QUANTITY?'You already have the maximum of 99 for this item.':'Your cart already includes the available quantity for this item.';
   return;
  }
  cart[sku]=count+1;
  writeCart(localStorage,cart);
  status.textContent='Added to cart. Quantity in your cart: '+cart[sku]+'.';
 }catch{
  status.textContent='This browser couldn’t save your cart. Open the shop to add the item there.';
 }
});
