import {isDeepStrictEqual} from 'node:util';
import {randomUUID} from 'node:crypto';
import {transaction} from './catalogue.mjs';
import {withScratchCatalogue,verifyScratchCatalogue} from './catalogue-recovery.mjs';
import {operationsSections,parseOperationsBackup} from '../public/operations-backup-format.mjs';

const actorFields=new Set(['actor','proposed_by','reviewed_by']);
const singleton=new Set(['delivery_rules','demo_payment_settings','checkout_otp_settings','storefront_content','help_content','sitemap_state']);
const sortedRows=(rows,fields)=>rows.toSorted((a,b)=>{
 for(const field of fields){
  if(a[field]<b[field])return -1;
  if(a[field]>b[field])return 1;
 }
 return 0;
});
const rowObject=(row,fields)=>Object.fromEntries(fields.map(field=>[field,row[field]]));

function loadOperations(db,data){
 transaction(db,()=>{
  db.exec('PRAGMA defer_foreign_keys=ON');
  // Names are placeholders for record provenance, never restored login identities.
  const insertActor=db.prepare("INSERT OR IGNORE INTO operators(name,role) VALUES(?,'staff')");
  const lines=new Map();
  for(const row of data.order_items){
   if(!lines.has(row.order_id))lines.set(row.order_id,[]);
   lines.get(row.order_id).push({id:row.product_id,quantity:row.quantity});
  }
  for(const [name,columns] of operationsSections){
   const fields=columns.split(','),rows=data[name];
   if(singleton.has(name)&&(rows.length!==1||rows[0].id!==1))throw Error('Missing shop settings.');
   db.exec('DELETE FROM '+name);
   const extra=name==='orders'?['request_key','cart_json']:name==='support_cases'?['request_key']:name==='sitemap_state'?['dirty']:[];
   const keys=[...fields,...extra];
   const insert=db.prepare('INSERT INTO '+name+'('+keys.join(',')+') VALUES('+keys.map(()=>'?').join(',')+')');
   for(const row of rows){
    for(const actor of fields.filter(key=>actorFields.has(key)).map(key=>row[key])){
     if(actor===null)continue;
     if(typeof actor!=='string'||!/^[a-z][a-z0-9-]{0,31}$/.test(actor))throw Error('Invalid operator reference.');
     insertActor.run(actor);
    }
    const provided=fields.map(key=>row[key]);
    // Deliberately do not reconstruct secrets or previous retry values.
    if(name==='orders')provided.push(randomUUID(),JSON.stringify(lines.get(row.id)));
    if(name==='support_cases')provided.push(randomUUID());
    if(name==='sitemap_state')provided.push(1);
    insert.run(...provided);
   }
  }
 });
}

export function withRebuiltOperations(raw,work){
 const {doc,summary}=parseOperationsBackup(raw);
 return withScratchCatalogue(doc.catalogue,scratch=>{
  loadOperations(scratch,doc.operations);
  verifyScratchCatalogue(scratch,doc.catalogue);
  for(const [name,columns,orderBy] of operationsSections){
   const fields=columns.split(',');
   const read=scratch.prepare('SELECT '+columns+' FROM '+name).all().map(row=>rowObject(row,fields));
   const wanted=doc.operations[name].map(row=>rowObject(row,fields)),order=orderBy.split(',');
   if(!isDeepStrictEqual(sortedRows(read,order),sortedRows(wanted,order)))throw Error('Scratch records did not match.');
  }
  return work(scratch,summary);
 });
}

export function rehearseOperations(raw){
 return withRebuiltOperations(raw,(_scratch,summary)=>({...summary,recoveryScope:'in-memory demo operations',storeChanged:false}));
}
