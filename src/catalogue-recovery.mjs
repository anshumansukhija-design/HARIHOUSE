import {isDeepStrictEqual} from 'node:util';
import {checkCatalogueBackup} from '../public/catalogue-backup-format.mjs';
import {openDatabase} from './server.mjs';
import {transaction} from './catalogue.mjs';
import {catalogueSnapshot} from './catalogue-backup.mjs';

const comparer=key=>(a,b)=>a[key]<b[key]?-1:a[key]>b[key]?1:0;
const rowKey={listings:'id',workingVariants:'id',publishedVariants:'id',growingRequirements:'listingId',searchSettings:'sku',onHand:'sku'};
const stockActor='rehearsal-stock-only';

function rebuild(db,doc){
 transaction(db,()=>{
  // The caller always opens a new in-memory database. Strip only its default sample catalogue.
  db.exec('DELETE FROM products; DELETE FROM listings;');
  const listing=db.prepare('INSERT INTO listings(id,type,care,status,version,published_version,retired) VALUES(?,?,?,?,?,?,?)');
  for(const l of doc.listings)listing.run(l.id,l.type,l.care,l.status,l.version,l.published_version,l.retired);
  const working=db.prepare(`INSERT INTO products(rowid,id,listing_id,name,category,details,price_minor,art,tone,ink,parcel_g,shipping)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`);
  for(const v of doc.workingVariants)working.run(v.position,v.id,v.listing_id,v.name,v.category,v.details,v.price_minor,v.art,v.tone,v.ink,v.parcel_g,v.shipping);
  const frozen=db.prepare(`INSERT INTO published_variants
    (id,listing_id,name,category,details,price_minor,art,tone,ink,care,position,shipping,parcel_g)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const snapshotListings=new Set(doc.listings.filter(l=>l.published_version!==null).map(l=>l.id));
  for(const v of doc.publishedVariants)if(snapshotListings.has(v.listing_id)){
   frozen.run(v.id,v.listing_id,v.name,v.category,v.details,v.price_minor,v.art,v.tone,v.ink,v.care,v.position,v.shipping,v.parcel_g);
  }
  const grow=db.prepare('INSERT INTO listing_care_profiles(listing_id,draft,published) VALUES(?,?,?)');
  for(const p of doc.growingRequirements)grow.run(p.listingId,JSON.stringify(p.draft),p.published===null?null:JSON.stringify(p.published));
  const seo=db.prepare(`INSERT INTO product_search_settings
    (sku,draft_title,draft_description,draft_noindex,published_title,published_description,published_noindex) VALUES(?,?,?,?,?,?,?)`);
  for(const s of doc.searchSettings)seo.run(s.sku,s.draft_title,s.draft_description,s.draft_noindex,s.published_title,s.published_description,s.published_noindex);
  if(doc.onHand.some(s=>s.units!==null)){
   // A non-owner placeholder is only used to satisfy stock provenance in the scratch copy.
   db.prepare("INSERT INTO operators(name,role) VALUES(?,'staff')").run(stockActor);
   const stock=db.prepare(`INSERT INTO stock_movements(sku,revision,kind,delta,balance,reason,actor)
     VALUES(?,1,'opening',?,?,'Rehearsal opening count',?)`);
   for(const s of doc.onHand)if(s.units!==null)stock.run(s.sku,s.units,s.units,stockActor);
  }
 });
}

export function withScratchCatalogue(doc,work){
 const workingListings=new Set(doc.workingVariants.map(v=>v.listing_id));
 const publicListings=new Set(doc.publishedVariants.map(v=>v.listing_id));
 if(doc.listings.some(l=>!workingListings.has(l.id)))throw Error('A listing is missing its working variants.');
 if(doc.listings.some(l=>l.status==='active'&&!publicListings.has(l.id)))throw Error('An active listing is missing its published variants.');
 const scratch=openDatabase(':memory:');
 try{
  try{rebuild(scratch,doc)}catch{
   throw Error('The backup could not be rebuilt in a scratch database. Check variant positions or record constraints.');
  }
  return work(scratch);
 }finally{scratch.close()}
}

export function verifyScratchCatalogue(scratch,doc){
 if(scratch.prepare('PRAGMA quick_check').all().some(r=>r.quick_check!=='ok')||
    scratch.prepare('PRAGMA foreign_key_check').all().length){
  throw Error('The scratch database failed an integrity check.');
 }
 const restored=JSON.parse(JSON.stringify(catalogueSnapshot(scratch,Date.parse(doc.generatedAt))));
 for(const [section,key] of Object.entries(rowKey)){
  if(!isDeepStrictEqual(restored[section],doc[section].toSorted(comparer(key)))){
   throw Error('The rebuilt '+section+' did not match the backup.');
  }
 }
}

export function rehearseCatalogueRecovery(raw){
 const summary=checkCatalogueBackup(raw);
 const doc=JSON.parse(raw);
 return withScratchCatalogue(doc,scratch=>{
  verifyScratchCatalogue(scratch,doc);
  return {
   backupTimeUtc:summary.generatedAt,listings:summary.listingCount,workingVariants:summary.variantCount,
   publishedVariants:summary.publishedCount,trackedStockCounts:summary.trackedCount,
   recoveryScope:'in-memory catalogue only',storeChanged:false
  };
 });
}
