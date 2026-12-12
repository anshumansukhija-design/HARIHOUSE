import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {fail} from './catalogue.mjs';
import {recordOpeningBatch} from './inventory.mjs';
import {escapeHtml as h} from '../public/html.mjs';

export const openingBatchPath='/admin/inventory/batch/opening';
const max=15, reviewMs=10*60_000, key=randomBytes(32);
const validSku=/^[a-z][a-z0-9-]{0,39}$/;
const count=/^(?:0|[1-9][0-9]{0,9})$/;
const back='<p><a href="/admin/inventory?view=opening">Back to Needs opening count</a></p>';
const list=rows=>'<ul>'+rows.map(r=>`<li><strong>${h(r.name)}</strong> · SKU ${h(r.sku)} · ${r.quantity} unit(s)</li>`).join('')+'</ul>';
const hidden=(name,value)=>`<input type="hidden" name="${name}" value="${h(value)}">`;
const eligible=`FROM public_variants v JOIN listings l ON l.id=v.listing_id
 WHERE NOT EXISTS(SELECT 1 FROM stock_movements m WHERE m.sku=v.id)`;

function owner(user){if(user.role!=='owner')throw fail(403,'Only the owner can record opening counts.');}
function sign(user,payload){return createHmac('sha256',key).update(user.csrf).update('.').update(payload).digest();}
function makeReview(user,rows,reason,now){
 const payload=Buffer.from(JSON.stringify({rows:rows.map(({sku,quantity,version})=>({sku,quantity,version})),reason,until:now+reviewMs})).toString('base64url');
 return payload+'.'+sign(user,payload).toString('hex');
}
function readReview(user,value,now){
 const match=/^([A-Za-z0-9_-]{1,4096})\.([a-f0-9]{64})$/.exec(value??'');
 if(!match||!timingSafeEqual(sign(user,match[1]),Buffer.from(match[2],'hex')))throw fail(409,'Review the opening counts before saving.');
 const data=JSON.parse(Buffer.from(match[1],'base64url').toString('utf8'));
 if(now>=data.until)throw fail(409,'The stock review has expired. Review the counts again.');
 return data;
}
function resolve(db,rows){
 if(!rows.length||rows.length>max||new Set(rows.map(r=>r.sku)).size!==rows.length)throw fail(422,'Enter counts for 1 to 15 different SKUs.');
 const lookup=db.prepare('SELECT v.name,l.version '+eligible+' AND v.id=?');
 return rows.map(({sku,quantity,version})=>{
  if(!validSku.test(sku)||!Number.isInteger(quantity)||quantity<0||quantity>1000000000)
   throw fail(422,'Enter a whole-unit count between 0 and 1,000,000,000.');
  const row=lookup.get(sku);
  if(!row||(version!==undefined&&row.version!==version))
   throw fail(409,'A selected SKU changed, is no longer published, or already has a count. No counts were saved.');
  return {sku,quantity,version:row.version,name:row.name};
 });
}
export function openingBatchPage(db,req,user){
 owner(user);
 const raw=new URL(req.url,'http://localhost').searchParams.get('page')??'1';
 if(!/^[1-9][0-9]{0,4}$/.test(raw))throw fail(422,'Choose a valid inventory page.');
 const page=Number(raw),rows=db.prepare('SELECT v.id,v.name,l.version '+eligible+' ORDER BY v.name,v.id LIMIT ? OFFSET ?').all(max+1,(page-1)*max);
 return back+`<p>Enter counts for up to 15 published SKUs. Leave a field blank to skip it. Enter 0 only if you counted zero units.</p>
 ${rows.length?`<form method="post">${hidden('csrf',user.csrf)}<fieldset><legend>Opening counts</legend>
 ${rows.slice(0,max).map(r=>`<label>${h(r.name)} (${h(r.id)}) <input type="number" inputmode="numeric" name="qty:${h(r.id)}:${r.version}" min="0" max="1000000000" step="1"></label>`).join('')}
 </fieldset><label>Reason for these counts<input name="reason" required maxlength="240"></label>
 <button name="action" value="review">Review opening counts</button></form>`:'<p>No published SKUs without a count on this page.</p>'}
 <nav aria-label="Opening count pages">${page>1?`<a href="?page=${page-1}">Previous page</a> · `:''}Page ${page}
 ${rows.length>max?` · <a href="?page=${page+1}">Next page</a>`:''}</nav>`;
}
export function openingBatchAction(db,user,form,now){
 owner(user);
 if(form.get('action')==='review'){
  const reason=(form.get('reason')??'').trim();
  if(!reason||reason.length>240||/[\x00-\x1f\x7f]/.test(reason))throw fail(422,'Enter a short reason without control characters.');
  const proposed=[];
  for(const [field,raw] of form)if(field.startsWith('qty:')&&raw!==''){
   const parts=field.split(':');
   if(parts.length!==3||!/^[1-9][0-9]{0,14}$/.test(parts[2])||!count.test(raw))throw fail(422,'Check each opening count.');
   proposed.push({sku:parts[1],quantity:Number(raw),version:Number(parts[2])});
  }
  const rows=resolve(db,proposed);
  return {html:`<p>No stock counts have been saved. Review the units and reason below.</p>${list(rows)}
   <p>Reason: ${h(reason)}</p><form method="post" action="${openingBatchPath}">${hidden('csrf',user.csrf)}
   ${hidden('review',makeReview(user,rows,reason,now))}
   <label class="policy-confirm"><input type="checkbox" name="reviewed" required> I checked these opening counts.</label>
   <button name="action" value="confirm">Save opening counts</button></form>
   <p><a href="${openingBatchPath}">Start a new stock review</a></p>`};
 }
 if(form.get('action')!=='confirm'||form.get('reviewed')!=='on')throw fail(422,'Confirm that you checked the opening counts.');
 const {rows,reason}=readReview(user,form.get('review'),now);
 let resolved;
 recordOpeningBatch(db,user,rows,reason,()=>{resolved=resolve(db,rows);});
 return {saved:true,html:`<p><strong>Saved ${rows.length} opening stock count(s).</strong> Existing balances were not changed.</p>
  ${list(resolved)}<p><a href="${openingBatchPath}">Enter another batch</a></p>${back}`};
}
