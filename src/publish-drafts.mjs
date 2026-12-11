import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {fail,maxPublishBatch,publishDraftBatch} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';

const base='/admin/publish-drafts',pageSize=30,ttl=10*60*1000,key=randomBytes(32);
const csrf=u=>`<input type="hidden" name="csrf" value="${h(u.csrf)}">`;
const rupee=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'});
function owner(user){if(user.role!=='owner')throw fail(403,'Only the owner can publish draft listings.');}

export function draftPublicationPanel(db,req,user){
 owner(user);
 const raw=new URL(req.url,'http://localhost').searchParams.get('page')??'1';
 if(!/^[1-9]\d{0,4}$/.test(raw))throw fail(422,'Choose a valid page.');
 const page=Number(raw);
 const rows=db.prepare(`SELECT l.id,l.type,
   coalesce((SELECT p.name FROM products p WHERE p.listing_id=l.id ORDER BY p.rowid LIMIT 1),l.id) AS name
   FROM listings l WHERE l.status='draft' AND l.retired=0 ORDER BY l.id LIMIT ? OFFSET ?`).all(pageSize+1,(page-1)*pageSize);
 return `<p>Select up to ${maxPublishBatch} unpublished listings on this page. Retired listings and edits to products already public are managed individually.</p>
 ${rows.length?`<form method="post" action="${base}/preview">${csrf(user)}
 <fieldset><legend>Private draft listings</legend>
 ${rows.slice(0,pageSize).map(r=>`<div class="publish-draft-row"><label><input type="checkbox" name="draft" value="${h(r.id)}"> ${h(r.name)} (${h(r.id)})</label>
 <a href="/admin/listing/${h(r.id)}">Edit ${h(r.id)}</a></div>`).join('')}
 </fieldset><button>Review selected drafts</button></form>`:'<p>No eligible drafts on this page.</p>'}
 <nav aria-label="Draft pages">${page>1?`<a href="${base}?page=${page-1}">Previous page</a> · `:''}Page ${page}
 ${rows.length>pageSize?` · <a href="${base}?page=${page+1}">Next page</a>`:''}</nav>`;
}

const sign=(user,selections,expires)=>createHmac('sha256',key).update(JSON.stringify([user.name,user.csrf,selections,expires])).digest('hex');
export function previewDraftPublication(db,user,form,now){
 owner(user);
 const rows=publishDraftBatch(db,user,form.getAll('draft').map(id=>({id})),{preview:true});
 const selection=rows.map(r=>r.id+':'+r.version);
 const expiry=now+ttl;
 return `<p>You are reviewing ${rows.length} listing(s). Nothing has been published.</p>
 <p>Publishing makes every variant shown below visible in the demo storefront. This does not deploy the site or enable live sales.</p>
 <ul>${rows.map(r=>`<li><strong>${h(r.id)}</strong> · Revision ${r.version}<ul>${r.variants.map(v=>
  `<li><a href="/admin/preview/${h(v.id)}">${h(v.name)}</a> · ${rupee.format(v.price_minor/100)}</li>`).join('')}</ul></li>`).join('')}</ul>
 <form method="post" action="${base}/confirm">${csrf(user)}
 ${selection.map(item=>`<input type="hidden" name="selection" value="${h(item)}">`).join('')}
 <input type="hidden" name="expiry" value="${expiry}">
 <input type="hidden" name="signature" value="${sign(user,selection,expiry)}">
 <label class="publish-confirm"><input type="checkbox" name="confirm" required> Publish all listed variants to the demo storefront</label>
 <button>Publish reviewed drafts</button></form>
 <p><a href="${base}">Go back without publishing</a></p>`;
}

export function confirmDraftPublication(db,user,form,now){
 owner(user);
 if(form.get('confirm')!=='on')throw fail(422,'Confirm that the reviewed variants may become visible.');
 const selection=form.getAll('selection'),expiry=form.get('expiry'),signature=form.get('signature');
 if(!/^\d{1,16}$/.test(expiry??'')||!/^[a-f0-9]{64}$/.test(signature??'')||
    !Number.isSafeInteger(Number(expiry))||Number(expiry)<=now||Number(expiry)>now+ttl||
    !timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(sign(user,selection,Number(expiry)),'hex')))
  throw fail(409,'Review this exact selection again before publishing.');
 const rows=publishDraftBatch(db,user,selection.map(token=>{
  const [id,version]=token.split(':');
  return {id,version:Number(version)};
 }));
 return `<p>Published ${rows.length} listing(s) in the demo storefront.</p>
 <ul>${rows.flatMap(r=>r.variants).map(v=>`<li><a href="/products/${h(v.id)}">${h(v.name)}</a></li>`).join('')}</ul>
 <p><a href="${base}">Review more drafts</a></p>`;
}
