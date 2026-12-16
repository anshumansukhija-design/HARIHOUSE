import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createApp} from '../src/server.mjs';
import {PLAN_KEY,MAX_SPOTS,readSpots,saveSpot,removeSpot,changeSpotIdea,MAX_SPOT_IDEAS} from '../public/tree-plan-store.mjs';

test('planting plans preserve distinct spots, validate fields and reject stale edits',()=>{
 const memory=new Map([['sprig-soil-cart','{"pot":1}']]);
 const storage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)};
 const a=randomUUID(),b=randomUUID();
 const values={label:'North corner',space:'ground',stage:'check',note:'Check mature width'};
 assert.deepEqual(readSpots(storage),[]);
 assert.equal(saveSpot(storage,a,0,values).revision,1);
 saveSpot(storage,b,0,{...values,label:'Community site',space:'shared',stage:'reviewed'});
 saveSpot(storage,a,1,{...values,stage:'planted'});
 assert.throws(()=>saveSpot(storage,a,1,values),/changed in another tab/);
 assert.throws(()=>removeSpot(storage,a,1),/changed in another tab/);
 assert.throws(()=>saveSpot(storage,randomUUID(),0,{...values,space:'unknown'}),/Choose a space/);
 assert.throws(()=>saveSpot(storage,randomUUID(),0,{...values,note:'a'.repeat(181)}),/your note/);
 assert.deepEqual(readSpots(storage).map(r=>r.stage),['planted','reviewed']);
 removeSpot(storage,a,2);
 assert.equal(readSpots(storage)[0].id,b);
 for(let i=1;i<MAX_SPOTS;i++)saveSpot(storage,randomUUID(),0,values);
 assert.throws(()=>saveSpot(storage,randomUUID(),0,values),/up to 12/);
 assert.equal(memory.get('sprig-soil-cart'),'{"pot":1}');
 memory.set(PLAN_KEY,'not JSON');
 assert.deepEqual(readSpots(storage),[]);
});

test('planting planner is linked from the storefront and not indexed',async t=>{
 const server=createApp({dbPath:':memory:'});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port;
 const planner=await fetch(base+'/tree-plan');
 assert.equal(planner.status,200);
 assert.equal(planner.headers.get('x-robots-tag'),'noindex, nofollow');
 assert.equal(planner.headers.get('cache-control'),'no-store');
 assert.match(await planner.text(),/Your plan follows your signed-in demo shopper profile/);
 assert.match(await (await fetch(base)).text(),/href="\/tree-plan">Open my planting plan/);
 assert.match(await (await fetch(base+'/products/pot')).text(),/href="\/tree-plan#idea=pot">Save as a planting idea/);
 assert.equal((await fetch(base+'/tree-plan',{method:'POST'})).status,404);
});


test('spot ideas are bounded, unique, revision-checked, and separate from cart and saved products',()=>{
 const memory=new Map([['sprig-soil-cart','{"pot":1}'],['hari-house-saved-items-v1','["basil"]']]);
 const storage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)};
 const a=randomUUID(),b=randomUUID(),value={label:'Terrace',space:'terrace',stage:'check',note:''};
 saveSpot(storage,a,0,value);saveSpot(storage,b,0,{...value,label:'Other spot'});
 assert.throws(()=>changeSpotIdea(storage,a,1,'constructor',true),/valid product idea/);
 let row=changeSpotIdea(storage,a,1,'pot',true);
 assert.deepEqual(row.productIdeas,['pot']);
 assert.equal(changeSpotIdea(storage,a,row.revision,'pot',true).revision,row.revision);
 assert.throws(()=>changeSpotIdea(storage,a,1,'basil',true),/changed in another tab/);
 row=saveSpot(storage,a,row.revision,{...value,stage:'reviewed',productIdeas:['invalid-overwrite']});
 assert.deepEqual(row.productIdeas,['pot']);
 for(let i=1;i<MAX_SPOT_IDEAS;i++)row=changeSpotIdea(storage,a,row.revision,'item-'+i,true);
 assert.throws(()=>changeSpotIdea(storage,a,row.revision,'one-more',true),/up to four/);
 row=changeSpotIdea(storage,a,row.revision,'pot',false);
 assert.equal(row.productIdeas.includes('pot'),false);
 assert.equal(readSpots(storage).find(r=>r.id===b).productIdeas,undefined);
 assert.equal(memory.get('sprig-soil-cart'),'{"pot":1}');
 assert.equal(memory.get('hari-house-saved-items-v1'),'["basil"]');
});

test('planting plan overview groups the same product across spots without treating it as a quantity',async()=>{
 const {ideasAcrossSpots}=await import('../public/tree-plan-store.mjs');
 const plan=[
  {id:'yard',label:'Front yard',note:'Not needed here',productIdeas:['basil','pot','basil']},
  {id:'terrace',label:'Terrace bed',productIdeas:['basil','withdrawn-sku','../private']},
  {id:'shared',label:'Shared garden',productIdeas:[]}
 ];
 assert.deepEqual(ideasAcrossSpots(plan),[
  {sku:'basil',spots:[{id:'yard',label:'Front yard'},{id:'terrace',label:'Terrace bed'}]},
  {sku:'pot',spots:[{id:'yard',label:'Front yard'}]},
  {sku:'withdrawn-sku',spots:[{id:'terrace',label:'Terrace bed'}]}
 ]);
 assert.deepEqual(ideasAcrossSpots([]),[]);
 assert.equal(plan[0].productIdeas.length,3);
});

test('only explicit, valid counts for planted spots contribute to the account plan total',async()=>{
 const {plantedTreeCounts,plantedTreeSummary}=await import('../public/tree-plan-store.mjs');
 const memory=new Map(),storage={getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)};
 const vals={label:'Planting spot',space:'ground',stage:'planted'};
 const first=randomUUID(),old=randomUUID(),next=randomUUID();
 saveSpot(storage,first,0,{...vals,plantedCount:'6'});
 saveSpot(storage,old,0,vals);
 saveSpot(storage,next,0,{...vals,stage:'check'});
 assert.deepEqual(plantedTreeCounts(readSpots(storage)),{recordedTrees:6,countedSpots:1,uncountedSpots:1});
 assert.match(plantedTreeSummary(readSpots(storage)),/6 trees recorded as planted across 1 spot. 1 planted spot has no count/);
 for(const invalid of [0,-1,1.5,10000,true,'10000','2e2','01']){
  assert.throws(()=>saveSpot(storage,first,1,{...vals,plantedCount:invalid}),/whole tree count/);
 }
 assert.throws(()=>saveSpot(storage,next,1,{...vals,stage:'check',plantedCount:2}),/Choose Planted/);
 assert.equal(changeSpotIdea(storage,first,1,'basil',true).plantedCount,6);
 assert.equal(saveSpot(storage,first,2,vals).plantedCount,6);
 assert.equal(saveSpot(storage,first,3,{...vals,stage:'reviewed'}).plantedCount,undefined);
 assert.equal(saveSpot(storage,first,4,{...vals,plantedCount:''}).plantedCount,undefined);
 const stored=JSON.parse(memory.get(PLAN_KEY));
 stored.find(spot=>spot.id===old).plantedCount=-2;
 memory.set(PLAN_KEY,JSON.stringify(stored));
 assert.equal(readSpots(storage).length,3);
 assert.deepEqual(plantedTreeCounts(readSpots(storage)),{recordedTrees:0,countedSpots:0,uncountedSpots:2});
});

test('dated growing checks allow a zero observation and preserve the planted baseline',async()=>{
 const {recordGrowingCheck,growingCheckText}=await import('../public/tree-plan-store.mjs');
 const memory=new Map(),storage={getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)};
 const vals={label:'Back garden',space:'ground',stage:'planted'};
 const known=randomUUID(),unknown=randomUUID(),asOf='2026-12-16';
 saveSpot(storage,known,0,{...vals,plantedCount:8});
 saveSpot(storage,unknown,0,vals);
 assert.throws(()=>recordGrowingCheck(storage,unknown,1,{date:asOf,stillGrowing:0},asOf),/record how many trees/i);
 for(const date of ['2026-12-17','2026-02-29','2026-11-31','2026-12-1']){
  assert.throws(()=>recordGrowingCheck(storage,known,1,{date,stillGrowing:0},asOf),/valid check date/);
 }
 for(const stillGrowing of [9,-1,1.5,'','2e0']){
  assert.throws(()=>recordGrowingCheck(storage,known,1,{date:asOf,stillGrowing},asOf),/whole number/);
 }
 const check=recordGrowingCheck(storage,known,1,{date:'2026-12-15',stillGrowing:'0',plantedAtCheck:1000},asOf);
 assert.deepEqual(check.growingCheck,{date:'2026-12-15',stillGrowing:0,plantedAtCheck:8});
 assert.throws(()=>recordGrowingCheck(storage,known,1,{date:asOf,stillGrowing:2},asOf),/changed/);
 assert.throws(()=>recordGrowingCheck(storage,known,2,{date:'2026-12-14',stillGrowing:2},asOf),/after the latest check/);
 const edited=saveSpot(storage,known,2,{...vals,plantedCount:9});
 assert.deepEqual(edited.growingCheck,check.growingCheck);
 assert.match(growingCheckText(readSpots(storage)[0]),/0 of 8 then-recorded trees still growing/);
 const later=recordGrowingCheck(storage,known,3,{date:asOf,stillGrowing:5},asOf);
 assert.deepEqual(later.growingCheck,{date:asOf,stillGrowing:5,plantedAtCheck:9});
 assert.deepEqual(changeSpotIdea(storage,known,4,'pot',true).growingCheck,later.growingCheck);
});

test('one-year planting check is based only on a recorded date and handles leap day',async()=>{
 const {indiaPlanDate,oneYearPlantingCheckDate,plantingMilestoneText,recordGrowingCheck}=await import('../public/tree-plan-store.mjs');
 const today=indiaPlanDate(Date.parse('2026-12-15T18:45:00Z'));
 assert.equal(today,'2026-12-16');
 assert.equal(oneYearPlantingCheckDate('2024-02-29'),'2025-02-28');
 assert.equal(oneYearPlantingCheckDate('2025-02-28'),'2026-02-28');
 assert.equal(oneYearPlantingCheckDate('2025-02-29'),null);
 assert.equal(plantingMilestoneText({stage:'planted'}),'');
 const memory=new Map(),storage={getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)};
 const spot=randomUUID(),vals={label:'Courtyard',space:'ground',stage:'planted',plantedCount:2};
 assert.throws(()=>saveSpot(storage,spot,0,{...vals,plantedOn:'2026-12-17'},today),/no later than today/);
 assert.throws(()=>saveSpot(storage,spot,0,{...vals,stage:'check',plantedCount:'',plantedOn:'2024-02-29'},today),/Choose Planted/);
 const dated=saveSpot(storage,spot,0,{...vals,plantedOn:'2024-02-29'},today);
 assert.match(plantingMilestoneText(dated),/Planted on 29 Feb 2024. One-year check date: 28 Feb 2025/);
 assert.throws(()=>recordGrowingCheck(storage,spot,1,{date:'2024-02-28',stillGrowing:2},today),/before the planting date/);
 const checked=recordGrowingCheck(storage,spot,1,{date:'2025-02-28',stillGrowing:2},today);
 assert.match(plantingMilestoneText(checked),/on or after the one-year date/);
 assert.throws(()=>saveSpot(storage,spot,2,{...vals,plantedOn:'2025-03-01'},today),/after the latest follow-up/);
 assert.equal(saveSpot(storage,spot,2,vals,today).plantedOn,'2024-02-29');
 assert.equal(saveSpot(storage,spot,3,{...vals,plantedOn:''},today).plantedOn,undefined);
 assert.equal(plantingMilestoneText(readSpots(storage)[0]),'');
});

test('one-year follow-ups group by the India date without treating early checks as completion',async()=>{
 const {plantingCheckGroups,indiaPlanDate}=await import('../public/tree-plan-store.mjs');
 const spot=(id,plantedOn,check=null)=>({id,label:id,stage:'planted',plantedOn,
  ...(check?{growingCheck:{date:check,plantedAtCheck:3,stillGrowing:2}}:{})});
 const rows=[
  spot('upcoming','2025-12-17'),
  spot('done','2025-11-01','2026-11-01'),
  spot('exact','2025-12-16'),
  spot('early-only','2024-02-29','2025-02-27'),
  spot('unknown',null),
  {...spot('not-planted','2025-01-01'),stage:'reviewed'},
  spot('future-observation','2025-12-16','2026-12-17')
 ];
 const localToday=indiaPlanDate(Date.parse('2026-12-15T18:31:00Z'));
 const groups=plantingCheckGroups(rows,localToday);
 assert.deepEqual(groups.due.map(r=>r.id),['early-only','exact','future-observation']);
 assert.deepEqual(groups.upcoming.map(r=>r.id),['upcoming']);
 assert.deepEqual(groups.completed.map(r=>r.id),['done']);
 assert.deepEqual(groups.undated.map(r=>r.id),['unknown']);
 assert.equal(groups.due[0].due,'2025-02-28');
 assert.equal(groups.due.at(-1).checkedOn,null);
 assert.equal(plantingCheckGroups(rows,'broken').due.length,0);
});
