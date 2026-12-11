import {readSaved,updateSaved,savedProducts,SAVED_KEY} from './saved-store.mjs';

const toggle=document.querySelector('[data-save-product]');
const list=document.getElementById('saved-list');
const sameStore=key=>key===SAVED_KEY||key===null;
if(toggle){
 const button=toggle.querySelector('button'),message=toggle.querySelector('[role="status"]'),id=toggle.dataset.saveProduct;
 function show(){
  try{
   const saved=readSaved(localStorage).includes(id);
   button.setAttribute('aria-pressed',String(saved));
   toggle.hidden=false;
   return saved;
  }catch{
   toggle.hidden=false;
   button.disabled=true;
   message.textContent='Saved items are unavailable in this browser.';
   return null;
  }
 }
 button.addEventListener('click',()=>{
  try{
   const add=!readSaved(localStorage).includes(id);
   updateSaved(localStorage,id,add);
   show();
   message.textContent=add?'Added to Saved items.':'Removed from Saved items.';
  }catch(error){message.textContent=error instanceof RangeError?error.message:'Could not update Saved items in this browser.';}
 });
 window.addEventListener('storage',event=>{if(sameStore(event.key))show()});
 window.addEventListener('pageshow',show);
 show();
}

if(list){
 const status=document.getElementById('saved-status'),retry=document.getElementById('saved-retry');
 const money=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'});
 let sequence=0;
 async function refresh(focusIndex=null){
  const run=++sequence;
  status.textContent='';
  list.replaceChildren();
  retry.hidden=true;
  let ids;
  try{ids=readSaved(localStorage)}
  catch{status.textContent='Saved items are unavailable in this browser.';return;}
  if(!ids.length){
   status.textContent='No saved products yet. Browse the shop and save a product for later.';
   if(focusIndex!==null)document.getElementById('saved-browse').focus();
   return;
  }
  status.textContent='Loading saved products…';
  try{
   const response=await fetch('/api/products',{signal:AbortSignal.timeout(7000)});
   if(!response.ok)throw Error();
   const products=await response.json();
   if(run!==sequence)return;
   if(!Array.isArray(products))throw Error();
   for(const {id,product} of savedProducts(ids,products)){
    const row=document.createElement('li'),detail=document.createElement('div'),name=document.createElement(product?'a':'strong');
    if(product){
     name.href='/products/'+encodeURIComponent(id);
     name.textContent=product.name;
     const amount=document.createElement('p');
     amount.textContent=money.format(product.priceMinor/100);
     detail.append(name,amount);
    }else{
     name.textContent='Product no longer listed';
     const sku=document.createElement('p');sku.textContent='SKU '+id;
     detail.append(name,sku);
    }
    const remove=document.createElement('button');
    remove.type='button';remove.className='pill outline';remove.textContent='Remove';
    remove.setAttribute('aria-label','Remove '+(product?.name??id)+' from Saved items');
    remove.addEventListener('click',()=>{
     try{
      const index=Array.from(list.children).indexOf(row);
      updateSaved(localStorage,id,false);void refresh(index);
     }catch{status.textContent='Could not remove that item. Try again.';}
    });
    row.append(detail,remove);list.append(row);
   }
   status.textContent=ids.length===1?'1 saved item.':ids.length+' saved items.';
   if(focusIndex!==null)list.children[Math.min(focusIndex,list.children.length-1)]?.querySelector('button').focus();
  }catch{
   if(run!==sequence)return;
   status.textContent='Could not load the catalogue. Your saved products are still on this browser.';
   retry.hidden=false;
   if(focusIndex!==null)retry.focus();
  }
 }
 retry.addEventListener('click',()=>refresh());
 window.addEventListener('storage',event=>{if(sameStore(event.key))refresh()});
 window.addEventListener('pageshow',event=>{if(event.persisted)refresh()});
 refresh();
}
