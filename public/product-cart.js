import {loadAccountCart,setAccountQuantity,cartMessage} from './account-cart.js';
import {MAX_QUANTITY} from './cart-limits.mjs';

const buy=document.querySelector('[data-cart-product]');
const sku=buy.dataset.cartProduct,button=buy.querySelector('button'),status=buy.querySelector('[role="status"]');
const signIn=buy.querySelector('[data-cart-signin]');
let cart=null,busy=false,epoch=0;
async function refresh(){
 if(busy)return;
 const ticket=++epoch;
 busy=true;button.disabled=true;
 try{
  const next=await loadAccountCart();
  if(ticket!==epoch)return;
  cart=next;button.hidden=false;signIn.hidden=true;status.textContent='';
 }catch(error){
  if(ticket!==epoch)return;
  cart=null;button.hidden=true;signIn.hidden=error.status!==401;
  status.textContent=cartMessage(error);
 }finally{
  if(ticket===epoch){busy=false;button.disabled=!cart;}
 }
}
button.addEventListener('click',async()=>{
 if(!cart||busy)return;
 const quantity=(cart.items.find(row=>row.id===sku)?.quantity??0)+1;
 if(quantity>MAX_QUANTITY){status.textContent='A cart can hold at most 99 units of this item.';return;}
 const ticket=epoch;
 try{
  busy=true;button.disabled=true;
  const next=await setAccountQuantity(cart,sku,quantity);
  if(ticket!==epoch)return;
  cart=next;status.textContent='Added to your account cart. Quantity: '+quantity+'.';
 }catch(error){
  if(ticket!==epoch)return;
  if([401,403,409].includes(error.status)){busy=false;await refresh();}
  if(error.status!==401)status.textContent=cartMessage(error);
 }finally{if(ticket===epoch){busy=false;button.disabled=!cart;}}
});
window.addEventListener('pagehide',event=>{if(event.persisted){epoch++;cart=null;busy=false;button.hidden=true;status.textContent='Checking sign-in…';}});
window.addEventListener('pageshow',event=>{if(event.persisted)refresh();});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')refresh();});
refresh();
