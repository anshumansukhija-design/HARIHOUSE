const endpoint='/api/account/saved-items';
const toggle=document.querySelector('[data-save-product]');
const list=document.getElementById('saved-list');
const toggleButton=toggle?.querySelector('button');
const status=list?document.getElementById('saved-status'):toggle?.querySelector('[role="status"]');
const signIn=list?document.getElementById('saved-signin'):toggle?.querySelector('[data-saved-signin]');
const retry=document.getElementById('saved-retry');
const browse=document.getElementById('saved-browse');
const money=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'});
const productId=toggle?.dataset.saveProduct;
let items=[],csrf=null,sequence=0,loading=false,busy=false;

async function request(options={}){
 const r=await fetch(endpoint,{...options,cache:'no-store',signal:AbortSignal.timeout(7000)});
 let data;
 try{data=await r.json();}catch{data={};}
 if(!r.ok)throw Object.assign(Error(data.error??'Could not open Saved items.'),{status:r.status});
 return data;
}

function render(focusIndex=null){
 if(toggleButton){
  toggleButton.hidden=!csrf;
  toggleButton.disabled=busy||loading||!csrf;
  toggleButton.setAttribute('aria-pressed',String(items.some(item=>item.id===productId)));
  toggle.hidden=false;
 }
 if(!list)return;
 list.replaceChildren();
 if(!csrf)return;
 for(const {id,product} of items){
  const row=document.createElement('li'),detail=document.createElement('div'),name=document.createElement(product?'a':'strong');
  if(product){
   name.href='/products/'+encodeURIComponent(id);name.textContent=product.name;
   const amount=document.createElement('p');amount.textContent=money.format(product.priceMinor/100);
   detail.append(name,amount);
  }else{
   name.textContent='Product no longer listed';
   const sku=document.createElement('p');sku.textContent='SKU '+id;detail.append(name,sku);
  }
  const remove=document.createElement('button');
  remove.type='button';remove.className='pill outline';remove.textContent='Remove';
  remove.setAttribute('aria-label','Remove '+(product?.name??id)+' from Saved items');
  remove.disabled=busy||loading;
  remove.addEventListener('click',()=>change(id,false,Array.from(list.children).indexOf(row)));
  row.append(detail,remove);list.append(row);
 }
 status.textContent=items.length?items.length+(items.length===1?' saved item.':' saved items.'):
  'No saved products yet. Browse the shop and save a product for later.';
 if(focusIndex!==null)(list.children[Math.min(focusIndex,items.length-1)]?.querySelector('button')??browse)?.focus();
}

function hidePrivateState(){
 sequence++;loading=false;busy=false;items=[];csrf=null;
 signIn.hidden=true;
 if(retry)retry.hidden=true;
 render();
}

function failure(error){
 hidePrivateState();
 signIn.hidden=error.status!==401;
 status.textContent=error.status===401?'Sign in to use Saved items.':
   error.status===404?'Saved items are not enabled in this demo.':'Could not load your Saved items. Try again.';
 if(retry)retry.hidden=[401,404].includes(error.status);
}

async function refresh(){
 if(busy||loading)return;
 const ticket=++sequence;
 loading=true;
 try{
  const next=await request();
  if(ticket!==sequence)return;
  if(!Array.isArray(next.items)||typeof next.csrf!=='string')throw Error('Invalid account response.');
  items=next.items;csrf=next.csrf;signIn.hidden=true;
  if(retry)retry.hidden=true;
  loading=false;
  if(toggle)status.textContent='';
  render();
 }catch(error){if(ticket===sequence)failure(error);}
 finally{if(ticket===sequence)loading=false;}
}

async function change(id,save,focusIndex=null){
 if(!csrf||busy||loading)return;
 busy=true;
 const ticket=sequence;
 if(toggleButton)toggleButton.disabled=true;
 if(list)for(const button of list.querySelectorAll('button'))button.disabled=true;
 try{
  const next=await request({method:'POST',headers:{'Content-Type':'application/json','X-Hari-CSRF':csrf},
   body:JSON.stringify({id,save})});
  if(ticket!==sequence)return;
  items=next.items;
  busy=false;render(focusIndex);
  if(toggle)status.textContent=save?'Added to your Saved items.':'Removed from your Saved items.';
 }catch(error){
  if(ticket!==sequence)return;
  if(error.status===401)failure(error);
  else if(error.status===403){hidePrivateState();await refresh();}
  else{busy=false;render(focusIndex);status.textContent=error.message;}
 }finally{if(ticket===sequence)busy=false;}
}

if(status&&signIn){
 toggleButton?.addEventListener('click',()=>change(productId,!items.some(item=>item.id===productId)));
 retry?.addEventListener('click',refresh);
 window.addEventListener('pagehide',event=>{if(event.persisted){hidePrivateState();status.textContent='Checking sign-in…';}});
 window.addEventListener('pageshow',event=>{if(event.persisted)refresh();});
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')refresh();});
 refresh();
}
