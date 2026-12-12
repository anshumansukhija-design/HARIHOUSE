import {spaceBrowsePath} from './catalogue-browse.mjs';
import {PLAN_KEY,MAX_SPOTS,spaces,stages,readSpots,saveSpot,removeSpot,validIdeaSku,changeSpotIdea,MAX_SPOT_IDEAS} from './tree-plan-store.mjs';

const form=document.getElementById('plan-form'),list=document.getElementById('plan-list');
const summary=document.getElementById('plan-summary'),notice=document.getElementById('plan-notice');
const label=form.elements.namedItem('label'),cancel=document.getElementById('cancel-plan-edit'),submit=form.querySelector('button[type="submit"]');
const ideaPanel=document.getElementById('plan-idea'),ideaMessage=document.getElementById('plan-idea-message');
const ideaDone=document.getElementById('plan-idea-done');
let editing=null,catalogue=null,cataloguePending=false,catalogueFailed=false;
const requestedIdea=()=>{
 const value=new URLSearchParams(location.hash.slice(1)).get('idea');
 return validIdeaSku(value)?value:null;
};

function loadCatalogue(){
 if(cataloguePending||catalogue||catalogueFailed)return;
 cataloguePending=true;
 fetch('/api/products',{credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(5000)})
  .then(response=>{if(!response.ok)throw Error();return response.json();})
  .then(data=>{catalogue=new Map(data.filter(p=>validIdeaSku(p?.id)&&typeof p.name==='string').map(p=>[p.id,p.name]));})
  .catch(()=>{catalogueFailed=true;})
  .finally(()=>{cataloguePending=false;render();});
}

function changeIdea(row,sku,save){
 try{
  const next=changeSpotIdea(localStorage,row.id,row.revision,sku,save);
  if(editing?.id===row.id&&editing.revision===row.revision)editing=next;
  render();
  notice.textContent=save?'Product idea saved to '+next.label+'.':'Product idea removed from '+next.label+'.';
  document.getElementById('spot-'+row.id)?.focus();
 }catch(error){notice.textContent=error.message;render();}
}

function showSavedIdeas(item,row){
 if(!row.productIdeas?.length)return;
 const title=document.createElement('h4');title.textContent='Product ideas';
 const ideas=document.createElement('ul');ideas.className='plan-idea-list';
 for(const id of row.productIdeas){
  const li=document.createElement('li'),name=catalogue?.get(id);
  if(name){
   const link=document.createElement('a');link.href='/products/'+encodeURIComponent(id);link.textContent=name;li.append(link);
  }else{
   const text=document.createElement('span');
   text.textContent=catalogue?'No longer listed ('+id+')':'Saved product ('+id+')';
   li.append(text);
  }
  li.append(control('Remove idea','Remove idea '+(name??id)+' from '+row.label,()=>changeIdea(row,id,false)));
  ideas.append(li);
 }
 item.append(title,ideas);
}

function reset(){
 editing=null;form.reset();submit.textContent='Add planting spot';cancel.hidden=true;
}
function line(el,text){
 const p=document.createElement('p');p.textContent=text;el.append(p);
}
function control(name,aria,action){
 const button=document.createElement('button');button.type='button';button.className='pill outline';
 button.textContent=name;button.setAttribute('aria-label',aria);button.addEventListener('click',action);
 return button;
}
function render(){
 let rows;
 try{rows=readSpots(localStorage)}
 catch{notice.textContent='This browser doesn’t allow saving planting spots.';form.hidden=true;return;}
 form.hidden=false;
 const idea=requestedIdea(),product=idea?catalogue?.get(idea):null;
 ideaPanel.hidden=!idea;
 if(idea)ideaMessage.textContent=product?
  product+': choose a spot below, or add one first. Saving an idea does not add it to your cart or check whether it will suit the site.':
  catalogueFailed?'Could not load the catalogue. Refresh this page to try again.':
  catalogue?'This item is no longer listed. You can still use your planting plan.':'Loading this product idea…';
 if(idea||rows.some(row=>row.productIdeas?.length))loadCatalogue();
 summary.textContent=rows.length?rows.length+' of '+MAX_SPOTS+' spots planned.':'No planting spots added yet.';
 list.replaceChildren();
 for(const row of rows){
  const item=document.createElement('li'),h=document.createElement('h3'),controls=document.createElement('div');
  h.id='spot-'+row.id;h.tabIndex=-1;h.textContent=row.label;item.append(h);
  line(item,spaces[row.space]+' · '+stages[row.stage]);
  if(row.note)line(item,row.note);
  controls.className='plan-actions';
  controls.append(control('Edit','Edit '+row.label,()=>{
   editing=row;
   label.value=row.label;
   form.elements.namedItem('space').value=row.space;
   form.elements.namedItem('stage').value=row.stage;
   form.elements.namedItem('note').value=row.note;
   submit.textContent='Save changes';cancel.hidden=false;notice.textContent='Editing '+row.label+'.';label.focus();
  }),control('Remove','Remove '+row.label,()=>{
   try{
    removeSpot(localStorage,row.id,row.revision);
    if(editing?.id===row.id)reset();
    render();notice.textContent='Removed '+row.label+'.';
    label.focus();
   }catch(error){notice.textContent=error.message;render();}
  }));
  const browse=document.createElement('a');
  browse.href=spaceBrowsePath(row.space);
  browse.textContent='Browse products for this space';
  browse.className='pill outline';
  controls.append(browse);
  if(product){
   if(row.productIdeas?.includes(idea))line(item,'This idea is already saved here.');
   else if((row.productIdeas?.length??0)>=MAX_SPOT_IDEAS)line(item,'This spot already has four ideas. Remove one to save another.');
   else controls.append(control('Save idea here','Save '+product+' to '+row.label,()=>changeIdea(row,idea,true)));
  }
  item.append(controls);
  showSavedIdeas(item,row);
  list.append(item);
 }
}
form.addEventListener('submit',event=>{
 event.preventDefault();
 try{
  const fields=Object.fromEntries(new FormData(form));
  const spot=saveSpot(localStorage,editing?.id??crypto.randomUUID(),editing?.revision??0,fields);
  reset();render();
  notice.textContent='Saved '+spot.label+'.';
  label.focus();
 }catch(error){notice.textContent=error.message;}
});
cancel.addEventListener('click',()=>{reset();notice.textContent='Edit cancelled.';label.focus()});
window.addEventListener('storage',e=>{if(e.key===PLAN_KEY||e.key===null)render()});
ideaDone.addEventListener('click',()=>{
 history.replaceState(history.state,'',location.pathname+location.search);
 render();document.getElementById('planting-plan').querySelector('h1').focus();
});
window.addEventListener('hashchange',render);
window.addEventListener('pageshow',e=>{if(e.persisted){catalogue=null;catalogueFailed=false;render();}});
render();
