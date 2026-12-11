export const PLAN_KEY='hari-house-tree-plan-v1',MAX_SPOTS=12;
export const spaces=Object.freeze({ground:'Yard or planting ground',terrace:'Balcony or terrace',shared:'Shared planting area'});
export const stages=Object.freeze({check:'Still checking',reviewed:'Site reviewed by me',planted:'Planted'});
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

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

export function readSpots(storage){
 const raw=storage.getItem(PLAN_KEY);
 if(!raw||raw.length>16000)return [];
 let rows;
 try{rows=JSON.parse(raw)}catch{return []}
 if(!Array.isArray(rows))return [];
 const seen=new Set(),result=[];
 for(const row of rows){
  if(!row||typeof row.id!=='string'||!uuid.test(row.id)||seen.has(row.id)||!Number.isSafeInteger(row.revision)||row.revision<1)continue;
  try{result.push({id:row.id,revision:row.revision,...fields(row)});seen.add(row.id)}catch{}
  if(result.length===MAX_SPOTS)break;
 }
 return result;
}

function write(storage,spots){
 if(spots.length)storage.setItem(PLAN_KEY,JSON.stringify(spots));
 else storage.removeItem(PLAN_KEY);
}
export function saveSpot(storage,id,revision,values){
 if(typeof id!=='string'||!uuid.test(id))throw Error('Invalid spot.');
 const rows=readSpots(storage),index=rows.findIndex(r=>r.id===id),current=rows[index];
 if((current?.revision??0)!==revision)throw Error('This spot changed in another tab. Reopen it before editing.');
 if(index===-1&&rows.length>=MAX_SPOTS)throw Error('You can save up to 12 spots in this browser.');
 const saved={id,revision:revision+1,...fields(values)};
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
