import {escapeHtml as h} from '../public/html.mjs';

import {lightOptions,plantingSpaces,publishedSpaces} from '../public/catalogue-browse.mjs';
export const careTemplatesPath='/admin/care-templates';
const fields={water:'Watering',placement:'Where to grow it',space:'Space when mature'};

function careFields(profile){
 return ` <label><span id="care-light-label">Light</span><select name="light" aria-labelledby="care-light-label">${Object.entries(lightOptions).map(([id,label])=>
 `<option value="${id}"${id===(profile?.light??'')?' selected':''}>${h(label)}</option>`).join('')}</select></label>
 ${Object.entries(fields).map(([id,label])=>`<label>${h(label)}<input name="${id}" maxlength="180" value="${h(profile?.[id]??'')}"></label>`).join('')}
 <fieldset><legend>Browse by planting space</legend><p>Select tags only after checking the item and its requirements. These tags are not a guarantee that an item fits every site.</p>
 ${Object.entries(plantingSpaces).map(([id,label])=>`<label><input type="checkbox" name="growing_space" value="${id}"${publishedSpaces(profile?.spaces).includes(id)?' checked':''}> ${h(label)}</label>`).join('')}
 </fieldset>`;
}
export function careEditor(listing,user,profile,templates=[]){
 const hidden=`<input type="hidden" name="csrf" value="${h(user.csrf)}"><input type="hidden" name="version" value="${listing.version}">`;
 return `<section id="growing-requirements"><h2>Growing requirements</h2>
 <p>Shared by all variants. Changes only go live when the owner publishes this listing.</p>
 <p><a href="${careTemplatesPath}">Browse care templates</a>${user.role==='owner'&&profile?` · <a href="${careTemplatesPath}?from=${encodeURIComponent(listing.id)}#new-care-template">Save this draft as a template</a>`:''}</p>
 ${templates.length?`<form method="post" action="/admin/${h(listing.id)}/apply-care-template">${hidden}
 <label><span id="care-template-label">Care template</span><select name="template" aria-labelledby="care-template-label" required><option value="">Choose a template</option>
 ${templates.map(t=>`<option value="${t.id}:${t.version}">${h(t.name)}</option>`).join('')}</select></label>
 <p>Copies the template into this listing’s draft. You can adjust it for this plant. Review the planting tags before publishing.</p>
 ${profile?'<label class="policy-confirm"><input type="checkbox" name="replace" required> Replace the saved growing requirements draft.</label>':''}
 <button>Apply to listing draft</button></form>`:'<p>No saved care templates are available yet.</p>'}
 <form method="post" action="/admin/${h(listing.id)}/care-profile">${hidden}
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
 ${owner?`<section id="new-care-template"><h2>New care template</h2>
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
