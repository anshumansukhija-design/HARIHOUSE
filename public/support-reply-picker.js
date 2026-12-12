const picker=document.querySelector('[data-saved-reply]');
if(picker){
 const select=picker.querySelector('select'),status=picker.querySelector('[data-reply-status]');
 const reply=picker.closest('form')?.querySelector('textarea[name="reply"]');
 if(reply){
  picker.hidden=false;
  picker.querySelector('[data-copy-reply]').addEventListener('click',()=>{
   const text=select.selectedOptions[0]?.dataset.reply;
   if(!text){status.textContent='Choose a saved reply first.';select.focus();return;}
   if(reply.value.trim()){status.textContent='Your existing draft was kept. Clear it before copying a saved reply.';reply.focus();return;}
   reply.value=text;
   status.textContent='Copied to your draft. Review and personalize it before posting.';
   reply.focus();
  });
 }
}

