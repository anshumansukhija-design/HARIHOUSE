import {MAX_BACKUP_BYTES,checkCatalogueBackup,compareBackupSkus} from './catalogue-backup-format.mjs';

const box=document.getElementById('backup-check');
const picker=box.querySelector('input'),button=box.querySelector('button'),status=box.querySelector('[role="status"]');
const output=box.querySelector('dl');
let attempt=0;
box.hidden=false;

picker.addEventListener('change',()=>{
 attempt++;
 button.disabled=!picker.files.length;
 status.textContent='';
 output.replaceChildren();
});
function entry(label,value){
 const title=document.createElement('dt'),text=document.createElement('dd');
 title.textContent=label;
 text.textContent=String(value);
 output.append(title,text);
}

button.addEventListener('click',async()=>{
 const file=picker.files[0];
 if(!file)return;
 const mine=++attempt;
 button.disabled=true;
 output.replaceChildren();
 status.textContent='Checking this file in your browser…';
 try{
  if(file.size>MAX_BACKUP_BYTES)throw Error('Choose a catalogue JSON backup no larger than 4 MB.');
  let raw;
  try{raw=await file.text()}catch{throw Error('Could not read the file. Choose it again and retry.')}
  if(mine!==attempt)return;
  const summary=checkCatalogueBackup(raw);
  status.textContent='Backup structure passed. Nothing has been restored.';
  for(const [label,value] of [
   ['Backup time (UTC)',summary.generatedAt],['Listings',summary.listingCount],['Working variants',summary.variantCount],
   ['Published variants',summary.publishedCount],['Retired listings',summary.retiredCount],['Variants with recorded stock',summary.trackedCount],
   ['Growing requirements records',summary.careCount],['Search settings records',summary.searchCount]
  ])entry(label,value);
  try{
   const r=await fetch('/admin/catalogue-backup/current-skus',{signal:AbortSignal.timeout(5000)});
   if(!r.ok)throw Error();
   const current=await r.json();
   if(!Array.isArray(current.skus))throw Error();
   if(mine!==attempt)return;
   const diff=compareBackupSkus(summary.skus,current.skus);
   const format=ids=>ids.length+(ids.length?': '+ids.slice(0,10).join(', ')+(ids.length>10?' …':''):'');
   entry('Variants only in backup',format(diff.onlyInBackup));
   entry('Variants only in current catalogue',format(diff.onlyInCurrent));
  }catch{
   if(mine===attempt)entry('Current catalogue comparison','Unavailable. The file checks passed.');
  }
 }catch(error){
  if(mine===attempt)status.textContent=error.message;
 }finally{
  if(mine===attempt)button.disabled=false;
 }
});
