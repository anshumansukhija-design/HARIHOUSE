import {careBatchEligibilitySql,careTemplates,fail,maxCareBatch,reviewCareBatch} from './catalogue.mjs';
import {makeReview,readReview} from './stock-review.mjs';
import {escapeHtml as h} from '../public/html.mjs';

import {lightOptions,plantingSpaces,publishedSpaces} from '../public/catalogue-browse.mjs';
export const careTemplatesPath='/admin/care-templates';
export const careBatchPath=careTemplatesPath+'/batch';
const fields={water:'Watering',placement:'Where to grow it',space:'Space when mature'};

function careFields(profile){
 return ` <label><span id="care-light-label">Light</span><select name="light" aria-labelledby="care-light-label">${Object.entries(lightOptions).map(([id,label])=>
 `<option value="${id}"${id===(profile?.light??'')?' selected':''}>${h(label)}</option>`).join('')}</select></label>
 ${Object.entries(fields).map(([id,label])=>`<label>${h(label)}<input name="${id}" maxlength="180" value="${h(profile?.[id]??'')}"></label>`).join('')}
 <fieldset><legend>Browse by planting space</legend><p>Select tags only after checking the item and its requirements. These tags are not a guarantee that an item fits every site.</p>
 ${Object.entries(plantingSpaces).map(([id,label])=>`<label><input type="checkbox" name="growing_space" value="${id}"${publishedSpaces(profile?.spaces).includes(id)?' checked':''}> ${h(label)}</label>`).join('')}
 </fieldset>`;
}
export function careEditor(listing,user,profile,templates=[],context=''){
 const hidden=`<input type="hidden" name="csrf" value="${h(user.csrf)}"><input type="hidden" name="version" value="${listing.version}">`;
 return `<section id="growing-requirements"><h2>Growing requirements</h2>
 <p>Shared by all variants. Changes only go live when the owner publishes this listing.</p>
 <p><a href="${careTemplatesPath}">Browse care templates</a>${user.role==='owner'&&profile?` · <a href="${careTemplatesPath}?from=${encodeURIComponent(listing.id)}#new-care-template">Save this draft as a template</a>`:''}</p>
 ${templates.length?`<form method="post" action="/admin/${h(listing.id)}/apply-care-template${h(context)}">${hidden}
 <label><span id="care-template-label">Care template</span><select name="template" aria-labelledby="care-template-label" required><option value="">Choose a template</option>
 ${templates.map(t=>`<option value="${t.id}:${t.version}">${h(t.name)}</option>`).join('')}</select></label>
 <p>Copies the template into this listing’s draft. You can adjust it for this plant. Review the planting tags before publishing.</p>
 ${profile?'<label class="policy-confirm"><input type="checkbox" name="replace" required> Replace the saved growing requirements draft.</label>':''}
 <button>Apply to listing draft</button></form>`:'<p>No saved care templates are available yet.</p>'}
 <form method="post" action="/admin/${h(listing.id)}/care-profile${h(context)}">${hidden}
 ${careFields(profile)}<button>Save growing requirements draft</button></form></section>`;
}

function namedFields(name,profile){
 return `<label>Template name<input name="name" maxlength="80" required value="${h(name)}"></label>${careFields(profile)}`;
}
export function careTemplatePanel(user,rows,selected=null,source=null){
 const owner=user.role==='owner',path=careTemplatesPath;
 const csrf=`<input type="hidden" name="csrf" value="${h(user.csrf)}">`;
 if(!selected)return `<p><a href="/admin/operations">Back to Store operations</a></p>
 <p>Reuse light, watering, placement, mature space and planting tags. Applying a template copies it into a private listing draft. Editing a template never changes any listings already using a copy.</p>
 ${rows.length?`<ul>${rows.map(r=>`<li><a href="${path}/${r.id}">${h(r.name)}</a>${r.archived?' · Archived':''}</li>`).join('')}</ul>`:'<p>No care templates saved yet.</p>'}
 ${owner?`<p><a href="${careBatchPath}">Apply a care template to multiple listings</a></p><section id="new-care-template"><h2>New care template</h2>
 ${source?`<p>Starting with saved requirements from listing <strong>${h(source.id)}</strong>. Adjust what you want to reuse.</p>`:''}
 <form method="post" action="${path}/create">${csrf}${namedFields('',source?.profile)}<button>Create care template</button></form></section>`:''}`;
 const r=selected,hidden=csrf+`<input type="hidden" name="version" value="${r.version}">`;
 return `<p><a href="${path}">All care templates</a></p><h2>${h(r.name)}${r.archived?' · Archived':''}</h2>
 ${owner&&!r.archived?`<form method="post" action="${path}/${r.id}/save">${hidden}${namedFields(r.name,r.profile)}<button>Save template changes</button></form>`:''}
 ${owner?`<form method="post" action="${path}/${r.id}/${r.archived?'restore':'archive'}">${hidden}<p>Archiving hides the template from selectors without changing existing listing drafts.</p>
 <button>${r.archived?'Restore template':'Archive template'}</button></form>`:''}
 <h2>Saved template preview</h2>${careDetails(r.profile)}`;
}

export function careDetails(profile){
 if(!profile)return '';
 const facts=[
  ['Light',profile.light&&lightOptions[profile.light]],
  ['Planting space tags',publishedSpaces(profile.spaces).map(id=>plantingSpaces[id]).join(', ')],
  ...Object.entries(fields).map(([id,label])=>[label,profile[id]])
 ].filter(([,value])=>value);
 return facts.length?`<section class="growing-details" aria-labelledby="growing-title">
 <h2 id="growing-title">Growing requirements</h2><dl>${facts.map(([label,value])=>`<div><dt>${h(label)}</dt><dd>${h(value)}</dd></div>`).join('')}</dl></section>`:'';
}

const careBatchHidden=(name,value)=>`<input type="hidden" name="${h(name)}" value="${h(value)}">`;
const careBatchBack=`<p><a href="${careTemplatesPath}">Back to Care templates</a></p>`;
const careBatchScope='care-template-batch';
const careBatchList=rows=>`<ul>${rows.map(r=>`<li><a href="/admin/listing/${h(r.id)}#growing-requirements">${h(r.name)}</a> · ${h(r.id)} · ${r.status==='active'?'Published listing':'Private listing'}</li>`).join('')}</ul>`;
function careBatchOwner(user){
 if(user.role!=='owner')throw fail(403,'Only the owner can apply care templates in batches.');
}
export function careBatchPage(db,req,user){
 careBatchOwner(user);
 const query=new URL(req.url,'http://localhost').searchParams;
 const q=(query.get('q')??'').trim().slice(0,80),raw=query.get('page')??'1';
 const page=/^[1-9][0-9]{0,4}$/.test(raw)?Number(raw):1;
 const templates=careTemplates(db);
 const rows=db.prepare(`SELECT l.id,l.version,l.status,coalesce((SELECT p.name FROM products p WHERE p.listing_id=l.id ORDER BY p.rowid LIMIT 1),l.id) AS name
 FROM listings l WHERE ${careBatchEligibilitySql} AND (?='' OR instr(lower(l.id),lower(?))>0
 OR EXISTS(SELECT 1 FROM products p WHERE p.listing_id=l.id AND (instr(lower(p.name),lower(?))>0 OR instr(lower(p.id),lower(?))>0)))
 ORDER BY l.id LIMIT ? OFFSET ?`).all(q,q,q,q,maxCareBatch+1,(page-1)*maxCareBatch);
 const url=n=>careBatchPath+'?'+h(new URLSearchParams({q,page:String(n)}).toString());
 return careBatchBack+`<p>Choose one template for up to ${maxCareBatch} seed and sapling listings with no saved growing requirements. The batch cannot overwrite existing guidance. It does not publish anything.</p>
 <form method="get"><label>Find by product name or SKU<input type="search" name="q" maxlength="80" value="${h(q)}"></label><button>Search listings</button></form>
 ${templates.length&&rows.length?`<form method="post" action="${careBatchPath}">${careBatchHidden('csrf',user.csrf)}
  <label>Care template<select name="template" required><option value="">Choose a template</option>
  ${templates.map(t=>`<option value="${t.id}:${t.version}">${h(t.name)}</option>`).join('')}</select></label>
  <fieldset><legend>Listings with no saved requirements</legend>
  ${rows.slice(0,maxCareBatch).map(r=>`<label><input type="checkbox" name="listing" value="${h(r.id)}:${r.version}"> ${h(r.name)} · ${h(r.id)} · ${r.status==='active'?'Published listing':'Private listing'}</label>`).join('')}
  </fieldset><button name="action" value="review">Review care template batch</button></form>`:
  templates.length?'<p>No matching listings need their first growing requirements on this page.</p>':'<p>Create a care template before starting a batch.</p>'}
 <nav aria-label="Care template batch pages">${page>1?`<a href="${url(page-1)}">Previous page</a> · `:''}Page ${page}${rows.length>maxCareBatch?` · <a href="${url(page+1)}">Next page</a>`:''}</nav>`;
}
export function careBatchAction(db,user,form,now){
 careBatchOwner(user);
 if(form.get('action')==='review'){
  const selection=form.get('template'),choices=form.getAll('listing').map(token=>{
   const match=/^([a-z][a-z0-9-]{0,39}):([1-9][0-9]{0,14})$/.exec(token);
   if(!match)throw fail(422,'Select a valid listing.');
   return {id:match[1],version:Number(match[2])};
  });
  const {template,listings}=reviewCareBatch(db,user,selection,choices);
  return {html:`<p>You’re reviewing <strong>${h(template.name)}</strong> for ${listings.length} listing(s). Nothing has been saved.</p>
   ${careDetails(template.profile)}${careBatchList(listings)}
   <form method="post" action="${careBatchPath}">${careBatchHidden('csrf',user.csrf)}
   ${careBatchHidden('review',makeReview(user,careBatchScope,{selection,choices},now))}
   <label><input type="checkbox" name="confirm" required> I checked that this growing guidance fits all selected listings.</label>
   <button name="action" value="confirm">Save to listing drafts</button></form>
   <p><a href="${careBatchPath}">Start a new batch</a></p>`};
 }
 if(form.get('action')!=='confirm'||form.get('confirm')!=='on')throw fail(422,'Confirm that the template fits all selected listings.');
 let proof;
 try{proof=readReview(user,careBatchScope,form.get('review'),now);}
 catch(error){if(error.status!==409)throw error;throw fail(409,'Review the care template and listing selection again before saving.');}
 const {listings}=reviewCareBatch(db,user,proof.selection,proof.choices,{save:true});
 return {saved:true,html:`<p><strong>Saved growing requirements to ${listings.length} listing draft(s).</strong> The storefront hasn’t changed.</p>
 ${careBatchList(listings)}<p><a href="${careBatchPath}">Apply another batch</a> · <a href="/admin/publish-updates">Review edits to published listings</a></p>${careBatchBack}`};
}
