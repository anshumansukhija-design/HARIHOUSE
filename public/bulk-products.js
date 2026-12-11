const fileInput=document.getElementById('draft-csv-file');
const area=document.getElementById('draft-csv-text');
const status=document.getElementById('draft-csv-status');
document.getElementById('draft-csv-file-label').hidden=false;
fileInput.addEventListener('change',async()=>{
 const file=fileInput.files[0];
 if(!file)return;
 if(file.size>4096){status.textContent='Choose a CSV file no larger than 4 KB.';return;}
 try{
  const value=await file.text();
  if(fileInput.files[0]!==file)return;
  area.value=value;
  status.textContent='CSV loaded below. Review it, then select Preview draft products.';
 }catch{
  status.textContent='Could not read that CSV. Paste its contents instead.';
 }
});
