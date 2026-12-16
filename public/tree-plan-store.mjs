export const PLAN_KEY='hari-house-tree-plan-v1',MAX_SPOTS=12,MAX_SPOT_IDEAS=4,MAX_TREES_PER_SPOT=9999;
import {plantingSpaces as spaces} from './catalogue-browse.mjs';
export {spaces};
export const stages=Object.freeze({check:'Still checking',reviewed:'Site reviewed by me',planted:'Planted'});
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export const validIdeaSku=value=>typeof value==='string'&&/^[a-z][a-z0-9-]{0,39}$/.test(value)&&!Object.hasOwn(Object.prototype,value);
function ideasOf(value){
 if(!Array.isArray(value))return {};
 const productIdeas=[...new Set(value.filter(validIdeaSku))].slice(0,MAX_SPOT_IDEAS);
 return productIdeas.length?{productIdeas}:{};
}
function clean(value,max,label,optional=false){
 const result=typeof value==='string'?value.trim():'';
 if((!optional&&!result)||result.length>max||/[\x00-\x1f\x7f]/.test(result))throw Error('Check '+label+'.');
 return result;
}
function fields(values){
 const label=clean(values.label,60,'the spot name');
 const note=clean(values.note,180,'your note',true);
 if(!Object.hasOwn(spaces,values.space)||!Object.hasOwn(stages,values.stage))throw Error('Choose a space and a planning status.');
 return {label,note,space:values.space,stage:values.stage};
}

const validTreeCount=n=>Number.isInteger(n)&&n>0&&n<=MAX_TREES_PER_SPOT;
function plantedFields(values,current){
 const raw=values.plantedCount;
 if(raw===undefined)return values.stage==='planted'&&validTreeCount(current?.plantedCount)?{plantedCount:current.plantedCount}:{};
 if(raw===null||raw==='')return {};
 if(values.stage!=='planted')throw Error('Choose Planted before recording a tree count.');
 const n=typeof raw==='string'&&/^[1-9][0-9]{0,3}$/.test(raw)?Number(raw):raw;
 if(!validTreeCount(n))throw Error('Enter a whole tree count from 1 to '+MAX_TREES_PER_SPOT+', or leave it blank.');
 return {plantedCount:n};
}
export function plantedTreeCounts(spots){
 return spots.reduce((summary,spot)=>{
  if(spot.stage==='planted'){
   if(validTreeCount(spot.plantedCount)){summary.recordedTrees+=spot.plantedCount;summary.countedSpots++;}
   else summary.uncountedSpots++;
  }
  return summary;
 },{recordedTrees:0,countedSpots:0,uncountedSpots:0});
}
export function plantedTreeSummary(spots){
 const {recordedTrees,countedSpots,uncountedSpots}=plantedTreeCounts(spots);
 const count=countedSpots?`${recordedTrees} tree${recordedTrees===1?'':'s'} recorded as planted across ${countedSpots} spot${countedSpots===1?'':'s'}.`:'No planted tree counts recorded yet.';
 return uncountedSpots?count+` ${uncountedSpots} planted spot${uncountedSpots===1?' has':'s have'} no count yet.`:count;
}
export function plantedSpotCountText(spot){
 return spot.stage!=='planted'?'':validTreeCount(spot.plantedCount)?
  `${spot.plantedCount} tree${spot.plantedCount===1?'':'s'} recorded as planted.`:'Tree count not recorded.';
}

function validPlanDate(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value<'1900-01-01')return false;
 const ms=Date.parse(value+'T00:00:00Z');
 return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===value;
}
const indiaDayFormatter=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'});
export function indiaPlanDate(timestamp){
 const fields=Object.fromEntries(indiaDayFormatter.formatToParts(timestamp).map(({type,value})=>[type,value]));
 return fields.year+'-'+fields.month+'-'+fields.day;
}
function plantingDateFields(values,current,today){
 if(values.plantedOn===undefined)return values.stage==='planted'&&validPlanDate(current?.plantedOn)?{plantedOn:current.plantedOn}:{};
 const date=values.plantedOn;
 if(date===null||date==='')return {};
 if(values.stage!=='planted')throw Error('Choose Planted before entering a planting date.');
 if(!validPlanDate(date)||!validPlanDate(today)||date>today)throw Error('Enter a valid planting date no later than today in India.');
 if(current?.growingCheck?.date<date)throw Error('The planting date cannot be after the latest follow-up check.');
 return {plantedOn:date};
}
export function oneYearPlantingCheckDate(date){
 if(!validPlanDate(date)||date.startsWith('9999-'))return null;
 const year=Number(date.slice(0,4))+1;
 const anniversary=year+date.slice(4);
 return validPlanDate(anniversary)?anniversary:year+'-02-28';
}
export function plantingMilestoneText(spot){
 if(spot.stage!=='planted'||!validPlanDate(spot.plantedOn))return '';
 const date=oneYearPlantingCheckDate(spot.plantedOn);
 if(!date)return '';
 const format=value=>dateFormatter.format(new Date(value+'T00:00:00Z'));
 const observed=spot.growingCheck?.date>=date;
 return `Planted on ${format(spot.plantedOn)}. One-year check date: ${format(date)}.`+
  (observed?' Latest follow-up was on or after the one-year date.':'');
}
export const checkGroupLabels=Object.freeze({due:'Due now',upcoming:'Upcoming',completed:'Completed',undated:'Planting date not recorded'});
export function plantingCheckGroups(spots,today){
 const groups={due:[],upcoming:[],completed:[],undated:[]};
 if(!validPlanDate(today))return groups;
 for(const spot of spots){
  if(spot.stage!=='planted')continue;
  const due=oneYearPlantingCheckDate(spot.plantedOn);
  const check=growingCheckFields(spot.growingCheck).growingCheck;
  const checkedOn=check&&check.date<=today?check.date:null;
  const state=!due?'undated':checkedOn&&checkedOn>=due?'completed':due<=today?'due':'upcoming';
  groups[state].push({id:spot.id,label:spot.label,due,checkedOn});
 }
 groups.due.sort((a,b)=>a.due.localeCompare(b.due)||a.label.localeCompare(b.label));
 groups.upcoming.sort((a,b)=>a.due.localeCompare(b.due)||a.label.localeCompare(b.label));
 groups.completed.sort((a,b)=>b.checkedOn.localeCompare(a.checkedOn)||a.label.localeCompare(b.label));
 return groups;
}
export function plantingCheckDateLabel(date){
 return validPlanDate(date)?dateFormatter.format(new Date(date+'T00:00:00Z')):'';
}
function growingCheckFields(value){
 if(!value||!validPlanDate(value.date)||!validTreeCount(value.plantedAtCheck)||
    !Number.isInteger(value.stillGrowing)||value.stillGrowing<0||value.stillGrowing>value.plantedAtCheck)return {};
 const {date,stillGrowing,plantedAtCheck}=value;
 return {growingCheck:{date,stillGrowing,plantedAtCheck}};
}
const dateFormatter=new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
export function growingCheckText(spot){
 const check=growingCheckFields(spot.growingCheck).growingCheck;
 if(!check)return '';
 return `Latest check, ${dateFormatter.format(new Date(check.date+'T00:00:00Z'))}: ${check.stillGrowing} of ${check.plantedAtCheck} then-recorded trees still growing.`;
}

export function readSpots(storage){
 const raw=storage.getItem(PLAN_KEY);
 if(!raw||raw.length>16000)return [];
 let rows;
 try{rows=JSON.parse(raw)}catch{return []}
 if(!Array.isArray(rows))return [];
 const seen=new Set(),result=[];
 for(const row of rows){
  if(!row||typeof row.id!=='string'||!uuid.test(row.id)||seen.has(row.id)||!Number.isSafeInteger(row.revision)||row.revision<1)continue;
  try{result.push({id:row.id,revision:row.revision,...fields(row),...(row.stage==='planted'&&validTreeCount(row.plantedCount)?{plantedCount:row.plantedCount}:{}),...(row.stage==='planted'&&validPlanDate(row.plantedOn)?{plantedOn:row.plantedOn}:{}),...ideasOf(row.productIdeas),...growingCheckFields(row.growingCheck)});seen.add(row.id)}catch{}
  if(result.length===MAX_SPOTS)break;
 }
 return result;
}

function write(storage,spots){
 if(spots.length)storage.setItem(PLAN_KEY,JSON.stringify(spots));
 else storage.removeItem(PLAN_KEY);
}
export function saveSpot(storage,id,revision,values,today=indiaPlanDate(Date.now())){
 if(typeof id!=='string'||!uuid.test(id))throw Error('Invalid spot.');
 const rows=readSpots(storage),index=rows.findIndex(r=>r.id===id),current=rows[index];
 if((current?.revision??0)!==revision)throw Error('This spot changed in another tab. Reopen it before editing.');
 if(index===-1&&rows.length>=MAX_SPOTS)throw Error('You can save up to 12 spots in this planting plan.');
 const saved={id,revision:revision+1,...fields(values),...plantedFields(values,current),...plantingDateFields(values,current,today),...ideasOf(current?.productIdeas),...growingCheckFields(current?.growingCheck)};
 if(index===-1)rows.push(saved);
 else rows[index]=saved;
 write(storage,rows);
 return saved;
}
export function removeSpot(storage,id,revision){
 const rows=readSpots(storage);
 if(rows.find(r=>r.id===id)?.revision!==revision)throw Error('This spot changed in another tab. Check the latest list before removing it.');
 write(storage,rows.filter(r=>r.id!==id));
}


export function changeSpotIdea(storage,id,revision,sku,save){
 if(!validIdeaSku(sku))throw Error('Choose a valid product idea.');
 const rows=readSpots(storage),index=rows.findIndex(r=>r.id===id),current=rows[index];
 if(!current||current.revision!==revision)throw Error('This spot changed in another tab. Reopen it before editing.');
 const ids=current.productIdeas??[];
 if(ids.includes(sku)===save)return current;
 if(save&&ids.length>=MAX_SPOT_IDEAS)throw Error('You can save up to four product ideas per spot.');
 const {productIdeas,...spot}=current;
 const next={...spot,revision:revision+1,...ideasOf(save?[...ids,sku]:ids.filter(value=>value!==sku))};
 rows[index]=next;
 write(storage,rows);
 return next;
}

export function recordGrowingCheck(storage,id,revision,values,today){
 const rows=readSpots(storage),index=rows.findIndex(r=>r.id===id),current=rows[index];
 if(!current||current.revision!==revision)throw Error('This spot changed. Reopen it before editing.');
 if(current.stage!=='planted'||!validTreeCount(current.plantedCount))throw Error('Record how many trees were planted before adding a follow-up check.');
 const {date}=values,raw=values.stillGrowing;
 if(!validPlanDate(date)||!validPlanDate(today)||date>today)throw Error('Enter a valid check date no later than today in India.');
 if(current.plantedOn&&date<current.plantedOn)throw Error('The follow-up check cannot be before the planting date.');
 if(current.growingCheck&&date<current.growingCheck.date)throw Error('Enter a date on or after the latest check.');
 const stillGrowing=typeof raw==='string'&&/^(0|[1-9][0-9]{0,3})$/.test(raw)?Number(raw):raw;
 if(!Number.isInteger(stillGrowing)||stillGrowing<0||stillGrowing>current.plantedCount)
  throw Error('Enter a whole number from 0 to '+current.plantedCount+' trees.');
 const next={...current,revision:revision+1,growingCheck:{date,stillGrowing,plantedAtCheck:current.plantedCount}};
 rows[index]=next;
 write(storage,rows);
 return next;
}

export function ideasAcrossSpots(spots){
 const grouped=new Map();
 for(const spot of spots){
  for(const sku of new Set(spot.productIdeas??[])){
   if(!validIdeaSku(sku))continue;
   if(!grouped.has(sku))grouped.set(sku,[]);
   grouped.get(sku).push({id:spot.id,label:spot.label});
  }
 }
 return [...grouped].map(([sku,spots])=>({sku,spots}));
}
