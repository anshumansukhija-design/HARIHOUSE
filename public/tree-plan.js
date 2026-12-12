import {spaceBrowsePath} from './catalogue-browse.mjs';
import {PLAN_KEY,MAX_SPOTS,spaces,stages,readSpots,saveSpot,removeSpot} from './tree-plan-store.mjs';

const form=document.getElementById('plan-form'),list=document.getElementById('plan-list');
const summary=document.getElementById('plan-summary'),notice=document.getElementById('plan-notice');
const label=form.elements.namedItem('label'),cancel=document.getElementById('cancel-plan-edit'),submit=form.querySelector('button[type="submit"]');
let editing=null;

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
 summary.textContent=rows.length?rows.length+' of '+MAX_SPOTS+' spots planned.':'No planting spots added yet.';
 list.replaceChildren();
 for(const row of rows){
  const item=document.createElement('li'),h=document.createElement('h3'),controls=document.createElement('div');
  h.textContent=row.label;item.append(h);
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
  item.append(controls);list.append(item);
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
window.addEventListener('pageshow',e=>{if(e.persisted)render()});
render();
