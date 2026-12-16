import {fail,transaction} from './catalogue.mjs';
import {availableStock} from './reservations.mjs';
import {requireShopper,requireShopperWrite} from './shopper-data.mjs';
import {MAX_PRODUCTS,MAX_QUANTITY} from '../public/cart-limits.mjs';

// Names are private constants, never supplied by a request. Preview and demo
// share mutation rules but have distinct tables and account foreign keys.
function cartStore(carts,items,profiles){
 function migrate(db){
  db.exec(`
   CREATE TABLE IF NOT EXISTS ${carts}(
    profile_id TEXT PRIMARY KEY REFERENCES ${profiles}(id),
    revision INTEGER NOT NULL CHECK(revision>=1)
   ) STRICT;
   CREATE TABLE IF NOT EXISTS ${items}(
    profile_id TEXT NOT NULL REFERENCES ${carts}(profile_id),
    sku TEXT NOT NULL REFERENCES products(id),
    quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 99),
    PRIMARY KEY(profile_id,sku)
   ) STRICT;`);
 }
 function read(db,profile){
  const revision=db.prepare('SELECT revision FROM '+carts+' WHERE profile_id=?').get(profile)?.revision??0;
  const rows=db.prepare(`SELECT c.sku AS id,c.quantity,p.name,p.price_minor AS priceMinor
   FROM ${items} c LEFT JOIN public_variants p ON p.id=c.sku WHERE c.profile_id=? ORDER BY c.sku`)
   .all(profile).map(({id,quantity,name,priceMinor})=>({id,quantity,product:name===null?null:{name,priceMinor}}));
  return {revision,items:rows};
 }
 function setQuantity(db,profile,input,now){
  const {id,quantity,revision}=input??{};
  if(typeof id!=='string'||!/^[a-z][a-z0-9-]{0,39}$/.test(id)||Object.hasOwn(Object.prototype,id)||
     !Number.isInteger(quantity)||quantity<0||quantity>MAX_QUANTITY||!Number.isSafeInteger(revision)||revision<0)
   throw fail(422,'Choose a valid item and whole quantity from 0 to 99.');
  const cart=read(db,profile);
  if(cart.revision!==revision)throw fail(409,'Your cart changed in another browser or tab. Review it and try again.');
  const current=cart.items.find(row=>row.id===id),previous=current?.quantity??0;
  if(previous===quantity)return cart;
  if(quantity>previous){
   if(!db.prepare('SELECT 1 FROM public_variants WHERE id=?').get(id))throw fail(422,'This product is no longer listed.');
   if(!current&&cart.items.length>=MAX_PRODUCTS)throw fail(422,'A cart can hold up to 12 different products.');
   const available=availableStock(db,id,now);
   if(available!==null&&quantity>available)throw fail(422,'The requested quantity is not available in demo stock.');
  }
  db.prepare(`INSERT INTO ${carts}(profile_id,revision) VALUES(?,1)
   ON CONFLICT(profile_id) DO UPDATE SET revision=revision+1`).run(profile);
  if(quantity===0)db.prepare('DELETE FROM '+items+' WHERE profile_id=? AND sku=?').run(profile,id);
  else db.prepare(`INSERT INTO ${items}(profile_id,sku,quantity) VALUES(?,?,?)
   ON CONFLICT(profile_id,sku) DO UPDATE SET quantity=excluded.quantity`).run(profile,id,quantity);
  return read(db,profile);
 }
 return {migrate,read,setQuantity};
}

const demo=cartStore('demo_account_carts','demo_account_cart_items','demo_shopper_profiles');
const preview=cartStore('customer_preview_carts','customer_preview_cart_items','customer_identity_accounts');
export const migrateAccountCart=demo.migrate;
export const readAccountCart=demo.read;
// Caller must hold the transaction that validated the reviewed selection.
export function applyAccountCartBatch(db,profile,revision,targets,now){
 let snapshot=demo.read(db,profile);
 if(snapshot.revision!==revision)throw fail(409,'Your cart changed. Review the planting ideas again.');
 for(const {id,quantity} of targets)snapshot=demo.setQuantity(db,profile,{id,quantity,revision:snapshot.revision},now);
 return snapshot;
}
export const migratePreviewCart=preview.migrate;
export const readPreviewCart=preview.read;
export const changePreviewCart=(db,id,input,now)=>transaction(db,()=>preview.setQuantity(db,id,input,now));
// For a checked-out preview only; the caller holds the same write transaction.
export function clearPreviewCartInTransaction(db,id,revision){
 if(!db.prepare('UPDATE customer_preview_carts SET revision=revision+1 WHERE profile_id=? AND revision=?').run(id,revision).changes)
  throw fail(409,'Your cart changed. Review it before confirming.');
 db.prepare('DELETE FROM customer_preview_cart_items WHERE profile_id=?').run(id);
}

export function accountCart(db,req,now,enabled,input){
 const access=()=>requireShopper(db,req,now,enabled);
 if(req.method==='GET'){
  const shopper=access();
  return {...demo.read(db,shopper.id),csrf:shopper.csrf};
 }
 if(req.method!=='POST')throw fail(405,'Open your signed-in cart.');
 return transaction(db,()=>{
  const shopper=access();
  requireShopperWrite(req,shopper);
  return demo.setQuantity(db,shopper.id,input,now());
 });
}
