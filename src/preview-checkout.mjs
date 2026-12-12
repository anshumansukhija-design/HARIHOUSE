import {randomUUID} from 'node:crypto';
import {fail,transaction} from './catalogue.mjs';
import {readPreviewCart,clearPreviewCartInTransaction} from './account-cart.mjs';
import {deliveryLines,quoteDelivery} from './delivery.mjs';
import {availableStock} from './reservations.mjs';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const reviewLife=5*60_000;

export function migratePreviewCheckout(db){
 db.exec(`
  CREATE TABLE IF NOT EXISTS customer_preview_reviews(
   account_id TEXT PRIMARY KEY REFERENCES customer_identity_accounts(id), id TEXT NOT NULL UNIQUE,
   cart_revision INTEGER NOT NULL, synthetic_pin TEXT NOT NULL, expires_ms INTEGER NOT NULL,
   snapshot TEXT NOT NULL CHECK(json_valid(snapshot))
  ) STRICT;
  CREATE TABLE IF NOT EXISTS customer_preview_receipts(
   id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES customer_identity_accounts(id),
   review_id TEXT NOT NULL UNIQUE, created_ms INTEGER NOT NULL, snapshot TEXT NOT NULL CHECK(json_valid(snapshot))
  ) STRICT;
  CREATE INDEX IF NOT EXISTS preview_receipts_owner ON customer_preview_receipts(account_id,created_ms DESC,id);
 `);
}

function previewSnapshot(db,cart,pin,now){
 if(!cart.items.length||cart.items.some(r=>!r.product))
  throw fail(422,'Add available products and remove withdrawn items before checkout.');
 const units=cart.items.map(({id,quantity})=>({id,quantity}));
 const lines=deliveryLines(db,units);
 const delivery=quoteDelivery(db,pin,lines);
 if(!delivery.allEligible)
  throw fail(422,delivery.lines.filter(r=>!r.eligible).map(r=>r.name+': '+r.reason).join(' '));
 if(units.some(u=>{const available=availableStock(db,u.id,now);return available!==null&&u.quantity>available;}))
  throw fail(422,'One of the requested quantities is no longer available.');
 return {lines:lines.map(({id,name,quantity,unitMinor})=>({id,name,quantity,unitMinor})),
  subtotalMinor:delivery.subtotalMinor,shippingMinor:delivery.shippingMinor,totalMinor:delivery.totalMinor,rulesVersion:delivery.rulesVersion};
}

export function readPreviewCheckout(db,accountId,now){
 const row=db.prepare('SELECT id,cart_revision,expires_ms,snapshot FROM customer_preview_reviews WHERE account_id=?').get(accountId);
 const cart=readPreviewCart(db,accountId);
 return {cart,review:row?{id:row.id,expiresAt:row.expires_ms,expired:row.expires_ms<=now,
  stale:row.cart_revision!==cart.revision,snapshot:JSON.parse(row.snapshot)}:null,
  recent:db.prepare('SELECT id,created_ms AS createdAt FROM customer_preview_receipts WHERE account_id=? ORDER BY created_ms DESC,id DESC LIMIT 20').all(accountId)};
}

export function reviewPreviewCheckout(db,accountId,{pin,revision},now){
 return transaction(db,()=>{
  const cart=readPreviewCart(db,accountId);
  if(revision!==cart.revision)throw fail(409,'Your cart changed. Review the latest quantities first.');
  const snapshot=previewSnapshot(db,cart,pin,now),id=randomUUID();
  db.prepare(`INSERT INTO customer_preview_reviews VALUES(?,?,?,?,?,?)
   ON CONFLICT(account_id) DO UPDATE SET id=excluded.id,cart_revision=excluded.cart_revision,
    synthetic_pin=excluded.synthetic_pin,expires_ms=excluded.expires_ms,snapshot=excluded.snapshot`)
   .run(accountId,id,cart.revision,pin,now+reviewLife,JSON.stringify(snapshot));
  return id;
 });
}

export function confirmPreviewCheckout(db,accountId,reviewId,now){
 if(typeof reviewId!=='string'||!uuid.test(reviewId))throw fail(422,'Review your cart first.');
 return transaction(db,()=>{
  const previous=db.prepare('SELECT id FROM customer_preview_receipts WHERE account_id=? AND review_id=?').get(accountId,reviewId);
  if(previous)return previous.id;
  const review=db.prepare('SELECT * FROM customer_preview_reviews WHERE account_id=? AND id=?').get(accountId,reviewId);
  if(!review)throw fail(409,'Reopen checkout and review your own current cart.');
  if(review.expires_ms<=now)throw fail(410,'Your preview expired. Review your cart again.');
  const cart=readPreviewCart(db,accountId);
  if(cart.revision!==review.cart_revision)throw fail(409,'Your cart changed. Review the latest quantities.');
  let current;
  try{current=previewSnapshot(db,cart,review.synthetic_pin,now);}
  catch(error){if(error.status===422)throw fail(409,'Product availability or delivery changed. Review your cart again.');throw error;}
  if(JSON.stringify(current)!==review.snapshot)throw fail(409,'Price or delivery terms changed. Review your cart again.');
  const id=randomUUID();
  db.prepare('INSERT INTO customer_preview_receipts VALUES(?,?,?,?,?)').run(id,accountId,reviewId,now,review.snapshot);
  clearPreviewCartInTransaction(db,accountId,review.cart_revision);
  db.prepare('DELETE FROM customer_preview_reviews WHERE account_id=?').run(accountId);
  return id;
 });
}

export function readPreviewReceipt(db,accountId,id){
 if(typeof id!=='string'||!uuid.test(id))throw fail(404,'Preview receipt not found.');
 const row=db.prepare('SELECT id,created_ms AS createdAt,snapshot FROM customer_preview_receipts WHERE account_id=? AND id=?').get(accountId,id);
 if(!row)throw fail(404,'Preview receipt not found.');
 return {id:row.id,createdAt:row.createdAt,snapshot:JSON.parse(row.snapshot)};
}

