import {audit,fail,transaction} from './catalogue.mjs';
import {catalogueSnapshot} from './catalogue-backup.mjs';
import {recentOwnerAuth} from './staff-access.mjs';
import {escapeHtml as h} from '../public/html.mjs';

export const maxOperationsBytes=8*1024*1024;
const maxRows=5000,version=1;
const format='hari-house-demo-operations-backup';
const large=()=>fail(413,'The demo operations backup exceeds the file or row limit. No partial backup was downloaded.');

// Explicit columns are part of the versioned format. Never export arbitrary
// tables, new columns, checkout retry keys, account secrets or cached links.
const sections=[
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
];

function owner(user){
 if(user.role!=='owner')throw fail(403,'Only the owner can download an operations backup.');
}

export function operationsBackupPanel(db,user,hash){
 owner(user);
 return `<p><a href="/admin/catalogue-backup">Back to catalogue and photo backups</a></p>
 <p>Save a private copy of demo catalogue records, orders, stock history, cancellation requests, support and return records, and store settings such as delivery rules and storefront content.</p>
 <p>It may contain internal notes and operator names. Keep it offline and out of GitHub. It excludes photo files, account credentials, tracking links, checkout holds, retry keys, OTPs and integration settings.</p>
 <p>Limit: 8 MiB and 5,000 records per operations section. This is a download only. It cannot restore the store.</p>
 ${recentOwnerAuth(db,user,hash)?`<form method="post"><input name="csrf" type="hidden" value="${h(user.csrf)}"><button>Download operations backup</button></form>`:
 '<p><a href="/admin/login">Sign in again as owner</a>, then return here within five minutes to download.</p>'}`;
}

export function exportOperationsBackup(db,user,hash,now){
 owner(user);
 return transaction(db,()=>{
  if(!recentOwnerAuth(db,user,hash))throw fail(403,'Sign in again as owner before downloading.');
  const catalogue=catalogueSnapshot(db,now),generatedAt=catalogue.generatedAt;
  const chunks=[];
  let bytes=0;
  function add(text){
   bytes+=Buffer.byteLength(text);
   if(bytes>maxOperationsBytes)throw large();
   chunks.push(text);
  }
  // Row-by-row encoding bounds memory even when a section is too large.
  add(JSON.stringify({format,version,demo:true,generatedAt}).slice(0,-1));
  add(',"catalogue":');add(JSON.stringify(catalogue));
  add(',"operations":{');
  sections.forEach(([table,columns,order],i)=>{
   add((i?',':'')+JSON.stringify(table)+':[');
   const stmt=db.prepare(`SELECT ${columns} FROM ${table} ORDER BY ${order} LIMIT ${maxRows+1}`);
   let count=0;
   for(const row of stmt.iterate()){
    if(++count>maxRows)throw large();
    add((count>1?',':'')+JSON.stringify(row));
   }
   add(']');
  });
  add('}}\n');
  audit(db,user.name,'operations-backup-download','operations-backup',version);
  return {filename:'hari-house-demo-operations-'+generatedAt.slice(0,10)+'.json',content:chunks.join(''),bytes};
 });
}
