import {validateCatalogueDocument} from './catalogue-backup-format.mjs';

export const maxRecoveredCopyBytes=32*1024*1024;
export const maxOperationsBytes=8*1024*1024;
export const maxOperationsRows=5000;
export const operationsVersion=1;
export const operationsFormat='hari-house-demo-operations-backup';

// Explicit columns are part of the versioned format. Never export arbitrary
// tables, new columns, checkout retry keys, account secrets or cached links.
export const operationsSections=Object.freeze([
 ['orders','id,currency,subtotal_minor,created_at','created_at,id'],
 ['order_items','order_id,product_id,name,quantity,unit_minor','order_id,product_id'],
 ['demo_order_delivery','order_id,shipping_minor,rules_version,synthetic_pin','order_id'],
 ['demo_order_cod','order_id','order_id'],
 ['order_progress','order_id,state,version','order_id'],
 ['order_progress_events','order_id,version,state,actor,note,at','order_id,version'],
 ['demo_order_cancellations','order_id,version,actor,reason,at','order_id'],
 ['buyer_cancel_requests','order_id,status,requested_at,decided_at,actor','order_id'],
 ['stock_movements','sku,revision,kind,delta,balance,reason,actor,batch,at','sku,revision'],
 ['demo_stock_consumptions','order_id,sku,stock_revision,units,at','order_id,sku'],
 ['sku_reorder_levels','sku,units,revision','sku'],
 ['support_cases','id,order_id,sku,reason,quantity,message,state,version,created_at','id'],
 ['support_events','case_id,version,state,actor,reply,internal_note,created_at','case_id,version'],
 ['demo_return_reviews','case_id,order_id,sku,quantity,unit_minor,amount_minor,state,proposed_by,proposed_note,proposed_at,reviewed_by,decision_note,decided_at,coupon_deduction_minor','case_id'],
 ['demo_coupons','code,revision,label,kind,value,min_minor,starts_ms,ends_ms,usage_limit,included_skus,excluded_skus,enabled','code'],
 ['demo_coupon_uses','order_id,code,discount_minor,redeemed_at','order_id'],
 ['demo_coupon_allocations','order_id,sku,discount_minor','order_id,sku'],
 ['delivery_rules','id,version,published_version,draft,published','id'],
 ['demo_payment_settings','id,revision,cod','id'],
 ['checkout_otp_settings','id,revision,enabled,scope','id'],
 ['demo_message_templates','event,revision,subject,body','event'],
 ['storefront_content','id,version,published_version,draft,published','id'],
 ['storefront_history','version,snapshot,actor,at','version'],
 ['help_content','id,version,published_version,draft,published','id'],
 ['store_policies','slug,version,draft,published,published_at','slug'],
 ['growing_guides','slug,version,draft,published,published_at','slug'],
 ['sitemap_state','id,version,enabled,products,guides','id'],
].map(row=>Object.freeze(row)));

const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const exact=(row,keys)=>record(row)&&Object.keys(row).length===keys.length&&keys.every(key=>Object.hasOwn(row,key));
const scalar=value=>value===null||typeof value==='string'||Number.isSafeInteger(value);
const keyOf=(row,fields)=>JSON.stringify(fields.map(field=>row[field]));
const orderId=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const quantity=n=>Number.isSafeInteger(n)&&n>=1&&n<=99;
const money=n=>Number.isSafeInteger(n)&&n>=0;

export function parseOperationsBackup(text){
 if(typeof text!=='string'||new TextEncoder().encode(text).length>maxOperationsBytes)
  throw Error('Choose an operations backup no larger than 8 MiB.');
 let doc;
 try{doc=JSON.parse(text)}catch{throw Error('That file is not readable JSON.')}
 if(!record(doc)||doc.format!==operationsFormat)throw Error('This is not a Hari House operations backup.');
 if(doc.version!==operationsVersion)throw Error('This operations backup version is not supported.');
 if(!exact(doc,['format','version','demo','generatedAt','catalogue','operations'])||doc.demo!==true)
  throw Error('The operations backup header is invalid.');
 const catalogue=validateCatalogueDocument(doc.catalogue);
 if(catalogue.generatedAt!==doc.generatedAt)throw Error('Catalogue and operations backup times do not match.');
 const data=doc.operations;
 if(!exact(data,operationsSections.map(([table])=>table)))throw Error('The operations backup has missing or unexpected sections.');
 const indexes=new Map();
 for(const [table,columns,orderBy] of operationsSections){
  const fields=columns.split(','),primary=(table==='orders'?'id':orderBy).split(','),rows=data[table],index=new Set();
  if(!Array.isArray(rows)||rows.length>maxOperationsRows)throw Error('Check the size and structure of '+table+'.');
  for(const row of rows){
   if(!exact(row,fields)||!fields.every(field=>scalar(row[field]))||primary.some(field=>row[field]===null||row[field]===''))
    throw Error('The '+table+' section has an invalid record.');
   const key=keyOf(row,primary);
   if(index.has(key))throw Error('The '+table+' section has a duplicate record.');
   index.add(key);
  }
  indexes.set(table,index);
 }
 const skus=new Set(catalogue.skus),orders=new Map();
 for(const order of data.orders){
  if(!orderId(order.id)||order.currency!=='INR'||!money(order.subtotal_minor))
   throw Error('Check the saved order IDs, amounts and currency.');
  orders.set(order.id,0);
 }
 for(const line of data.order_items){
  if(!orders.has(line.order_id)||!skus.has(line.product_id)||!quantity(line.quantity)||!money(line.unit_minor))
   throw Error('An order item does not match its order or catalogue SKU, or has an invalid amount.');
  orders.set(line.order_id,orders.get(line.order_id)+1);
 }
 if([...orders.values()].some(count=>!count))throw Error('A saved order is missing its items.');
 for(const [name,columns] of operationsSections){
  if(name!=='order_items'&&columns.split(',').includes('order_id')&&data[name].some(row=>!orders.has(row.order_id)))
   throw Error('A record in '+name+' references an order missing from the backup.');
 }
 if([...data.stock_movements,...data.sku_reorder_levels].some(row=>!skus.has(row.sku)))
  throw Error('A stock record references a SKU missing from the catalogue.');
 const consumptions=data.demo_stock_consumptions;
 if(consumptions.some(row=>!quantity(row.units)||!indexes.get('stock_movements').has(JSON.stringify([row.sku,row.stock_revision]))||
   !indexes.get('order_items').has(JSON.stringify([row.order_id,row.sku]))))
  throw Error('A stock deduction does not match its order item and stock movement.');
 if(data.support_cases.some(row=>!indexes.get('order_items').has(JSON.stringify([row.order_id,row.sku])))||
   [...data.support_events,...data.demo_return_reviews].some(row=>!indexes.get('support_cases').has(JSON.stringify([row.case_id]))))
  throw Error('A support or return record has a broken link in the backup.');
 if(data.demo_coupon_uses.some(row=>!indexes.get('demo_coupons').has(JSON.stringify([row.code])))||
   data.demo_coupon_allocations.some(row=>!indexes.get('demo_coupon_uses').has(JSON.stringify([row.order_id]))||
   !indexes.get('order_items').has(JSON.stringify([row.order_id,row.sku]))))
  throw Error('A coupon record has a broken link in the backup.');
 const summary={generatedAt:doc.generatedAt,listings:catalogue.listingCount,variants:catalogue.variantCount,
  orders:orders.size,orderItems:data.order_items.length,stockMovements:data.stock_movements.length,
  supportCases:data.support_cases.length,returns:data.demo_return_reviews.length};
 return {doc,summary};
}

export const checkOperationsBackup=text=>parseOperationsBackup(text).summary;
