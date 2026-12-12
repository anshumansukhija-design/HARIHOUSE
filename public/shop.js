import {readCheckout,writeCheckout,clearCheckout} from './checkout-recovery.mjs';
import {browseProducts,lightChoices,lightOptions,publishedLight,plantingSpaces,validPlantingSpace,publishedSpaces} from "./catalogue-browse.mjs";
import {CART_KEY,readCart,writeCart,withoutOrderedItems,MAX_PRODUCTS,MAX_QUANTITY} from "./cart-store.mjs";
import {escapeHtml} from "./html.mjs";

const color = value => /^#[a-f0-9]{6}$/i.test(value) ? value : "inherit";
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
let category="All";let cart=Object.create(null);let orderAttempt=null;let reviewed=null;let reviewedBasket=null;let orderPending=false;let uncertain=false;let checkoutOtpVerified=false;
function select(name){category=name;for(const el of $("filters").children)el.setAttribute("aria-pressed",String(el.dataset.category===name));renderProducts()}
function renderProducts(){
 const matches=browseProducts(inventory,{category,query:$("query").value,light:$("shopLight").value,space:selectedSpace,sort:$("shopSort").value});
 $("spaceFilterHelp").hidden=!selectedSpace;
 $("results").textContent=matches.length+" products found";
 $("products").innerHTML=matches.length?matches.map(p=>'<article class="card">'+(p.photoAlt?'<img class="card-photo" loading="lazy" src="/media/products/'+encodeURIComponent(p.id)+'.jpg" alt="'+escapeHtml(p.photoAlt)+'">':'<div class="art" style="--tone:'+color(p.tone)+';color:'+color(p.ink)+'" aria-hidden="true"><svg viewBox="0 0 144 130">'+(Object.hasOwn(art,p.art)?art[p.art]:'')+'</svg></div>')+'<div class="card-body"><p class="tag">'+escapeHtml(p.category)+(publishedLight(p.light)?' · '+escapeHtml(lightOptions[p.light]):'')+'</p><h3><a href="/products/'+encodeURIComponent(p.id)+'">'+escapeHtml(p.name)+'</a></h3><p class="details">'+escapeHtml(p.details)+'</p><div class="purchase"><strong>'+money(p.price)+'</strong><button data-add="'+escapeHtml(p.id)+'"'+(previewMode?' disabled title="Unavailable in preview"':'')+' aria-label="Add '+escapeHtml(p.name)+' to cart">Add to cart</button></div></div></article>').join(""):'<div class="empty"><p>'+(selectedSpace?'No tagged products match this planting space and the current filters.':'No products match. Try changing your search or filters.')+'</p><button class="pill" id="clearFilters">Clear filters</button></div>';
}
function listedCart(saved){
 return Object.fromEntries(inventory.filter(p=>saved[p.id]).map(p=>[p.id,saved[p.id]]));
}
function syncCart(clean=false){
 if(previewMode||!catalogueReady||orderPending||reviewed)return;
 try{
  const saved=readCart(localStorage);
  const next=listedCart(saved);
  if(clean&&Object.keys(next).length!==Object.keys(saved).length)writeCart(localStorage,next);
  if(JSON.stringify(cart)!==JSON.stringify(next)){
   cart=next;orderAttempt=null;
   $("quoteResult").textContent="";
   renderCart();
  }
 }catch{}
}
function openRequestedCart(){
 if(previewMode||!catalogueReady||location.hash!=="#cart")return;
 history.replaceState(null,"",location.pathname+location.search);
 if(!$("cart").open)$("cart").showModal();
}
window.addEventListener("pageshow",()=>{syncCart();openRequestedCart()});
window.addEventListener("hashchange",openRequestedCart);
window.addEventListener("storage",event=>{if(event.key===CART_KEY||event.key===null)syncCart()});
function update(id,delta){
 if(previewMode)return;
 if(orderPending||reviewed)return;const p=inventory.find(x=>x.id===id);if(!p)return;
 if(delta>0&&!cart[id]&&Object.keys(cart).length>=MAX_PRODUCTS){
  ($("cart").open?$("checkoutStatus"):$("updates")).textContent="A cart can hold up to 12 different products.";
  return;
 }
 orderAttempt=null;$("quoteResult").textContent="";const n=Math.max(0,Math.min(MAX_QUANTITY,(cart[id]||0)+delta));if(n)cart[id]=n;else delete cart[id];
 try{writeCart(localStorage,cart)}catch{}
 $("checkoutStatus").textContent="";renderCart();
 $("updates").textContent=delta>0?p.name+": "+n+" in cart":p.name+": "+n+" remaining in cart";
}
function renderCart(){
 const products=new Map(inventory.map(p=>[p.id,p]));
 const items=reviewed?Object.keys(cart).map(id=>products.get(id)??{id,name:'Previously reviewed SKU '+id,price:null}):
  inventory.filter(p=>cart[p.id]);
 $("count").textContent=Object.values(cart).reduce((a,b)=>a+b,0);
 $("cartRows").innerHTML=items.length?items.map(p=>'<div class="cart-row"><div><strong>'+escapeHtml(p.name)+'</strong><div>'+(p.price===null?'Price will be rechecked':money(p.price*cart[p.id]))+'</div></div><div class="qty"><button data-step="-1" data-id="'+escapeHtml(p.id)+'" aria-label="Remove one '+escapeHtml(p.name)+'">−</button><span>'+cart[p.id]+'</span><button data-step="1" data-id="'+escapeHtml(p.id)+'" aria-label="Add one '+escapeHtml(p.name)+'" '+(cart[p.id]===MAX_QUANTITY?'disabled':'')+'>+</button></div></div>').join(""):'<p>Your cart is empty. Add a product to try it out.</p>';
 $("cartFoot").hidden=!items.length;
 $("total").textContent=reviewed?money(reviewed.subtotalMinor/100):money(items.reduce((sum,p)=>sum+cart[p.id]*p.price,0));
 const verification=Boolean(reviewed?.verificationRequired);
 $("checkoutOtp").hidden=!verification||checkoutOtpVerified;
 $("checkout").disabled=orderPending||(verification&&!checkoutOtpVerified);
 $("checkout").textContent=reviewed?(uncertain?"Retry demo confirmation":"Confirm demo order"):"Review demo checkout";
 $("releaseHold").hidden=!reviewed||uncertain;
 $("demoPin").readOnly=Boolean(reviewed);$("demoCoupon").readOnly=Boolean(reviewed);
 $("deliveryQuote").disabled=Boolean(reviewed);
 $("demoPayment").disabled=Boolean(reviewed||orderPending);
 for(const b of $("cartRows").querySelectorAll("button"))if(reviewed)b.disabled=true;
}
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
$("cartRows").addEventListener("click",e=>{const {step,id}=e.target.dataset;if(!step)return;update(id,Number(step));const buttons=Array.from($("cartRows").querySelectorAll("button"));(buttons.find(b=>b.dataset.id===id&&b.dataset.step===step&&!b.disabled)||buttons.find(b=>!b.disabled)||$("closeCart")).focus()});
$("openCart").addEventListener("click",()=>{if(!previewMode)$("cart").showModal()});
$("closeCart").addEventListener("click",()=>$("cart").close());
function persistReview(){
 if(!reviewed||!reviewedBasket)return;
 try{writeCheckout(sessionStorage,{orderKey:orderAttempt,basket:reviewedBasket,quote:reviewed,uncertain,verifiedHint:checkoutOtpVerified})}catch{}
}
function reviewText(result){
 return "Review subtotal "+money(result.subtotalMinor/100)+", demo delivery "+money(result.shippingMinor/100)+
   (result.discountMinor?", coupon −"+money(result.discountMinor/100):"")+", total "+money(result.totalMinor/100)+"."+(result.paymentDemo==="cod-demo"?" Cash-on-delivery simulation selected.":"");
}
function restoreReview(){
 if(previewMode)return;
 let snapshot;
 try{snapshot=readCheckout(sessionStorage)}catch{return;}
 if(!snapshot)return;
 orderAttempt=snapshot.orderKey;
 reviewed=snapshot.quote;
 reviewedBasket=snapshot.basket;
 uncertain=snapshot.uncertain;
 checkoutOtpVerified=snapshot.verifiedHint;
 cart=Object.fromEntries(reviewedBasket.items.map(line=>[line.id,line.quantity]));
 $("demoPin").value=reviewedBasket.pin;
 $("demoCoupon").value=reviewedBasket.coupon;
 $("demoPayment").value=reviewedBasket.paymentDemo??"none";
 $("checkoutStatus").textContent=uncertain?
   "A previous confirmation may have gone through. Retry to check the same demo order.":
   reviewText(reviewed)+" Resumed in this tab. The store will recheck your hold when you confirm.";
 if(!$("cart").open)$("cart").showModal();
}
function resetReview(){
 try{clearCheckout(sessionStorage)}catch{}
 orderAttempt=null;
 reviewed=null;
 reviewedBasket=null;
 uncertain=false;
 checkoutOtpVerified=false;
 $("checkoutOtpStatus").textContent="";
 $("checkoutCode").value="";
 renderCart();
}
function release(key){
 return fetch("/api/demo-holds",{method:"DELETE",headers:{"Idempotency-Key":key}});
}
$("releaseHold").addEventListener("click",async()=>{
 if(!reviewed||orderPending||uncertain)return;
 orderPending=true;
 $("checkout").disabled=true;
 $("releaseHold").disabled=true;
 try{
  const r=await release(orderAttempt);
  if(!r.ok)throw Error();
  resetReview();
  $("checkoutStatus").textContent="Sample stock hold released. You can edit your cart.";
  $("checkout").focus();
 }catch{$("checkoutStatus").textContent="Could not release the hold yet. Retry or let it expire."}
 finally{orderPending=false;syncCart();renderCart();$("releaseHold").disabled=false}
});
function basket(){
 return reviewedBasket??{pin:$("demoPin").value,coupon:$("demoCoupon").value,items:Object.entries(cart).map(([id,quantity])=>({id,quantity})),
  ...($("demoPayment").value==="cod-demo"?{paymentDemo:"cod-demo"}:{})};
}
function deliveryResult(result){
 const list=document.createElement("ul");
 for(const line of result.lines){
  const row=document.createElement("li");
  row.textContent=line.name+" × "+line.quantity+": "+(line.reason||"Eligible");
  list.append(row);
 }
 const sub=document.createElement("p");
 sub.textContent="Eligible subtotal "+money(result.subtotalMinor/100)+" · Demo delivery "+money(result.shippingMinor/100)+(result.coupon?" · Coupon −"+money(result.coupon.discountMinor/100):"")+" · Total "+money(result.totalMinor/100);
 $("quoteResult").replaceChildren(list,sub);
}
for(const field of ["demoPin","demoCoupon","demoPayment"])$(field).addEventListener("input",()=>{
 if(!reviewed&&!orderPending){orderAttempt=null;$("quoteResult").textContent="";}
});
$("deliveryQuote").addEventListener("click",async ()=>{
 if(orderPending||reviewed||!Object.keys(cart).length)return;
 orderPending=true;
 $("deliveryQuote").disabled=true;
 $("checkout").disabled=true;
 $("demoPin").readOnly=true;$("demoCoupon").readOnly=true;
 try{
  const r=await fetch("/api/demo-delivery",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(basket())});
  const result=await r.json();
  if(r.ok)deliveryResult(result);
  else $("quoteResult").textContent=result.error||"Could not check delivery.";
 }catch{$("quoteResult").textContent="Could not check delivery. Try again."}
 finally{orderPending=false;$("deliveryQuote").disabled=false;$("checkout").disabled=false;$("demoPin").readOnly=false;$("demoCoupon").readOnly=false}
});
async function checkoutOtpStep(step){
 if(!reviewed?.verificationRequired||checkoutOtpVerified||orderPending)return;
 orderPending=true;
 $("sendCheckoutCode").disabled=true;
 $("verifyCheckoutCode").disabled=true;
 $("releaseHold").disabled=true;
 try{
  const reply=await fetch("/api/demo-checkout-otp/"+step,{method:"POST",
   headers:{"Content-Type":"application/json","Idempotency-Key":orderAttempt},
   body:JSON.stringify(step==="verify"?{code:$("checkoutCode").value.trim()}:{})});
  const result=await reply.json();
  if(!reply.ok){
   if(result.verificationRequired===false){
    reviewed.verificationRequired=false;checkoutOtpVerified=false;uncertain=false;persistReview();
    $("checkoutStatus").textContent="This basket no longer requires a checkout code. You can confirm when ready.";
   }else if(reply.status===410){resetReview();$("checkoutStatus").textContent=result.error;}
   else $("checkoutOtpStatus").textContent=result.error||"Checkout verification could not be completed.";
   return;
  }
  if(step==="send"){$("checkoutOtpStatus").textContent="Checkout code sent to the local test inbox.";$("checkoutCode").focus();}
  else if(result.verified){
   checkoutOtpVerified=true;
   persistReview();
   $("checkoutCode").value="";
   $("checkoutStatus").textContent="This basket is verified. Confirm the demo order when ready.";
  }
 }catch{$("checkoutOtpStatus").textContent="Could not complete the verification step. Retry safely.";}
 finally{
  orderPending=false;
  $("sendCheckoutCode").disabled=false;
  $("verifyCheckoutCode").disabled=false;
  $("releaseHold").disabled=false;
  renderCart();
  if(checkoutOtpVerified)$("checkout").focus();
 }
}
$("sendCheckoutCode").addEventListener("click",()=>checkoutOtpStep("send"));
$("verifyCheckoutCode").addEventListener("click",()=>checkoutOtpStep("verify"));
$("checkout").addEventListener("click", async ()=>{
 if(previewMode||orderPending||!Object.keys(cart).length)return;
 orderPending=true;
 $("checkout").disabled=true;
 $("releaseHold").disabled=true;
 if(!orderAttempt)orderAttempt=crypto.randomUUID();
 const confirming=Boolean(reviewed),requestBasket=basket();
 if(confirming){uncertain=true;persistReview();}
 $("demoPin").readOnly=true;$("demoCoupon").readOnly=true;
 $("deliveryQuote").disabled=true;
 $("demoPayment").disabled=true;
 try{
  const response=await fetch(confirming?"/api/demo-orders":"/api/demo-holds",
   {method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":orderAttempt},
    body:JSON.stringify(requestBasket)});
  const result=await response.json();
  if(!response.ok){
   if(response.status===428&&reviewed){
    reviewed.verificationRequired=true;checkoutOtpVerified=false;uncertain=false;persistReview();renderCart();
    $("checkoutStatus").textContent=result.error;
    return;
   }
   if(response.status===410||[404,409].includes(response.status)&&confirming){
    // Conflicts and expiry are definitive; server failures are not.
    try{await release(orderAttempt)}catch{}
    resetReview();
   }else if(confirming){uncertain=true;renderCart()}
   $("checkoutStatus").textContent=result.error||"Could not complete demo checkout.";
   return;
  }
  if(!confirming){
   reviewed=result;
   reviewedBasket=requestBasket;
   persistReview();
   renderCart();
   $("quoteResult").textContent="";
   $("checkoutStatus").textContent=reviewText(result)+" This sample stock hold lasts up to five minutes.";
   return;
  }
  $("checkoutStatus").textContent="Demo order "+result.id.slice(0,8).toUpperCase()+(result.cancelled?" was cancelled. No payment was taken and nothing will ship.":" saved. No payment will be taken and nothing will ship."+(result.paymentDemo==="cod-demo"?" Cash-on-delivery simulation recorded.":""));
  if(/^\/track#[a-f0-9]{64}$/.test(result.trackingPath??"")){
   $("demoTrackingLink").href=result.trackingPath;
   $("savedTracking").hidden=false;
  }
  // Keep items added from another product page after checkout review started.
  try{
   cart=listedCart(withoutOrderedItems(readCart(localStorage),cart));
   writeCart(localStorage,cart);
  }catch{cart=Object.create(null)}
  $("demoCoupon").value="";
  $("quoteResult").textContent="";
  resetReview();
  $("closeCart").focus();
 }catch{
  if(confirming){uncertain=true;renderCart()}
  $("checkoutStatus").textContent=confirming?"Could not confirm the order. Retry to check without creating a duplicate.":"Could not review the cart. Retry to check the same hold.";
 }
 finally{orderPending=false;syncCart();$("checkout").disabled=Boolean(reviewed?.verificationRequired&&!checkoutOtpVerified);$("releaseHold").disabled=false;$("demoPin").readOnly=Boolean(reviewed);$("demoCoupon").readOnly=Boolean(reviewed);$("deliveryQuote").disabled=Boolean(reviewed);$("demoPayment").disabled=Boolean(reviewed);}
});
async function init(){
 try{
  const response=await fetch("/api/products");
  if(!response.ok)throw Error("Catalogue unavailable");
  inventory=await response.json();
  catalogueReady=true;
  refreshBrowseControls();
  syncCart(true);
  restoreReview();
  select("All"); renderCart();openRequestedCart();
 }catch{
  $("results").textContent="Catalogue unavailable";
  $("products").innerHTML='<div class="empty"><p>Couldn’t load products right now.</p><button class="pill" id="retry">Retry</button></div>';
  $("retry").addEventListener("click",init);
 }
}
init();
