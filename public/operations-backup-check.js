import {checkOperationsBackup,maxOperationsBytes} from './operations-backup-format.mjs';

const panel=document.getElementById('operations-file-check');
const picker=panel.querySelector('input'),button=panel.querySelector('button');
const status=panel.querySelector('[role="status"]'),summary=panel.querySelector('dl');
const rehearse=panel.querySelector('[data-rehearse]');
const rehearsalStatus=panel.querySelector('#operations-rehearsal-status');
let attempt=0,checkedFile=null,busy=false;
function clearRehearsal(){
 checkedFile=null;
 rehearsalStatus.textContent='';
 if(rehearse)rehearse.disabled=true;
}
panel.hidden=false;

picker.addEventListener('change',()=>{
 attempt++;
 clearRehearsal();
 button.disabled=!picker.files.length;
 status.textContent='';
 summary.replaceChildren();
});

button.addEventListener('click',async()=>{
 const file=picker.files[0];
 if(!file)return;
 const mine=++attempt;
 clearRehearsal();
 summary.replaceChildren();
 button.disabled=true;
 status.textContent='Checking this file in your browser…';
 try{
  if(file.size>maxOperationsBytes)throw Error('Choose an operations backup no larger than 8 MiB.');
  let raw;
  try{raw=await file.text()}catch{throw Error('Could not read the file. Choose it again and retry.')}
  if(mine!==attempt)return;
  const result=checkOperationsBackup(raw);
  for(const [label,key] of [['Backup time (UTC)','generatedAt'],['Catalogue listings','listings'],['Product variants','variants'],
   ['Orders','orders'],['Order items','orderItems'],['Stock movements','stockMovements'],['Support cases','supportCases'],['Return reviews','returns']]){
   const term=document.createElement('dt'),value=document.createElement('dd');
   term.textContent=label;value.textContent=String(result[key]);summary.append(term,value);
  }
  checkedFile=file;
  if(rehearse)rehearse.disabled=false;
  status.textContent='File structure and record links passed. Nothing was uploaded or restored.';
 }catch(error){
  if(mine===attempt)status.textContent=error.message;
 }finally{
  if(mine===attempt)button.disabled=false;
 }
});

rehearse?.addEventListener('click',async()=>{
 const file=checkedFile;
 if(busy||!file||picker.files[0]!==file)return;
 busy=true;
 picker.disabled=button.disabled=rehearse.disabled=true;
 rehearsalStatus.textContent='Rebuilding the saved records in temporary memory…';
 try{
  const response=await fetch('/admin/operations-backup/rehearse',{
   method:'POST',headers:{'Content-Type':'application/json','X-Hari-CSRF':panel.dataset.rehearsalCsrf},
   body:file,signal:AbortSignal.timeout(15000)
  });
  if(!(response.headers.get('content-type')??'').startsWith('application/json')){
   if(response.status===401||response.status===403)throw Error('Sign in again as owner, then check the file again.');
   throw Error('The rehearsal did not complete. Try again.');
  }
  const data=await response.json();
  if(!response.ok)throw Error(data.error??'The rehearsal did not complete.');
  const report=data.report;
  if(report?.storeChanged!==false||report.recoveryScope!=='in-memory demo operations')throw Error('Could not verify the rehearsal result.');
  rehearsalStatus.textContent='Rehearsal passed: '+report.orders+' orders, '+report.stockMovements+
    ' stock movements and '+report.supportCases+' support cases matched. The store was not changed.';
 }catch(error){
  rehearsalStatus.textContent=error.name==='TimeoutError'?'The rehearsal timed out. Nothing was restored.':error.message;
 }finally{
  busy=false;
  picker.disabled=button.disabled=rehearse.disabled=false;
 }
});
