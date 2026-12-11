const by=id=>document.getElementById(id);
const form=by('support-form');
const msg=by('support-status');
const sku=by('support-sku');
const reason=by('support-reason');
const qty=by('support-qty');
let items=[];
let request=null;
let submitting=false;
let loader=0;
function el(tag,value){
 const node=document.createElement(tag);
 node.textContent=value;
 return node;
}
function choices(select,rows,key,label){
 const prior=select.value;
 select.replaceChildren(...rows.map(r=>new Option(label(r),key(r))));
 if(rows.some(r=>key(r)===prior))select.value=prior;
}
function setMax(){
 const max=items.find(i=>i.sku===sku.value)?.quantity??1;
 qty.max=String(max);
 if(+qty.value>max)qty.value=String(max);
}
sku.addEventListener('change',setMax);
async function api(path,body){
 const reply=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const result=await reply.json();
 if(!reply.ok){const error=Error(result.error||'Order support is unavailable.');error.status=reply.status;throw error;}
 return result;
}
export async function loadSupport(token){
 const seq=++loader;
 try{
  const data=await api('/api/demo-support',{token});
  if(seq!==loader)return;
  items=data.items;
  choices(sku,items,i=>i.sku,i=>i.name+' ('+i.quantity+' ordered)');
  choices(reason,data.reasons,r=>r.key,r=>r.label);
  setMax();
  const caseList=by('support-cases');
  if(!data.cases.length)caseList.replaceChildren(el('p','No issues reported.'));
  else caseList.replaceChildren(...data.cases.map(c=>{
   const box=document.createElement('article');
   const name=items.find(i=>i.sku===c.sku)?.name??'Order item';
   box.className='support-case';
   box.append(el('h3',name+' · '+c.reason),el('p',c.status+' · Quantity '+c.quantity),el('p',c.message));
   if(c.returnReview){
    const review=c.returnReview;
    box.append(el('p',review.status+'. No refund has been issued.'));
    if(review.previewMinor!==null){
     const amount=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(review.previewMinor/100);
     box.append(el('p','Demo refund preview: '+amount+' for '+review.quantity+' item unit(s). Delivery is excluded.'));
    }
    if(review.decision)box.append(el('p','Return decision: '+review.decision));
   }
   for(const reply of c.replies)box.append(el('p','Staff reply: '+reply.reply));
   return box;
  }));
  form.hidden=!items.length;
 }catch(e){
  if(seq!==loader)return;
  form.hidden=true;
  by('support-cases').replaceChildren();
  msg.textContent=e.status===404?'This private link is invalid or expired.':(e.status?e.message:'Could not load support cases. Refresh order status to try again.');
 }
}

export function connectSupport(token){
 form.addEventListener('submit',async event=>{
  event.preventDefault();
  if(submitting)return;
  const data={sku:sku.value,reason:reason.value,quantity:Number(qty.value),message:by('support-message').value.trim()};
  const snapshot=JSON.stringify(data);
  if(request?.snapshot!==snapshot)request={snapshot,key:crypto.randomUUID()};
  submitting=true;
  by('support-submit').disabled=true;
  try{
   await api('/api/demo-support/create',{...data,token,requestKey:request.key});
   request=null;
   by('support-message').value='';
   msg.textContent='Demo support case recorded.';
   await loadSupport(token);
  }catch(e){
   msg.textContent=e.status?e.message:'Could not confirm that the case was saved. Try again using the same details.';
   if(e.status===404){form.hidden=true;by('support-cases').replaceChildren();}
  }finally{submitting=false;by('support-submit').disabled=false}
 });
}
