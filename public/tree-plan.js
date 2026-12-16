import {spaceBrowsePath} from './catalogue-browse.mjs';
import {MAX_SPOTS,spaces,stages,validIdeaSku,MAX_SPOT_IDEAS,ideasAcrossSpots,plantedTreeSummary,plantedSpotCountText,MAX_TREES_PER_SPOT,growingCheckText,plantingMilestoneText,plantingCheckGroups,checkGroupLabels,plantingCheckDateLabel} from './tree-plan-store.mjs';

const form=document.getElementById('plan-form'),list=document.getElementById('plan-list');
const summary=document.getElementById('plan-summary'),notice=document.getElementById('plan-notice');
const treeSummary=document.getElementById('plan-tree-count'),treeCountField=document.getElementById('planted-count-field');
const plantedDateField=document.getElementById('planted-date-field'),plantedDateInput=form.elements.namedItem('plantedOn');
const stageInput=form.elements.namedItem('stage'),treeCountInput=form.elements.namedItem('plantedCount');
treeCountInput.max=MAX_TREES_PER_SPOT;
function syncPlantedFields(){
 const show=stageInput.value==='planted';
 treeCountField.hidden=!show;treeCountInput.disabled=!show;plantedDateField.hidden=!show;plantedDateInput.disabled=!show;
}
stageInput.addEventListener('change',syncPlantedFields);
const label=form.elements.namedItem('label'),cancel=document.getElementById('cancel-plan-edit'),submit=form.querySelector('button[type="submit"]');
const ideaPanel=document.getElementById('plan-idea'),ideaMessage=document.getElementById('plan-idea-message');
const ideaDone=document.getElementById('plan-idea-done'),printLink=document.getElementById('plan-print');
const overview=document.getElementById('plan-ideas-overview'),overviewTitle=document.getElementById('plan-ideas-title'),overviewList=document.getElementById('plan-ideas-all');
const checkOverview=document.getElementById('plan-checks-overview'),checkTitle=document.getElementById('plan-checks-title'),checkGroups=document.getElementById('plan-checks-groups');
const accessStatus=document.getElementById('plan-access'),signIn=document.getElementById('plan-signin');
const endpoint='/api/account/planting-plan';
let rows=[],csrf=null,asOf=null,changing=false,loading=false;
async function loadPlan(){
 if(loading||changing)return;
 loading=true;
 try{
  const response=await fetch(endpoint,{cache:'no-store',signal:AbortSignal.timeout(8000)});
  if(!response.ok){
   csrf=null;rows=[];reset();render();
   signIn.hidden=response.status!==401;
   accessStatus.textContent=response.status===401?'Sign in to see your saved planting spots.':
    response.status===404?'Customer sign-in is not enabled in this demo.':'Could not open your account plan. Refresh to try again.';
   return;
  }
  const plan=await response.json();
  if(csrf&&csrf!==plan.csrf)reset();
  csrf=plan.csrf;rows=plan.spots;asOf=plan.asOf;signIn.hidden=true;accessStatus.textContent='Signed in as '+plan.profileLabel+'.';
  render();
 }catch{csrf=null;rows=[];reset();render();signIn.hidden=true;accessStatus.textContent='Could not open your account plan. Refresh to try again.';}
 finally{loading=false;}
}
async function updatePlan(input){
 if(!csrf||changing||loading)throw Error('Wait for your planting plan to finish loading.');
 changing=true;
 try{
  const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json','X-Hari-CSRF':csrf},
   body:JSON.stringify(input),signal:AbortSignal.timeout(8000)});
  const result=await response.json();
  if(!response.ok){
   const message=result.error;
   if([401,403,409].includes(response.status)){changing=false;reset();await loadPlan();}
   throw Error(message??'The plan was not updated.');
  }
  rows=result.spots;asOf=result.asOf;
  return result.changedId;
 }finally{changing=false;}
}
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

async function changeIdea(row,sku,save){
 try{
  await updatePlan({action:save?'add-idea':'remove-idea',id:row.id,revision:row.revision,sku});
  const next=rows.find(r=>r.id===row.id);
  if(editing?.id===row.id&&editing.revision===row.revision)editing=next;
  render();
  notice.textContent=save?'Product idea saved to '+next.label+'.':'Product idea removed from '+next.label+'.';
  document.getElementById('spot-'+row.id)?.focus();
 }catch(error){notice.textContent=error.message;render();}
}

function ideaProduct(sku){
 const name=catalogue?.get(sku),item=document.createElement(name?'a':'span');
 if(name)item.href='/products/'+encodeURIComponent(sku);
 item.textContent=name??(catalogue?'No longer listed ('+sku+')':'Saved product ('+sku+')');
 return item;
}
function renderIdeasOverview(){
 overviewList.replaceChildren();
 const ideas=csrf?ideasAcrossSpots(rows):[];
 overview.hidden=!ideas.length;
 if(!ideas.length){
  overview.open=false;overviewTitle.textContent='Product ideas across your plan';return;
 }
 overviewTitle.textContent='Product ideas across your plan ('+ideas.length+')';
 for(const {sku,spots} of ideas){
  const item=document.createElement('li'),where=document.createElement('div');
  where.className='plan-actions';
  for(const spot of spots){
   const label=spot.label;
   where.append(control(label,'Go to planting spot '+label,()=>document.getElementById('spot-'+spot.id)?.focus()));
  }
  item.append(ideaProduct(sku),where);
  overviewList.append(item);
 }
}
function showSavedIdeas(item,row){
 if(!row.productIdeas?.length)return;
 const title=document.createElement('h4');title.textContent='Product ideas';
 const ideas=document.createElement('ul');ideas.className='plan-idea-list';
 for(const id of row.productIdeas){
  const li=document.createElement('li'),name=catalogue?.get(id);
  li.append(ideaProduct(id));
  li.append(control('Remove idea','Remove idea '+(name??id)+' from '+row.label,()=>changeIdea(row,id,false)));
  ideas.append(li);
 }
 item.append(title,ideas);
}

function reset(){
 editing=null;form.reset();syncPlantedFields();submit.textContent='Add planting spot';cancel.hidden=true;
}
function line(el,text){
 const p=document.createElement('p');p.textContent=text;el.append(p);
}
function control(name,aria,action){
 const button=document.createElement('button');button.type='button';button.className='pill outline';
 button.textContent=name;button.setAttribute('aria-label',aria);button.addEventListener('click',action);
 return button;
}
function showGrowingCheck(item,row){
 const recorded=growingCheckText(row);
 if(recorded)line(item,recorded);
 if(row.stage!=='planted'||row.plantedCount===undefined)return;
 const section=document.createElement('details'),heading=document.createElement('summary');
 heading.textContent='Record a follow-up check';
 const checkForm=document.createElement('form');
 const date=document.createElement('input'),survivors=document.createElement('input');
 date.type='date';date.name='date';date.required=true;if(row.growingCheck||row.plantedOn)date.min=row.growingCheck?.date??row.plantedOn;
 survivors.type='number';survivors.inputMode='numeric';survivors.name='stillGrowing';
 survivors.min=0;survivors.max=row.plantedCount;survivors.step=1;survivors.required=true;
 const dateLabel=document.createElement('label'),survivorLabel=document.createElement('label');
 dateLabel.append('Date checked',date);
 survivorLabel.append('Trees still growing',survivors);
 const button=document.createElement('button');button.type='submit';button.className='pill';button.textContent='Save latest check';
 line(checkForm,'Enter what you observed, including zero if none are still growing. This replaces the latest check for this spot.');
 checkForm.append(dateLabel,survivorLabel,button);
 checkForm.addEventListener('submit',async event=>{
  event.preventDefault();
  try{
   await updatePlan({action:'record-check',id:row.id,revision:row.revision,date:date.value,stillGrowing:survivors.value});
   if(editing?.id===row.id&&editing.revision===row.revision)editing=rows.find(r=>r.id===row.id);
   render();notice.textContent='Saved the follow-up check for '+row.label+'.';
   document.getElementById('spot-'+row.id)?.focus();
  }catch(error){notice.textContent=error.message;}
 });
 section.append(heading,checkForm);item.append(section);
}
function renderCheckOverview(){
 checkGroups.replaceChildren();
 const groups=plantingCheckGroups(csrf?rows:[],asOf);
 checkOverview.hidden=!Object.values(groups).some(group=>group.length);
 if(checkOverview.hidden){
  checkOverview.open=false;checkTitle.textContent='One-year follow-ups';return;
 }
 checkTitle.textContent=`One-year follow-ups (${groups.due.length} due now)`;
 for(const [name,spots] of Object.entries(groups)){
  if(!spots.length)continue;
  const title=document.createElement('h3'),list=document.createElement('ul');
  title.textContent=checkGroupLabels[name]+' ('+spots.length+')';
  for(const spot of spots){
   const item=document.createElement('li');
   item.append(control(spot.label,'Go to planting spot '+spot.label,()=>document.getElementById('spot-'+spot.id)?.focus()));
   if(spot.due)line(item,'One-year date: '+plantingCheckDateLabel(spot.due)+(name==='completed'?' · Checked '+plantingCheckDateLabel(spot.checkedOn):''));
   else line(item,'Add a planting date to see the one-year milestone.');
   list.append(item);
  }
  checkGroups.append(title,list);
 }
}
function render(){
 form.hidden=!csrf;printLink.hidden=!csrf;
 renderIdeasOverview();
 renderCheckOverview();
 if(!csrf){list.replaceChildren();summary.textContent='';treeSummary.textContent='';notice.textContent='';ideaPanel.hidden=true;return;}
 const idea=requestedIdea(),product=idea?catalogue?.get(idea):null;
 ideaPanel.hidden=!idea;
 if(idea)ideaMessage.textContent=product?
  product+': choose a spot below, or add one first. Saving an idea does not add it to your cart or check whether it will suit the site.':
  catalogueFailed?'Could not load the catalogue. Refresh this page to try again.':
  catalogue?'This item is no longer listed. You can still use your planting plan.':'Loading this product idea…';
 if(idea||rows.some(row=>row.productIdeas?.length))loadCatalogue();
 treeSummary.textContent=plantedTreeSummary(rows);
 summary.textContent=rows.length?rows.length+' of '+MAX_SPOTS+' spots planned.':'No planting spots added yet.';
 list.replaceChildren();
 for(const row of rows){
  const item=document.createElement('li'),h=document.createElement('h3'),controls=document.createElement('div');
  h.id='spot-'+row.id;h.tabIndex=-1;h.textContent=row.label;item.append(h);
  line(item,spaces[row.space]+' · '+stages[row.stage]);
  const count=plantedSpotCountText(row);
  if(count)line(item,count);
  const milestone=plantingMilestoneText(row);
  if(milestone)line(item,milestone);
  if(row.note)line(item,row.note);
  controls.className='plan-actions';
  controls.append(control('Edit','Edit '+row.label,()=>{
   editing=row;
   label.value=row.label;
   form.elements.namedItem('space').value=row.space;
   stageInput.value=row.stage;treeCountInput.value=row.plantedCount??'';plantedDateInput.value=row.plantedOn??'';syncPlantedFields();
   form.elements.namedItem('note').value=row.note;
   submit.textContent='Save changes';cancel.hidden=false;notice.textContent='Editing '+row.label+'.';label.focus();
  }),control('Remove','Remove '+row.label,async()=>{
   try{
    await updatePlan({action:'remove',id:row.id,revision:row.revision});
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
  showGrowingCheck(item,row);
  list.append(item);
 }
}
form.addEventListener('submit',async event=>{
 event.preventDefault();
 try{
  const fields=Object.fromEntries(new FormData(form));
  const id=await updatePlan({...fields,action:editing?'edit':'create',id:editing?.id,revision:editing?.revision});
  const spot=rows.find(row=>row.id===id);
  reset();render();
  notice.textContent='Saved '+spot.label+'.';
  label.focus();
 }catch(error){notice.textContent=error.message;}
});
cancel.addEventListener('click',()=>{reset();notice.textContent='Edit cancelled.';label.focus()});

ideaDone.addEventListener('click',()=>{
 history.replaceState(history.state,'',location.pathname+location.search);
 render();document.getElementById('planting-plan').querySelector('h1').focus();
});
window.addEventListener('hashchange',render);
window.addEventListener('pagehide',e=>{if(e.persisted){csrf=null;rows=[];reset();render();accessStatus.textContent='Checking sign-in…';}});
window.addEventListener('pageshow',e=>{if(e.persisted){catalogue=null;catalogueFailed=false;void loadPlan();}});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')void loadPlan();});
void loadPlan();
