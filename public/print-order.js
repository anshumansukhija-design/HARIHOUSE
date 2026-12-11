import {summaryMarkup} from './order-summary.mjs';

const print=document.getElementById('summary-print');
print.addEventListener('click',()=>window.print());
const content=document.getElementById('guest-summary');
if(!content)print.hidden=false;
else load();

async function load(){
 const token=location.hash.slice(1);
 const status=document.getElementById('summary-status');
 if(!/^[a-f0-9]{64}$/.test(token)){
  status.textContent='Open the order summary from your private tracking link.';
  return;
 }
 // Keep the private token out of any URL printed in the browser's page headers.
 history.replaceState(null,'','/order-summary');
 document.getElementById('summary-back').href='/track#'+token;
 try{
  const response=await fetch('/api/demo-order-summary',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({token})});
  if(response.status===404){
   status.textContent='This link is invalid or expired.';
   return;
  }
  if(!response.ok)throw Error('Order summary request failed');
  content.innerHTML=summaryMarkup(await response.json());
  document.getElementById('summary-loading').hidden=true;
  content.hidden=false;
  print.hidden=false;
 }catch{
  status.textContent='Could not load the order summary. Go back to tracking and open the summary again.';
 }
}
