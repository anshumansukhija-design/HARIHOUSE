import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {fail,maxPublishBatch,maxUpdatePublishBatch,publishDraftBatch} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';

const draftBase='/admin/publish-drafts';
export const listingUpdatesPath='/admin/publish-updates';
const ttl=10*60*1000,key=randomBytes(32);
const csrf=u=>`<input type="hidden" name="csrf" value="${h(u.csrf)}">`;
const rupee=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'});
function owner(user){if(user.role!=='owner')throw fail(403,'Only the owner can publish draft listings.');}

export function draftPublicationPanel(db,req,user,updates=false){
 owner(user);
 const base=updates?listingUpdatesPath:draftBase,pageSize=updates?maxUpdatePublishBatch:maxPublishBatch;
 const state=updates?"l.status='active' AND l.published_version IS NOT NULL":"l.status='draft'";
 const params=new URL(req.url,'http://localhost').searchParams;
 const raw=params.get('page')??'1',q=(params.get('q')??'').trim();
 if(q.length>100||/[\x00-\x1f\x7f]/.test(q))throw fail(422,'Search with up to 100 characters.');
 const pageLink=n=>base+'?'+h(new URLSearchParams({q,page:String(n)}).toString());
 if(!/^[1-9]\d{0,4}$/.test(raw))throw fail(422,'Choose a valid page.');
 const page=Number(raw);
 const rows=db.prepare(`SELECT l.id,l.type,
   coalesce((SELECT p.name FROM products p WHERE p.listing_id=l.id ORDER BY p.rowid LIMIT 1),l.id) AS name
   FROM listings l WHERE ${state} AND l.retired=0
   AND (?='' OR instr(l.id,lower(?))>0 OR EXISTS(SELECT 1 FROM products p WHERE p.listing_id=l.id
       AND (instr(p.id,lower(?))>0 OR instr(lower(p.name),lower(?))>0)))
   ORDER BY l.id LIMIT ? OFFSET ?`).all(q,q,q,q,pageSize+1,(page-1)*pageSize);
 const visible=rows.slice(0,pageSize);
 return `<p>${updates?`Select up to ${pageSize} existing listings with saved edits. The current versions stay visible until you review and publish the batch.`:`Select up to ${pageSize} unpublished listings on this page. Retired listings are excluded.`}</p>
 <p><a href="${updates?draftBase:listingUpdatesPath}">${updates?'Publish new listings instead':'Review edits to published listings'}</a></p>
 <form method="get"><label>Search by listing, SKU or product name<input name="q" type="search" maxlength="100" value="${h(q)}"></label><button>Search drafts</button></form>
 ${q?`<p><a href="${base}">Clear search</a></p>`:''}
 ${rows.length?`<form method="post" action="${base}/preview">${csrf(user)}
 ${visible.map(r=>`<input type="hidden" name="draft" value="${h(r.id)}">`).join('')}
 <button>Review all ${visible.length} listings on this page</button></form>
 <form method="post" action="${base}/preview">${csrf(user)}
 <fieldset><legend>${updates?'Published listings with edits':'Private draft listings'}</legend>
 ${visible.map(r=>`<div class="publish-draft-row"><label><input type="checkbox" name="draft" value="${h(r.id)}"> ${h(r.name)} (${h(r.id)})</label>
 <a href="/admin/listing/${h(r.id)}">Edit ${h(r.id)}</a></div>`).join('')}
 </fieldset><button>Review selected drafts</button></form>`:'<p>No eligible drafts on this page.</p>'}
 <nav aria-label="Draft pages">${page>1?`<a href="${pageLink(page-1)}">Previous page</a> · `:''}Page ${page}
 ${rows.length>pageSize?` · <a href="${pageLink(page+1)}">Next page</a>`:''}</nav>`;
}

const sign=(user,selections,expires,updates)=>createHmac('sha256',key).update(JSON.stringify([user.name,user.csrf,selections,expires,updates])).digest('hex');
const weight=value=>value==null?'Not set':value+' g';
const ruleName=r=>r?r.title+' · '+r.window_minutes+' min · revision '+r.revision+(r.notes?' · '+r.notes:''):'Store-wide condition';
function updatePreview(row){
 return `<li><strong>${h(row.id)}</strong> · Draft revision ${row.version}<ul>
 ${row.careChanged?'<li>Listing care notes changed.</li>':''}
 ${row.profileChanged?'<li>Structured growing requirements changed.</li>':''}
 ${row.compared.map(({draft:v,previous:p,beforeRule,afterRule,photoChanged,searchChanged})=>{
  const fields=[
   ['Name',p?.name,v.name],['Category',p?.category,v.category],['Pack details',p?.details,v.details],
   ['Price',p&&rupee.format(p.price_minor/100),rupee.format(v.price_minor/100)],
   ['Shipping class',p?.shipping,v.shipping],['Parcel weight',weight(p?.parcel_g),weight(v.parcel_g)],
   ['Cancellation condition',ruleName(beforeRule),ruleName(afterRule)]
  ];
  const changes=fields.filter(([,before,after])=>p?before!==after:after!==undefined);
  return `<li><strong>${h(v.name)}</strong> · SKU ${h(v.id)}${p?'':' · New variant'}
   <p><a href="/admin/preview/${h(v.id)}">Open full draft preview</a>${p?` · <a href="/products/${h(v.id)}">See current storefront</a>`:''}</p>
   <ul>${changes.map(([label,before,after])=>`<li>${h(label)}: ${p?`<strong>${h(before??'Not set')}</strong> → `:''}<strong>${h(after??'Not set')}</strong></li>`).join('')}
   ${photoChanged?'<li>Photo or photo description changed.</li>':''}
   ${searchChanged?'<li>Search settings changed.</li>':''}
   ${p&&!changes.length&&!photoChanged&&!searchChanged?'<li>No variant-specific differences in this summary.</li>':''}</ul></li>`;
 }).join('')}</ul></li>`;
}
export function previewDraftPublication(db,user,form,now,updates=false){
 owner(user);
 const base=updates?listingUpdatesPath:draftBase;
 const rows=publishDraftBatch(db,user,form.getAll('draft').map(id=>({id})),{preview:true,updates});
 const selection=rows.map(r=>r.id+':'+r.version+(updates?':'+r.stamp:''));
 const expiry=now+ttl;
 return `<p>You are reviewing ${rows.length} listing(s). Nothing has been published.</p>
 <p>${updates?'Publishing applies all saved edits to each selected listing, including any new variants. Use the full draft preview to check content changes.':'Publishing makes every variant shown below visible in the demo storefront.'} This does not deploy the site or enable live sales.</p>
 <ol>${rows.map(r=>updates?updatePreview(r):`<li><strong>${h(r.id)}</strong> · Revision ${r.version}<ul>${r.variants.map(v=>
  `<li><a href="/admin/preview/${h(v.id)}">${h(v.name)}</a> · SKU ${h(v.id)} · ${rupee.format(v.price_minor/100)}</li>`).join('')}</ul></li>`).join('')}</ol>
 <form method="post" action="${base}/confirm">${csrf(user)}
 ${selection.map(item=>`<input type="hidden" name="selection" value="${h(item)}">`).join('')}
 <input type="hidden" name="expiry" value="${expiry}">
 <input type="hidden" name="signature" value="${sign(user,selection,expiry,updates)}">
 <label class="publish-confirm"><input type="checkbox" name="confirm" required> ${updates?'Publish all reviewed edits to the demo storefront':'Publish all listed variants to the demo storefront'}</label>
 <button>Publish reviewed drafts</button></form>
 <p><a href="${base}">Go back without publishing</a></p>`;
}

export function confirmDraftPublication(db,user,form,now,updates=false){
 owner(user);
 const base=updates?listingUpdatesPath:draftBase;
 if(form.get('confirm')!=='on')throw fail(422,'Confirm that the reviewed variants may become visible.');
 const selection=form.getAll('selection'),expiry=form.get('expiry'),signature=form.get('signature');
 if(!/^\d{1,16}$/.test(expiry??'')||!/^[a-f0-9]{64}$/.test(signature??'')||
    !Number.isSafeInteger(Number(expiry))||Number(expiry)<=now||Number(expiry)>now+ttl||
    !timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(sign(user,selection,Number(expiry),updates),'hex')))
  throw fail(409,'Review this exact selection again before publishing.');
 const rows=publishDraftBatch(db,user,selection.map(token=>{
  const [id,version,stamp]=token.split(':');
  return {id,version:Number(version),stamp};
 }),{updates});
 return `<p>Published ${rows.length} listing(s) in the demo storefront.</p>
 <ul>${rows.flatMap(r=>r.variants).map(v=>`<li><a href="/products/${h(v.id)}">${h(v.name)}</a></li>`).join('')}</ul>
 <p><a href="${base}">Review more drafts</a> · <a href="/admin/inventory?view=opening">Find SKUs needing an opening count</a></p>`;
}
