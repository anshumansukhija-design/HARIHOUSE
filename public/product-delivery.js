const section=document.querySelector('[data-delivery-product]');
const sku=section.dataset.deliveryProduct;
const form=section.querySelector('form');
const pin=form.elements.namedItem('pin');
const submit=form.querySelector('button');
const result=section.querySelector('[role="status"]');
const money=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'});
let current=null;
section.hidden=false;

pin.addEventListener('input',()=>{
 current?.abort();
 current=null;
 submit.disabled=false;
 result.textContent='';
});

form.addEventListener('submit',async event=>{
 event.preventDefault();
 if(current)return;
 const code=pin.value.trim();
 if(!/^0[0-9]{5}$/.test(code)){
  result.textContent='Enter a six-digit test PIN beginning with 0.';
  return;
 }
 const request=new AbortController();
 current=request;
 submit.disabled=true;
 result.textContent='Checking demo delivery…';
 const timeout=setTimeout(()=>request.abort(),8000);
 try{
  const response=await fetch('/api/demo-delivery',{
   method:'POST',headers:{'Content-Type':'application/json'},signal:request.signal,
   body:JSON.stringify({pin:code,items:[{id:sku,quantity:1}]})
  });
  if(!response.ok)throw Error('Delivery check failed');
  const quote=await response.json();
  if(current!==request)return;
  const [line]=quote.lines;
  if(quote.mode!=='published'||quote.pin!==code||quote.lines.length!==1||
     line.id!==sku||line.quantity!==1||typeof line.eligible!=='boolean')throw Error('Unexpected quote');
  if(!line.eligible){
   result.textContent='Not eligible for demo delivery at this test PIN. '+(line.reason??'');
   return;
  }
  if(!Number.isSafeInteger(quote.shippingMinor)||quote.shippingMinor<0)throw Error('Unexpected delivery fee');
  result.textContent='Eligible for demo delivery. Estimated delivery fee: '+money.format(quote.shippingMinor/100)+' for this one-item order.';
 }catch{
  if(current===request)result.textContent='Couldn’t check demo delivery. Please try again.';
 }finally{
  clearTimeout(timeout);
  if(current===request){
   current=null;
   submit.disabled=false;
  }
 }
});
