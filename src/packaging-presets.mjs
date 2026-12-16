import {audit,fail,shippingClasses,transaction} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';

export const packagingPresetsPath='/admin/packaging-presets';
const limit=50,idPattern=/^[1-9][0-9]{0,8}$/;

export function migratePackagingPresets(db){
 db.exec(`CREATE TABLE IF NOT EXISTS packaging_presets(
  id INTEGER PRIMARY KEY, title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 80),
  weight INTEGER NOT NULL CHECK(weight BETWEEN 1 AND 1000000),
  shipping TEXT NOT NULL CHECK(shipping IN ('standard','fragile','live-plant','bulky')),
  revision INTEGER NOT NULL CHECK(revision>=1), archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1))
 ) STRICT;`);
}

function presets(db,archived=false){
 return db.prepare('SELECT * FROM packaging_presets WHERE archived=0 OR ?=1 ORDER BY archived,title,id').all(archived?1:0);
}
function getPreset(db,id,archived=false){
 if(!idPattern.test(id??''))throw fail(404,'Packaging preset not found.');
 const row=db.prepare('SELECT * FROM packaging_presets WHERE id=?').get(Number(id));
 if(!row||row.archived&&!archived)throw fail(404,'Packaging preset not found.');
 return row;
}
function input(form){
 const title=(form.get('title')??'').trim(),raw=form.get('weight'),shipping=form.get('shipping');
 if(!title||title.length>80||/[\x00-\x1f\x7f]/.test(title))throw fail(422,'Enter a preset name up to 80 characters.');
 if(!/^[1-9][0-9]{0,6}$/.test(raw??'')||Number(raw)>1000000)throw fail(422,'Enter parcel weight in whole grams, from 1 to 1,000,000.');
 if(!shippingClasses.includes(shipping))throw fail(422,'Choose a shipping class.');
 return {title,weight:Number(raw),shipping};
}
function checkRoom(db){
 if(db.prepare('SELECT count(*) n FROM packaging_presets WHERE archived=0').get().n>=limit)
  throw fail(409,'Archive an active packaging preset first.');
}
export function changePackagingPreset(db,user,id,form,action){
 if(user.role!=='owner')throw fail(403,'Only the owner can manage packaging presets.');
 return transaction(db,()=>{
  if(action==='create'){
   checkRoom(db);
   const {title,weight,shipping}=input(form);
   const result=db.prepare('INSERT INTO packaging_presets(title,weight,shipping,revision) VALUES(?,?,?,1)').run(title,weight,shipping);
   audit(db,user.name,'packaging-preset-create',String(result.lastInsertRowid),1);
   return Number(result.lastInsertRowid);
  }
  const row=getPreset(db,id,true),revision=row.revision+1;
  if(form.get('revision')!==String(row.revision))throw fail(409,'This preset changed. Reopen it before editing.');
  if(action==='save'){
   if(row.archived)throw fail(409,'Restore this preset before editing.');
   const {title,weight,shipping}=input(form);
   db.prepare('UPDATE packaging_presets SET title=?,weight=?,shipping=?,revision=? WHERE id=?').run(title,weight,shipping,revision,row.id);
  }else if(action==='archive'||action==='restore'){
   const archived=action==='archive'?1:0;
   if(row.archived===archived)throw fail(409,'This preset has already changed.');
   if(!archived)checkRoom(db);
   db.prepare('UPDATE packaging_presets SET archived=?,revision=? WHERE id=?').run(archived,revision,row.id);
  }else throw fail(404,'Action not found.');
  audit(db,user.name,'packaging-preset-'+action,String(row.id),revision);
  return row.id;
 });
}

export function packagingPresetForCopy(db,choice){
 const match=/^([1-9][0-9]{0,8}):([1-9][0-9]{0,8})$/.exec(choice??'');
 if(!match)throw fail(422,'Choose a packaging preset.');
 const row=getPreset(db,match[1],true);
 if(row.archived||String(row.revision)!==match[2])throw fail(409,'This preset changed. Reopen the listing and review the latest settings.');
 return row;
}

const fields=(row={})=>`<label>Preset name<input name="title" maxlength="80" required value="${h(row.title??'')}"></label>
 <label>Packed parcel weight (grams)<input name="weight" type="number" min="1" max="1000000" step="1" required value="${h(row.weight??'')}"></label>
 <label for="packaging-preset-class">Shipping class</label><select id="packaging-preset-class" name="shipping">
 ${shippingClasses.map(value=>`<option value="${value}"${value===row.shipping?' selected':''}>${h(value)}</option>`).join('')}</select>`;

export function packagingPresetPanel(db,user,id=null,source=null){
 const owner=user.role==='owner',path=packagingPresetsPath;
 const csrf=`<input type="hidden" name="csrf" value="${h(user.csrf)}">`;
 if(id===null){
  const rows=presets(db,owner);
  return `<p><a href="/admin/operations">Back to Store operations</a></p>
  <p>Reuse a measured packed weight and shipping class. Applying a preset copies the settings into one product variant’s private draft. Editing or archiving a preset never changes a listing that used it.</p>
  ${rows.length?`<ul>${rows.map(r=>`<li><a href="${path}/${r.id}">${h(r.title)}</a> · ${r.weight} g · ${h(r.shipping)}${r.archived?' · Archived':''}</li>`).join('')}</ul>`:'<p>No packaging presets yet.</p>'}
  ${owner?`<section id="new-packaging-preset"><h2>New packaging preset</h2>${source?`<p>Starting from the working settings for ${h(source.id)}. Check the packed weight before saving.</p>`:''}
  <form action="${path}/create" method="post">${csrf}${fields(source??{})}<button>Create packaging preset</button></form></section>`:''}`;
 }
 const r=getPreset(db,id,owner),target=path+'/'+r.id;
 const hidden=csrf+`<input type="hidden" name="revision" value="${r.revision}">`;
 return `<p><a href="${path}">All packaging presets</a></p><h2>${h(r.title)}${r.archived?' · Archived':''}</h2>
 <p>Saved settings: ${r.weight} g · ${h(r.shipping)}.</p>
 ${owner&&!r.archived?`<form action="${target}/save" method="post">${hidden}${fields(r)}<button>Save preset changes</button></form>`:''}
 ${owner?`<form action="${target}/${r.archived?'restore':'archive'}" method="post">${hidden}
 <button>${r.archived?'Restore packaging preset':'Archive packaging preset'}</button></form>`:''}`;
}

export function packagingPresetPicker(user,listing,sku,rows,context=''){
 const path=packagingPresetsPath;
 return `<details id="packaging-${h(sku.id)}"><summary>Reusable packaging for ${h(sku.id)}</summary>
 <p><a href="${path}">Browse packaging presets</a>${user.role==='owner'&&sku.parcel_g?` · <a href="${path}?from=${encodeURIComponent(sku.id)}#new-packaging-preset">Save this packaging as a preset</a>`:''}</p>
 ${rows.length?`<form action="/admin/${h(listing.id)}/apply-packaging-preset${h(context)}" method="post">
 <input type="hidden" name="csrf" value="${h(user.csrf)}"><input type="hidden" name="version" value="${listing.version}">
 <input type="hidden" name="sku" value="${h(sku.id)}">
 <label for="preset-${h(sku.id)}">Packaging preset</label><select id="preset-${h(sku.id)}" name="preset" required>
 <option value="">Choose a saved preset</option>${rows.map(r=>`<option value="${r.id}:${r.revision}">${h(r.title)} · ${r.weight} g · ${h(r.shipping)}</option>`).join('')}</select>
 <label class="policy-confirm"><input type="checkbox" name="checked" required> I checked that this class and packed weight fit this variant.</label>
 <button>Apply packaging to variant draft</button></form>`:'<p>No active presets yet.</p>'}</details>`;
}
export const availablePackagingPresets=db=>presets(db);

