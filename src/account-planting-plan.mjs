import {escapeHtml as h} from '../public/html.mjs';
import {randomUUID} from 'node:crypto';
import {fail,transaction} from './catalogue.mjs';
import {requireShopper,requireShopperWrite} from './shopper-data.mjs';
import {PLAN_KEY,readSpots,saveSpot,removeSpot,changeSpotIdea,validIdeaSku,spaces,stages,plantedTreeSummary,plantedSpotCountText,growingCheckText,recordGrowingCheck,indiaPlanDate,plantingMilestoneText,plantingCheckGroups} from '../public/tree-plan-store.mjs';

export function migrateAccountPlan(db){
 db.exec(`CREATE TABLE IF NOT EXISTS demo_account_planting_plans(
  profile_id TEXT PRIMARY KEY REFERENCES demo_shopper_profiles(id),
  spots_json TEXT NOT NULL CHECK(json_valid(spots_json) AND json_type(spots_json)='array')
 ) STRICT;`);
}

function planStorage(db,profile){
 return {
  getItem:key=>key===PLAN_KEY?db.prepare('SELECT spots_json AS value FROM demo_account_planting_plans WHERE profile_id=?').get(profile)?.value??null:null,
  setItem:(key,value)=>db.prepare(`INSERT INTO demo_account_planting_plans VALUES(?,?)
    ON CONFLICT(profile_id) DO UPDATE SET spots_json=excluded.spots_json`).run(profile,value),
  removeItem:()=>db.prepare('DELETE FROM demo_account_planting_plans WHERE profile_id=?').run(profile)
 };
}

export const readAccountPlanSpots=(db,profile)=>readSpots(planStorage(db,profile));

export function accountPlan(db,req,now,enabled,input){
 const access=()=>requireShopper(db,req,now,enabled);
 if(req.method==='GET'){
  const shopper=access();
  return {spots:readAccountPlanSpots(db,shopper.id),csrf:shopper.csrf,profileLabel:shopper.label,asOf:indiaPlanDate(now())};
 }
 if(req.method!=='POST')throw fail(405,'Use the signed-in planting planner.');
 return transaction(db,()=>{
  const shopper=access();
  requireShopperWrite(req,shopper);
  const storage=planStorage(db,shopper.id),rows=readSpots(storage),action=input?.action;
  if(!['create','edit','remove','add-idea','remove-idea','record-check'].includes(action))throw fail(422,'Choose a planting plan action.');
  const row=rows.find(r=>r.id===input.id);
  if(action!=='create'&&(!row||row.revision!==input.revision))throw fail(409,'This spot changed. Reopen it before editing.');
  if(action==='add-idea'&&(!validIdeaSku(input.sku)||!db.prepare('SELECT 1 FROM public_variants WHERE id=?').get(input.sku)))
   throw fail(422,'This product is no longer listed.');
  let changed;
  try{
   if(action==='create')changed=saveSpot(storage,randomUUID(),0,input,indiaPlanDate(now()));
   if(action==='edit')changed=saveSpot(storage,row.id,row.revision,input,indiaPlanDate(now()));
   if(action==='record-check')changed=recordGrowingCheck(storage,row.id,row.revision,input,indiaPlanDate(now()));
   if(action==='remove')removeSpot(storage,row.id,row.revision);
   if(action==='add-idea'||action==='remove-idea')changed=changeSpotIdea(storage,row.id,row.revision,input.sku,action==='add-idea');
  }catch(error){if(error.code)throw error;throw fail(422,error.message);}
  return {spots:readSpots(storage),changedId:changed?.id??null,asOf:indiaPlanDate(now())};
 });
}

export function printablePlantingPlan(db,req,res,headers,now,enabled){
 const reply=(status,content)=>res.writeHead(status,{...headers,'Content-Type':'text/html; charset=utf-8',
  'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer',
  ...(status===405?{Allow:'GET'}:{})
 }).end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Printable planting plan | Hari House</title><link rel="stylesheet" href="/shop.css">
  ${status===200?'<script type="module" src="/print-order.js"></script>':''}</head>
  <body class="planting-print"><main class="wrap help-page">${content}</main></body></html>`);
 if(req.method!=='GET')return reply(405,'<h1>Printable planting plan</h1><p>Open the print view from <a href="/tree-plan">your planting plan</a>.</p>');
 if(req.headers['sec-fetch-site']==='cross-site')return reply(403,'<h1>Printable planting plan</h1><p>Open the print view from <a href="/tree-plan">your planting plan</a>.</p>');
 let shopper;
 try{shopper=requireShopper(db,req,now,enabled);}
 catch(error){
  if(![401,404].includes(error.status))throw error;
  return reply(error.status,`<h1>Printable planting plan</h1><p>${error.status===401?'<a href="/account">Sign in</a> and return to your planting plan.':'Shopper sign-in is not enabled in this demo.'}</p>`);
 }
 const spots=readAccountPlanSpots(db,shopper.id);
 const product=db.prepare('SELECT name FROM public_variants WHERE id=?');
 const checks=plantingCheckGroups(spots,indiaPlanDate(now()));
 return reply(200,`<nav aria-label="Print controls" class="planting-print-controls">
  <a href="/tree-plan">Back to my planting plan</a>
  <button type="button" class="pill" id="summary-print" hidden>Print this plan</button></nav>
  <p class="eyebrow">Hari House · Har ghar, kai ped.</p><h1>My planting plan</h1>
  <p>Private plan. Check mature space, local conditions and permission before planting. Saved ideas are not orders or recommendations.</p>
  <p>${h(plantedTreeSummary(spots))}</p>
  ${spots.some(spot=>spot.stage==='planted')?`<p><strong>One-year checks:</strong> ${checks.due.length} due now, ${checks.upcoming.length} upcoming, ${checks.completed.length} completed, ${checks.undated.length} without a planting date.</p>`:''}
  ${spots.length?`<ol class="planting-print-spots">${spots.map(spot=>`<li><h2>${h(spot.label)}</h2>
   <p>${h(spaces[spot.space])} · ${h(stages[spot.stage])}</p>
   ${spot.stage==='planted'?`<p>${h(plantedSpotCountText(spot))}</p>`:''}
   ${spot.growingCheck?`<p>${h(growingCheckText(spot))}</p>`:''}
   ${spot.plantedOn?`<p>${h(plantingMilestoneText(spot))}</p>`:''}
   ${spot.note?`<p><strong>Note:</strong> ${h(spot.note)}</p>`:''}
   ${spot.productIdeas?.length?`<h3>Saved ideas</h3><ul>${spot.productIdeas.map(sku=>{
    const name=product.get(sku)?.name;
    return `<li>${name?`${h(name)} (${h(sku)})`:`No longer listed (${h(sku)})`}</li>`;
   }).join('')}</ul>`:''}</li>`).join('')}</ol>`:'<p>No planting spots saved yet.</p>'}`);
}
