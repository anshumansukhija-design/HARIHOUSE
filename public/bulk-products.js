const fileInput=document.getElementById('draft-csv-file');
const area=document.getElementById('draft-csv-text');
const status=document.getElementById('draft-csv-status');
document.getElementById('draft-csv-file-label').hidden=false;
fileInput.addEventListener('change',async()=>{
 const file=fileInput.files[0];
 if(!file)return;
 area.value='';
 if(file.size>Number(fileInput.dataset.maxBytes)){status.textContent='Choose a CSV file no larger than 256 KiB.';return;}
 try{
  const value=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
  if(fileInput.files[0]!==file)return;
  area.value=value;
  status.textContent='CSV loaded below. Review it, then select Preview draft products.';
 }catch{
  status.textContent='Could not read that CSV. Save it as UTF-8 or paste its contents.';
 }
});
