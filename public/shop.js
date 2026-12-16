import {loadAccountCheckout,changeAccountCheckout,setAccountQuantity,cartMessage} from "./account-cart.js";
import {browseProducts,lightChoices,lightOptions,publishedLight,plantingSpaces,validPlantingSpace,publishedSpaces} from "./catalogue-browse.mjs";
import {MAX_QUANTITY} from "./cart-limits.mjs";
import {cartDeliveryResult} from './cart-delivery-result.mjs';
import {escapeHtml} from "./html.mjs";

const color = value => /^#[a-f0-9]{6}$/i.test(value) ? value : "inherit";
let deliveryCheck=0;
function clearDeliveryResult(){
 deliveryCheck++;
 $("quoteResult").textContent="";
}
let inventory=[];
let catalogueReady=false;
const previewMode=document.body.hasAttribute("data-home-preview");
const $=id=>document.getElementById(id);
const money=n=>new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",minimumFractionDigits:0,maximumFractionDigits:2}).format(n);
const art={
 seed:'<rect x="33" y="14" width="78" height="104" rx="7" fill="currentColor"/><path d="M34 33h76m-76 66h76" stroke="#fff1d0" stroke-width="2"/><circle cx="72" cy="67" r="24" fill="#fff1d0"/><path d="M72 85V59m0 15Q57 74 56 61q15 1 16 13Zm0-7q0-14 14-15-1 14-14 15Z" stroke="currentColor" stroke-width="2.5" fill="currentColor"/>',
 pot:'<path d="M29 49h86l-11 61H41z" fill="currentColor"/><rect x="22" y="39" width="100" height="18" rx="4" fill="currentColor"/><path d="M34 51h76m-60 11 5 40m14-40 2 40m14-40-2 40m14-40-5 40" stroke="#fff6dc" stroke-width="2" opacity=".55"/>',
 soil:'<path d="M32 24h79l12 86H21z" fill="currentColor"/><path d="M33 31h76m-83 69h92" stroke="#fff1d0" stroke-width="2"/><rect x="46" y="45" width="52" height="44" rx="5" fill="#fff1d0"/><path d="M56 72q10-6 16 0t16 0m-32 7q10-6 16 0t16 0m-17-12q-9-13 4-14 6 8-4 14Z" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>',
 tool:'<g transform="rotate(38 72 69)"><rect x="65" y="11" width="14" height="48" rx="6" fill="#aa683d"/><rect x="68" y="53" width="8" height="16" fill="currentColor"/><path d="M53 65h38v15q0 19-19 37-19-18-19-37z" fill="currentColor"/><path d="M72 69v30" stroke="#edf3e9" stroke-width="2" opacity=".6"/></g>',
 fork:'<g transform="rotate(38 72 69)"><rect x="65" y="11" width="14" height="48" rx="6" fill="#aa683d"/><path d="M72 55v54m-16 4V81q0-10 16-11 16 1 16 11v32" stroke="currentColor" stroke-width="7" stroke-linecap="round" fill="none"/></g>'
};
const linkedSpace=new URLSearchParams(location.search).get("space");
let selectedSpace=validPlantingSpace(linkedSpace)?linkedSpace:"";
let category="All",cart=null,accountState="loading",cartBusy=false,cartRead=false,cartEpoch=0,checkout=null,checkoutBusy=false;
function select(name){category=name;for(const el of $("filters").children)el.setAttribute("aria-pressed",String(el.dataset.category===name));renderProducts()}
function renderProducts(){
 const matches=browseProducts(inventory,{category,query:$("query").value,light:$("shopLight").value,space:selectedSpace,sort:$("shopSort").value});
 $("spaceFilterHelp").hidden=!selectedSpace;
 $("results").textContent=matches.length+" products found";
 $("products").innerHTML=matches.length?matches.map(p=>'<article class="card">'+(p.photoAlt?'<img class="card-photo" loading="lazy" src="/media/products/'+encodeURIComponent(p.id)+'.jpg" alt="'+escapeHtml(p.photoAlt)+'">':'<div class="art" style="--tone:'+color(p.tone)+';color:'+color(p.ink)+'" aria-hidden="true"><svg viewBox="0 0 144 130">'+(Object.hasOwn(art,p.art)?art[p.art]:'')+'</svg></div>')+'<div class="card-body"><p class="tag">'+escapeHtml(p.category)+(publishedLight(p.light)?' · '+escapeHtml(lightOptions[p.light]):'')+'</p><h3><a href="/products/'+encodeURIComponent(p.id)+'">'+escapeHtml(p.name)+'</a></h3><p class="details">'+escapeHtml(p.details)+'</p><div class="purchase"><strong>'+money(p.price)+'</strong>'+productCartControl(p)+'</div></div></article>').join(""):'<div class="empty"><p>'+(selectedSpace?'No tagged products match this planting space and the current filters.':'No products match. Try changing your search or filters.')+'</p><button class="pill" id="clearFilters">Clear filters</button></div>';
}
function productCartControl(p){
 if(accountState==="signed-out")return '<a href="/account">Sign in to add</a>';
 return '<button data-add="'+escapeHtml(p.id)+'"'+(previewMode||!cart?' disabled':'')+
  ' aria-label="Add '+escapeHtml(p.name)+' to cart">Add to cart</button>';
}
function openRequestedCart(){
 if(previewMode||location.hash!=="#cart")return;
 history.replaceState(null,"",location.pathname+location.search);
 if(!$("cart").open)$("cart").showModal();
}
function statusFor(error){
 accountState=error.status===401?"signed-out":error.status===404?"off":"error";
 return cartMessage(error);
}
async function refreshCart(){
 if(previewMode||cartBusy||cartRead||checkoutBusy)return;
 const epoch=cartEpoch;
 cartRead=true;
 try{
  const next=await loadAccountCheckout();
  if(epoch!==cartEpoch)return;
  installCheckout(next,next.csrf);
  accountState="ready";$("checkoutStatus").textContent="";
 }catch(error){
  if(epoch!==cartEpoch)return;
  cart=null;checkout=null;clearDeliveryResult();$("checkoutStatus").textContent=statusFor(error);
 }finally{
  if(epoch===cartEpoch){
   cartRead=false;renderCart();
   if(catalogueReady)renderProducts();
  }
 }
}
async function update(id,delta){
 if(previewMode||cartRead||cartBusy||checkoutBusy||checkout?.review||!cart)return;
 const quantity=(cart.items.find(row=>row.id===id)?.quantity??0)+delta;
 if(quantity<0||quantity>MAX_QUANTITY)return;
 const epoch=cartEpoch;
 cartBusy=true;
 let message="";
 try{
  const next=await setAccountQuantity(cart,id,quantity);
  if(epoch!==cartEpoch)return;
  cart=next;clearDeliveryResult();$("checkoutStatus").textContent="";
  $("updates").textContent=quantity===0?"Item removed from your account cart.":"Account cart updated. Quantity: "+quantity+".";
 }catch(error){
  if(epoch!==cartEpoch)return;
  message=cartMessage(error);
  if([401,403,409].includes(error.status)){cartBusy=false;await refreshCart();}
 }finally{
  if(epoch===cartEpoch){cartBusy=false;renderCart();
   if(message)($("cart").open?$("checkoutStatus"):$("updates")).textContent=message;
  }
 }
}
function installCheckout(next,csrf){
 if(cart?.revision!==next.cart.revision||cart?.csrf!==csrf||next.review)clearDeliveryResult();
 if(checkout?.review?.version!==next.review?.version||cart?.csrf!==csrf)$("accountCode").value="";
 checkout=next;cart={...next.cart,csrf};
 if(next.review){
  $("demoPin").value=next.review.pin;$("accountCoupon").value=next.review.coupon;
  $("accountPayment").value=next.review.paymentDemo;
 }
}
function renderCheckout(){
 const review=checkout?.review,canReview=Boolean(cart?.items.length)&&!cart.items.some(r=>!r.product)&&!review;
 $("accountCheckoutStart").hidden=!canReview;
 $("accountCheckoutReview").hidden=!review;
 $("accountCod").hidden=!checkout?.codAvailable;
 if(!checkout?.codAvailable&&!review)$("accountPayment").value="none";
 $("accountReview").disabled=checkoutBusy||!canReview;
 $("accountRelease").disabled=checkoutBusy;
 $("demoPin").readOnly=Boolean(review)||checkoutBusy;
 $("accountOtp").hidden=!review?.verificationRequired||Boolean(review?.verified)||Boolean(review?.stale);
 $("accountSendCode").disabled=$("accountVerifyCode").disabled=checkoutBusy;
 $("accountConfirm").disabled=checkoutBusy||!review||review.stale||review.verificationRequired&&!review.verified;
 if(review){
  $("activeCheckoutQuote").textContent="Demo total: "+money(review.totalMinor/100)+
   " (delivery "+money(review.shippingMinor/100)+", discount "+money(review.discountMinor/100)+"). "+
   (review.paymentDemo==="cod-demo"?"Cash-on-delivery simulation. ":"")+
   (review.stale?"Your cart changed. Release this hold and review the latest items.":"Stock is held until "+new Date(review.expiresAt).toLocaleTimeString()+".");
 }
 const order=checkout?.order;
 $("checkoutReceipt").hidden=!order||Boolean(review);
 if(order){
  const link=document.createElement("a");
  link.href="/account/orders/"+encodeURIComponent(order.id);
  link.textContent="View demo order";
  $("checkoutReceipt").replaceChildren("Demo order "+order.id.slice(0,8).toUpperCase()+
   (order.state==="cancelled"?" was cancelled. ":" saved to this account. Original total: "+money(order.totalMinor/100)+". No payment or shipment. "),link);
 }else $("checkoutReceipt").replaceChildren();
}
function renderCart(){
 const items=cart?.items??[];
 $("count").textContent=items.reduce((sum,row)=>sum+row.quantity,0);
 $("cartSignin").hidden=accountState!=="signed-out";
 $("cartRetry").hidden=accountState!=="error";
 $("cartRows").innerHTML=items.length?items.map(row=>{
  const {id,quantity,product}=row,name=product?.name??("No longer listed ("+id+")");
  return '<div class="cart-row"><div><strong>'+escapeHtml(name)+'</strong><div>'+
   (product?money(product.priceMinor*quantity/100):"Remove this item before checkout.")+'</div></div><div class="qty">'+
   '<button data-step="-1" data-id="'+escapeHtml(id)+'" aria-label="Remove one '+escapeHtml(name)+'">−</button><span>'+quantity+'</span>'+
   '<button data-step="1" data-id="'+escapeHtml(id)+'" aria-label="Add one '+escapeHtml(name)+'"'+(!product||quantity===MAX_QUANTITY?' disabled':'')+'>+</button></div></div>';
 }).join(""):cart?"<p>Your account cart is empty.</p>":"";
 $("cartFoot").hidden=!items.length;
 $("total").textContent=money(items.reduce((sum,row)=>sum+(row.product?.priceMinor??0)*row.quantity,0)/100);
 $("deliveryQuote").disabled=!items.length||items.some(row=>!row.product)||Boolean(checkout?.review)||checkoutBusy;
 if(checkout?.review||checkoutBusy)for(const b of $("cartRows").querySelectorAll("button"))b.disabled=true;
 renderCheckout();
}
window.addEventListener("pageshow",event=>{if(event.persisted)void refreshCart();openRequestedCart();});
window.addEventListener("hashchange",openRequestedCart);
window.addEventListener("pagehide",event=>{
 if(!event.persisted)return;
 cartEpoch++;cart=null;checkout=null;cartBusy=cartRead=checkoutBusy=false;accountState="loading";clearDeliveryResult();
 $("checkoutStatus").textContent="Checking sign-in…";renderCart();if(catalogueReady)renderProducts();
});
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible")void refreshCart();});
for(const name of ["All","Seeds","Pots","Soil","Tools","Saplings","Supplies","Kits"]){const b=document.createElement("button");b.textContent=name;b.dataset.category=name;b.addEventListener("click",()=>select(name));$("filters").append(b)}
$("query").addEventListener("input",renderProducts);
$("shopLight").addEventListener("change",renderProducts);
function setSpace(space){
 selectedSpace=validPlantingSpace(space)?space:"";
 $("shopSpace").value=selectedSpace;
 const url=new URL(location.href);
 if(selectedSpace)url.searchParams.set("space",selectedSpace);
 else url.searchParams.delete("space");
 history.replaceState(history.state,"",url);
}
$("shopSpace").addEventListener("change",()=>{setSpace($("shopSpace").value);renderProducts();});
$("shopSort").addEventListener("change",renderProducts);
function refreshBrowseControls(){
 const light=$("shopLight");
 const selected=light.value;
 const choices=lightChoices(inventory);
 light.replaceChildren(new Option("Any light",""),...choices.map(([id,label])=>new Option(label,id)));
 if(choices.some(([id])=>id===selected))light.value=selected;
 $("shopLightGroup").hidden=choices.length===0;
 const space=$("shopSpace");
 space.replaceChildren(new Option("Any planting space",""),...Object.entries(plantingSpaces).map(([id,label])=>new Option(label,id)));
 space.value=selectedSpace;
 $("shopSpaceGroup").hidden=!selectedSpace&&!inventory.some(p=>publishedSpaces(p.spaces).length);
 $("browseControls").hidden=inventory.length===0&&!selectedSpace;
}
$("products").addEventListener("click",e=>{if(e.target.dataset.add)update(e.target.dataset.add,1);if(e.target.id==="clearFilters"){$("query").value="";$("shopLight").value="";$("shopSort").value="default";setSpace("");select("All");$("query").focus()}});
$("cartRows").addEventListener("click",async e=>{
 const {step,id}=e.target.dataset;
 if(!step)return;
 await update(id,Number(step));
 const buttons=Array.from($("cartRows").querySelectorAll("button"));
 (buttons.find(b=>b.dataset.id===id&&b.dataset.step===step&&!b.disabled)||buttons.find(b=>!b.disabled)||$("closeCart")).focus();
});
$("openCart").addEventListener("click",()=>{if(!previewMode){$("cart").showModal();void refreshCart();}});
$("closeCart").addEventListener("click",()=>$("cart").close());
$("cartRetry").addEventListener("click",refreshCart);
$("deliveryQuote").addEventListener("click",async()=>{
 if(!cart?.items.length||cart.items.some(row=>!row.product))return;
 const snapshot=cart,pin=$("demoPin").value,attempt=++deliveryCheck;
 const current=()=>attempt===deliveryCheck&&cart?.revision===snapshot.revision&&cart?.csrf===snapshot.csrf&&$("demoPin").value===pin&&!checkout?.review;
 $("quoteResult").textContent="Checking test delivery…";
 try{
  const response=await fetch("/api/demo-delivery",{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({pin,items:snapshot.items.map(({id,quantity})=>({id,quantity}))}),signal:AbortSignal.timeout(7000)});
  const result=await response.json();
  if(!current())return;
  if(!response.ok)throw Error(result.error);
  $("quoteResult").innerHTML=cartDeliveryResult(result,pin,snapshot.items);
 }catch(error){if(current())$("quoteResult").textContent=error.message||"Could not check demo delivery.";}
});
$("demoPin").addEventListener("input",clearDeliveryResult);
async function checkoutAction(action){
 if(!cart||checkoutBusy||cartBusy||cartRead)return;
 const epoch=cartEpoch;
 const input=action==="review"?{action,cartRevision:cart.revision,pin:$("demoPin").value,coupon:$("accountCoupon").value,
  paymentDemo:$("accountPayment").value}:{action,reviewVersion:checkout?.review?.version,...(action==="verify-code"?{code:$("accountCode").value}:{})};
 checkoutBusy=true;renderCart();
 try{
  const next=await changeAccountCheckout(cart.csrf,input);
  if(epoch!==cartEpoch)return;
  installCheckout(next,cart.csrf);
  $("checkoutStatus").textContent=action==="send-code"?"Code sent to the local test inbox.":
   action==="verify-code"?"This checkout was verified.":action==="release"?"Stock hold released.":"";
  if(action==="verify-code")$("accountCode").value="";
 }catch(error){
  if(epoch!==cartEpoch)return;
  if([401,403,409,410,428].includes(error.status)){checkoutBusy=false;await refreshCart();}
  $("checkoutStatus").textContent=error.message||"Could not complete demo checkout. Reopen the cart to see its current state.";
 }finally{
  if(epoch===cartEpoch){checkoutBusy=false;renderCart();}
 }
}
for(const [id,action] of [["accountReview","review"],["accountConfirm","confirm"],["accountRelease","release"],
 ["accountSendCode","send-code"],["accountVerifyCode","verify-code"]])
 $(id).addEventListener("click",()=>checkoutAction(action));
async function init(){
 try{
  const response=await fetch("/api/products");
  if(!response.ok)throw Error("Catalogue unavailable");
  inventory=await response.json();
  catalogueReady=true;
  refreshBrowseControls();
  select("All");renderCart();openRequestedCart();
 }catch{
  $("results").textContent="Catalogue unavailable";
  $("products").innerHTML='<div class="empty"><p>Couldn’t load products right now.</p><button class="pill" id="retry">Retry</button></div>';
  $("retry").addEventListener("click",init);
 }
}
void refreshCart();
init();
