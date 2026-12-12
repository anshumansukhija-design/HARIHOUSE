import {checkOperationsBackup,maxOperationsBytes} from './operations-backup-format.mjs';

const panel=document.getElementById('operations-file-check');
const picker=panel.querySelector('input'),button=panel.querySelector('button');
const status=panel.querySelector('[role="status"]'),summary=panel.querySelector('dl');
let attempt=0;
panel.hidden=false;

picker.addEventListener('change',()=>{
 attempt++;
 button.disabled=!picker.files.length;
 status.textContent='';
 summary.replaceChildren();
});

button.addEventListener('click',async()=>{
 const file=picker.files[0];
 if(!file)return;
 const mine=++attempt;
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
  status.textContent='File structure and record links passed. Nothing was uploaded or restored.';
 }catch(error){
  if(mine===attempt)status.textContent=error.message;
 }finally{
  if(mine===attempt)button.disabled=false;
 }
});
