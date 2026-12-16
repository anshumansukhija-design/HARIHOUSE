for(const form of document.querySelectorAll('[data-photo-editor]')){
 form.hidden=false;
 form.addEventListener('submit',async event=>{
  event.preventDefault();
  const file=form.elements.image.files[0],status=form.querySelector('[role="status"]'),button=form.querySelector('button');
  if(!file||file.size>8*1024*1024||!['image/jpeg','image/png','image/webp'].includes(file.type)){
   status.textContent='Choose a JPEG, PNG or WebP image up to 8 MB.';return;
  }
  button.disabled=true;
  status.textContent='Preparing the photo…';
  try{
   const image=await createImageBitmap(file);
   const scale=Math.min(1,1200/Math.max(image.width,image.height));
   const canvas=document.createElement('canvas');
   canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));
   const ctx=canvas.getContext('2d',{alpha:false});
   ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
   image.close();
   let blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.78));
   if(blob?.size>300*1024)blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.58));
   if(!blob||blob.type!=='image/jpeg'||blob.size>300*1024)throw Error('Try a smaller photo.');
   const response=await fetch(form.dataset.photoEditor,{method:'POST',headers:{
    'Content-Type':'image/jpeg','X-Hari-CSRF':form.dataset.csrf,'X-Hari-Photo-Version':form.dataset.version,
    'X-Hari-Photo-Alt':encodeURIComponent(form.elements.alt.value)
   },body:blob});
   if(!response.ok)throw Error(response.status===409?'The listing changed. Reopen it before saving the photo.':'Could not save the draft photo. Check the description and image and try again.');
   const result=await response.json();
   if(!/^\/admin\/listing\/[a-z][a-z0-9-]{0,39}$/.test(result.location))throw Error('Reopen the listing to check your photo.');
   if(location.pathname===result.location)location.reload();
   else location.assign(result.location);
  }catch(error){status.textContent=error.message;}
  finally{button.disabled=false}
 });
}
