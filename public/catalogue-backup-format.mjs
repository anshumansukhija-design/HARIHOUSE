import {lightOptions,validPlantingSpace} from './catalogue-browse.mjs';

export const BACKUP_FORMAT='hari-house-catalogue-backup';
export const BACKUP_VERSION=1;
export const MAX_BACKUP_ROWS=3000;
export const MAX_BACKUP_BYTES=4*1024*1024;

const isRecord=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const whole=(value,min=0,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(value)&&value>=min&&value<=max;
const str=(value,max)=>typeof value==='string'&&value.length<=max;
const nullable=(value,rule)=>value===null||rule(value);
const flag=value=>value===0||value===1;
const sku=value=>typeof value==='string'&&/^[a-z][a-z0-9-]{0,39}$/.test(value)&&!Object.hasOwn(Object.prototype,value);
const types=new Set(['sapling','seeds','pots','supplies','soil','tools','kit']);
const shipping=new Set(['standard','fragile','live-plant','bulky']);
const sections=['listings','workingVariants','publishedVariants','growingRequirements','searchSettings','onHand'];

function checkRows(doc,name,key,isValid){
 const index=new Map();
 for(const [i,row] of doc[name].entries()){
  if(!isRecord(row)||!sku(row[key])||!isValid(row))throw Error('Check '+name+' row '+(i+1)+'.');
  if(index.has(row[key]))throw Error('The '+name+' section contains a duplicate ID.');
  index.set(row[key],row);
 }
 return index;
}
function validVariant(row,published){
 return sku(row.listing_id)&&str(row.name,100)&&Boolean(row.name.trim())&&str(row.category,40)&&str(row.details,303)&&
   whole(row.price_minor,0,100000000)&&str(row.art,40)&&str(row.tone,40)&&str(row.ink,40)&&
   nullable(row.parcel_g,n=>whole(n,1,1000000))&&whole(row.position,1)&&
   (shipping.has(row.shipping)||published&&row.shipping===null)&&(!published||str(row.care,400));
}
const care=profile=>isRecord(profile)&&typeof profile.light==='string'&&Object.hasOwn(lightOptions,profile.light)&&
  ['water','placement','space'].every(key=>str(profile[key],180))&&
 (!Object.hasOwn(profile,'spaces')||Array.isArray(profile.spaces)&&profile.spaces.length<=3&&new Set(profile.spaces).size===profile.spaces.length&&profile.spaces.every(validPlantingSpace));

export function checkCatalogueBackup(raw){
 if(typeof raw!=='string'||new TextEncoder().encode(raw).length>MAX_BACKUP_BYTES)throw Error('Choose a catalogue JSON backup no larger than 4 MB.');
 let doc;
 try{doc=JSON.parse(raw)}catch{throw Error('That file is not readable JSON.')}
 return validateCatalogueDocument(doc);
}

export function validateCatalogueDocument(doc){
 if(!isRecord(doc)||doc.format!==BACKUP_FORMAT)throw Error('This is not a Hari House catalogue backup.');
 if(doc.version!==BACKUP_VERSION)throw Error('This backup version is not supported by this checker.');
 if(doc.currency!=='INR'||doc.demo!==true||typeof doc.generatedAt!=='string'||
  !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(doc.generatedAt)||!Number.isFinite(Date.parse(doc.generatedAt))||new Date(doc.generatedAt).toISOString()!==doc.generatedAt)
  throw Error('Backup header is missing or invalid.');
 for(const name of sections){
  if(!Array.isArray(doc[name])||doc[name].length>MAX_BACKUP_ROWS)throw Error('Check the '+name+' section and its size.');
 }
 const listings=checkRows(doc,'listings','id',r=>types.has(r.type)&&['active','draft'].includes(r.status)&&str(r.care,400)&&
   whole(r.version,1)&&nullable(r.published_version,v=>whole(v,1,r.version))&&flag(r.retired)&&(!r.retired||r.status==='draft'));
 const working=checkRows(doc,'workingVariants','id',r=>validVariant(r,false)&&listings.has(r.listing_id));
 const published=checkRows(doc,'publishedVariants','id',r=>validVariant(r,true)&&
   working.get(r.id)?.listing_id===r.listing_id&&listings.get(r.listing_id)?.status==='active');
 const careProfiles=checkRows(doc,'growingRequirements','listingId',r=>listings.has(r.listingId)&&care(r.draft)&&nullable(r.published,care));
 const search=checkRows(doc,'searchSettings','sku',r=>working.has(r.sku)&&str(r.draft_title,70)&&str(r.draft_description,160)&&
   flag(r.draft_noindex)&&nullable(r.published_title,v=>str(v,70))&&nullable(r.published_description,v=>str(v,160))&&nullable(r.published_noindex,flag));
 const stock=checkRows(doc,'onHand','sku',r=>working.has(r.sku)&&nullable(r.units,n=>whole(n,0,1000000000)));
 if(stock.size!==working.size)throw Error('A working variant is missing its stock count entry.');
 return {
  generatedAt:doc.generatedAt,listingCount:listings.size,variantCount:working.size,publishedCount:published.size,
  retiredCount:doc.listings.filter(row=>row.retired===1).length,trackedCount:doc.onHand.filter(row=>row.units!==null).length,
  careCount:careProfiles.size,searchCount:search.size,skus:[...working.keys()]
 };
}

export function compareBackupSkus(backupSkus,currentSkus){
 const backup=new Set(backupSkus), current=new Set(currentSkus);
 return {onlyInBackup:[...backup].filter(id=>!current.has(id)).sort(),onlyInCurrent:[...current].filter(id=>!backup.has(id)).sort()};
}
