import {randomUUID} from 'node:crypto';
import {fail,transaction} from './catalogue.mjs';
import {shopperSession,customerDemoAllowed} from './customer-demo.mjs';
import {PLAN_KEY,readSpots,saveSpot,removeSpot,changeSpotIdea,validIdeaSku} from '../public/tree-plan-store.mjs';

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

export function accountPlan(db,req,now,enabled,input){
 if(!customerDemoAllowed(req,enabled))throw fail(404,'Customer sign-in is not enabled in this demo.');
 const access=()=>{
  const shopper=shopperSession(db,req,now());
  if(!shopper)throw fail(401,'Sign in to open your planting plan.');
  return shopper;
 };
 if(req.method==='GET'){
  const shopper=access();
  return {spots:readSpots(planStorage(db,shopper.id)),csrf:shopper.csrf,profileLabel:shopper.label};
 }
 if(req.method!=='POST')throw fail(405,'Use the signed-in planting planner.');
 return transaction(db,()=>{
  const shopper=access();
  if(req.headers.origin!==(req.socket.encrypted?'https://':'http://')+req.headers.host||req.headers['x-hari-csrf']!==shopper.csrf)
   throw fail(403,'Reopen the signed-in planting planner before editing.');
  const storage=planStorage(db,shopper.id),rows=readSpots(storage),action=input?.action;
  if(!['create','edit','remove','add-idea','remove-idea'].includes(action))throw fail(422,'Choose a planting plan action.');
  const row=rows.find(r=>r.id===input.id);
  if(action!=='create'&&(!row||row.revision!==input.revision))throw fail(409,'This spot changed. Reopen it before editing.');
  if(action==='add-idea'&&(!validIdeaSku(input.sku)||!db.prepare('SELECT 1 FROM public_variants WHERE id=?').get(input.sku)))
   throw fail(422,'This product is no longer listed.');
  let changed;
  try{
   if(action==='create')changed=saveSpot(storage,randomUUID(),0,input);
   if(action==='edit')changed=saveSpot(storage,row.id,row.revision,input);
   if(action==='remove')removeSpot(storage,row.id,row.revision);
   if(action==='add-idea'||action==='remove-idea')changed=changeSpotIdea(storage,row.id,row.revision,input.sku,action==='add-idea');
  }catch(error){if(error.code)throw error;throw fail(422,error.message);}
  return {spots:readSpots(storage),changedId:changed?.id??null};
 });
}
