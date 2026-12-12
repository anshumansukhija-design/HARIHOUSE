import {fail,transaction} from './catalogue.mjs';
import {availableStock} from './reservations.mjs';
import {requireShopper,requireShopperWrite} from './shopper-data.mjs';
import {MAX_PRODUCTS,MAX_QUANTITY} from '../public/cart-limits.mjs';

export function migrateAccountCart(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS demo_account_carts(
  profile_id TEXT PRIMARY KEY REFERENCES demo_shopper_profiles(id),
  revision INTEGER NOT NULL CHECK(revision>=1)
 ) STRICT;
 CREATE TABLE IF NOT EXISTS demo_account_cart_items(
  profile_id TEXT NOT NULL REFERENCES demo_account_carts(profile_id),
  sku TEXT NOT NULL REFERENCES products(id),
  quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 99),
  PRIMARY KEY(profile_id,sku)
 ) STRICT;`);
}

export function readAccountCart(db,profile){
 const revision=db.prepare('SELECT revision FROM demo_account_carts WHERE profile_id=?').get(profile)?.revision??0;
 const items=db.prepare(`SELECT c.sku AS id,c.quantity,p.name,p.price_minor AS priceMinor
  FROM demo_account_cart_items c LEFT JOIN public_variants p ON p.id=c.sku WHERE c.profile_id=? ORDER BY c.sku`)
  .all(profile).map(({id,quantity,name,priceMinor})=>({id,quantity,product:name===null?null:{name,priceMinor}}));
 return {revision,items};
}

export function accountCart(db,req,now,enabled,input){
 const access=()=>requireShopper(db,req,now,enabled);
 if(req.method==='GET'){
  const shopper=access();
  return {...readAccountCart(db,shopper.id),csrf:shopper.csrf};
 }
 if(req.method!=='POST')throw fail(405,'Open your signed-in cart.');
 return transaction(db,()=>{
  const shopper=access();
  requireShopperWrite(req,shopper);
  const {id,quantity,revision}=input??{};
  if(typeof id!=='string'||!/^[a-z][a-z0-9-]{0,39}$/.test(id)||Object.hasOwn(Object.prototype,id)||
     !Number.isInteger(quantity)||quantity<0||quantity>MAX_QUANTITY||!Number.isSafeInteger(revision)||revision<0)
   throw fail(422,'Choose a valid item and whole quantity from 0 to 99.');
  const cart=readAccountCart(db,shopper.id);
  if(cart.revision!==revision)throw fail(409,'Your cart changed in another browser or tab. Review it and try again.');
  const current=cart.items.find(row=>row.id===id),previous=current?.quantity??0;
  if(previous===quantity)return cart;
  if(quantity>previous){
   if(!db.prepare('SELECT 1 FROM public_variants WHERE id=?').get(id))throw fail(422,'This product is no longer listed.');
   if(!current&&cart.items.length>=MAX_PRODUCTS)throw fail(422,'A cart can hold up to 12 different products.');
   const available=availableStock(db,id,now());
   if(available!==null&&quantity>available)throw fail(422,'The requested quantity is not available in demo stock.');
  }
  db.prepare(`INSERT INTO demo_account_carts(profile_id,revision) VALUES(?,1)
   ON CONFLICT(profile_id) DO UPDATE SET revision=revision+1`).run(shopper.id);
  if(quantity===0)db.prepare('DELETE FROM demo_account_cart_items WHERE profile_id=? AND sku=?').run(shopper.id,id);
  else db.prepare(`INSERT INTO demo_account_cart_items(profile_id,sku,quantity) VALUES(?,?,?)
   ON CONFLICT(profile_id,sku) DO UPDATE SET quantity=excluded.quantity`).run(shopper.id,id,quantity);
  return readAccountCart(db,shopper.id);
 });
}
