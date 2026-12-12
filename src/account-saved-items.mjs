import {fail,transaction} from './catalogue.mjs';
import {requireShopper,requireShopperWrite} from './shopper-data.mjs';

export const maxSaved=50;
const validSku=value=>typeof value==='string'&&/^[a-z][a-z0-9-]{0,39}$/.test(value)&&!Object.hasOwn(Object.prototype,value);

export function migrateAccountSaved(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS demo_account_saved_items(
  sequence INTEGER PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES demo_shopper_profiles(id),
  sku TEXT NOT NULL REFERENCES products(id),
  UNIQUE(profile_id,sku)
 ) STRICT;
 CREATE INDEX IF NOT EXISTS demo_saved_account_sequence ON demo_account_saved_items(profile_id,sequence DESC);
 `);
}

function list(db,profile){
 return db.prepare(`SELECT s.sku AS id,v.name,v.price_minor AS priceMinor FROM demo_account_saved_items s
  LEFT JOIN public_variants v ON v.id=s.sku WHERE s.profile_id=? ORDER BY s.sequence DESC LIMIT ${maxSaved}`).all(profile)
  .map(({id,name,priceMinor})=>({id,product:name===null?null:{name,priceMinor}}));
}

export function accountSaved(db,req,now,enabled,input){
 const access=()=>requireShopper(db,req,now,enabled);
 if(req.method==='GET'){
  const shopper=access();
  return {items:list(db,shopper.id),csrf:shopper.csrf};
 }
 if(req.method!=='POST')throw fail(405,'Open your signed-in Saved items.');
 return transaction(db,()=>{
  const shopper=access();
  requireShopperWrite(req,shopper);
  const {id,save}=input??{};
  if(!validSku(id)||typeof save!=='boolean')throw fail(422,'Choose a valid product and save or remove it.');
  if(save){
   if(!db.prepare('SELECT 1 FROM public_variants WHERE id=?').get(id))throw fail(422,'This product is no longer listed.');
   const existing=db.prepare('SELECT 1 FROM demo_account_saved_items WHERE profile_id=? AND sku=?').get(shopper.id,id);
   if(!existing){
    if(db.prepare('SELECT count(*) AS n FROM demo_account_saved_items WHERE profile_id=?').get(shopper.id).n>=maxSaved)
     throw fail(422,'Your list can hold up to 50 products.');
    db.prepare('INSERT INTO demo_account_saved_items(profile_id,sku) VALUES(?,?)').run(shopper.id,id);
   }
  }else{
   db.prepare('DELETE FROM demo_account_saved_items WHERE profile_id=? AND sku=?').run(shopper.id,id);
  }
  return {items:list(db,shopper.id)};
 });
}
