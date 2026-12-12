import {parseOperationsBackup,maxOperationsBytes,maxRecoveredCopyBytes} from './operations-backup-format.mjs';
import {connectRecoveredRecords,recoveredRecords} from './recovered-records.mjs';

const panel=document.getElementById('operations-file-check');
const picker=panel.querySelector('input'),button=panel.querySelector('button');
const status=panel.querySelector('[role="status"]'),summary=panel.querySelector('dl');
const rehearse=panel.querySelector('[data-rehearse]');
const rehearsalStatus=panel.querySelector('#operations-rehearsal-status');
const download=panel.querySelector('[data-recovered-copy]');
const copyStatus=panel.querySelector('#operations-copy-status');
const recordsPanel=panel.querySelector('#recovered-records-panel');
const recordsView=recordsPanel?connectRecoveredRecords(recordsPanel):null;
let attempt=0,checkedFile=null,rehearsedFile=null,busy=false,checkedRecords=null;
const postFile=(path,file)=>fetch(path,{method:'POST',headers:{'Content-Type':'application/json','X-Hari-CSRF':panel.dataset.rehearsalCsrf},
 body:file,signal:AbortSignal.timeout(15000)});
function setLocked(locked){
 busy=locked;
 picker.disabled=button.disabled=locked;
 if(rehearse)rehearse.disabled=locked||!checkedFile;
 if(download)download.disabled=locked||!rehearsedFile;
}
function clearCopy(){
 rehearsedFile=null;
 recordsView?.clear();
 if(download)download.disabled=true;
 if(copyStatus)copyStatus.textContent='';
}
function clearRehearsal(){
 checkedFile=null;
 checkedRecords=null;
 clearCopy();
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
  const {doc,summary:result}=parseOperationsBackup(raw);
  for(const [label,key] of [['Backup time (UTC)','generatedAt'],['Catalogue listings','listings'],['Product variants','variants'],
   ['Orders','orders'],['Order items','orderItems'],['Stock movements','stockMovements'],['Support cases','supportCases'],['Return reviews','returns']]){
   const term=document.createElement('dt'),value=document.createElement('dd');
   term.textContent=label;value.textContent=String(result[key]);summary.append(term,value);
  }
  checkedFile=file;
  checkedRecords=recordsView?recoveredRecords(doc):null;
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
 clearCopy();
 setLocked(true);
 rehearsalStatus.textContent='Rebuilding the saved records in temporary memory…';
 try{
  const response=await postFile('/admin/operations-backup/rehearse',file);
  if(!(response.headers.get('content-type')??'').startsWith('application/json')){
   if(response.status===401||response.status===403)throw Error('Sign in again as owner, then check the file again.');
   throw Error('The rehearsal did not complete. Try again.');
  }
  const data=await response.json();
  if(!response.ok)throw Error(data.error??'The rehearsal did not complete.');
  const report=data.report;
  if(report?.storeChanged!==false||report.recoveryScope!=='in-memory demo operations')throw Error('Could not verify the rehearsal result.');
  if(recordsView)recordsView.show(checkedRecords);
  rehearsedFile=file;
  rehearsalStatus.textContent='Rehearsal passed. Matching records: orders ('+report.orders+'), stock movements ('+
    report.stockMovements+') and support cases ('+report.supportCases+'). The store was not changed.';
 }catch(error){
  rehearsalStatus.textContent=error.name==='TimeoutError'?'The rehearsal timed out. Nothing was restored.':error.message;
 }finally{
  setLocked(false);
 }
});


download?.addEventListener('click',async()=>{
 const file=rehearsedFile;
 if(busy||!file||picker.files[0]!==file)return;
 setLocked(true);
 copyStatus.textContent='Building a separate recovered copy…';
 try{
  const response=await postFile('/admin/operations-backup/recovered-copy',file);
  if(!response.ok){
   if((response.headers.get('content-type')??'').startsWith('application/json')){
    const data=await response.json();
    throw Error(data.error??'The recovered copy was not downloaded.');
   }
   if(response.status===401||response.status===403)throw Error('Sign in again as owner, then check and rehearse the file again.');
   throw Error('The recovered copy was not downloaded.');
  }
  const length=Number(response.headers.get('content-length'));
  const filename=/^attachment; filename="(hari-house-recovered-demo-\d{4}-\d{2}-\d{2}\.sqlite)"$/
    .exec(response.headers.get('content-disposition')??'')?.[1];
  if(!filename||response.headers.get('content-type')!=='application/vnd.sqlite3'||!Number.isInteger(length)||length<100||length>maxRecoveredCopyBytes)
   throw Error('The response was not a verified recovered copy.');
  const blob=await response.blob();
  if(blob.size!==length)throw Error('The recovered copy was incomplete.');
  const objectUrl=URL.createObjectURL(blob),link=document.createElement('a');
  try{
   link.href=objectUrl;
   link.download=filename;
   document.body.append(link);
   link.click();
   copyStatus.textContent='Download requested: '+filename+'. The current store was not changed.';
  }finally{
   link.remove();
   setTimeout(()=>URL.revokeObjectURL(objectUrl),30000);
  }
 }catch(error){
  copyStatus.textContent=error.name==='TimeoutError'?'The download timed out. Try again.':error.message;
 }finally{setLocked(false);}
});
