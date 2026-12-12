import {connectSupport,loadSupport} from './support.js';
const token=location.hash.slice(1);
const by=id=>document.getElementById(id);
const status=by('track-status');
const details=by('track-details');
const refresh=by('track-refresh');

async function check(){
 if(!/^[a-f0-9]{64}$/.test(token)){
  status.textContent='Open the private link from your demo order confirmation.';
  return;
 }
 refresh.disabled=true;
 status.textContent='Checking demo order status…';
 try{
  const r=await fetch('/api/demo-tracking',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({token})});
  if(r.status===404){
   details.hidden=true;
   status.textContent='This tracking link is invalid or expired.';
   return;
  }
  if(!r.ok)throw Error('Tracking request failed');
  const data=await r.json();
  by('track-ref').textContent='Demo '+data.reference;
  by('track-dispatch').textContent=data.dispatchReference?'Test dispatch reference: '+data.dispatchReference:'';
  by('track-events').replaceChildren(...data.events.map(e=>{
   const li=document.createElement('li');
   li.textContent=e.label+' · '+e.at+' UTC';
   return li;
  }));
  by('track-summary').href='/order-summary#'+token;
  const messages={pending:'Pending owner review. Packing can still begin.',approved:'Approved. Your demo order was cancelled.',declined:'The owner declined your request.',packing:'Request closed because packing started.'};
  by('cancel-panel').hidden=!data.cancellationRequest&&data.state!=='placed';
  by('cancel-status').textContent=messages[data.cancellationRequest]??'You can ask the owner to cancel this demo order before packing starts.';
  by('cancel-request').hidden=!!data.cancellationRequest||data.state!=='placed';
  details.hidden=false;
  status.textContent='Current status: '+data.status;
  void loadSupport(token);
 }catch{
  status.textContent='Could not refresh tracking. Reload this page or try again.';
 }finally{refresh.disabled=false}
}
by('cancel-request').addEventListener('click',async()=>{
 const button=by('cancel-request');
 button.disabled=true;
 try{
  const r=await fetch('/api/demo-cancellation-request',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token})});
  if(!r.ok&&![404,409].includes(r.status))throw Error();
  await check();
 }catch{by('cancel-status').textContent='Could not confirm your request. Refresh status or try again.';}
 finally{button.disabled=false;}
});
connectSupport(token);
refresh.addEventListener('click',check);
check();
