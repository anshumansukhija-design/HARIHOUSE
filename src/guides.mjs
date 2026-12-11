import {audit,fail,transaction} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';
const slugPattern=/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

export function migrateGuides(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS growing_guides(
  slug TEXT PRIMARY KEY,
  version INTEGER NOT NULL,
  draft TEXT NOT NULL,
  published TEXT,
  published_at TEXT
 ) STRICT;`);
}
function getGuide(db,slug){
 const r=db.prepare('SELECT * FROM growing_guides WHERE slug=?').get(slug);
 if(!r)throw fail(404,'Guide not found.');
 return r;
}
function field(form,name,limit,multiline=false){
 const v=(form.get(name)??'').trim().replace(/\r\n/g,'\n');
 if(!v||v.length>limit||/[\x00-\x08\x0b-\x1f\x7f]/.test(v)||(!multiline&&/[\n\t]/.test(v)))throw fail(422,'Check '+name+' and its character limit.');
 return v;
}
function draftFields(form){
 return {title:field(form,'title',90),summary:field(form,'summary',170),body:field(form,'body',5000,true)};
}
export function editGuide(db,user,slug,form,action){
 if(!['staff','owner'].includes(user.role))throw fail(403,'Staff access required.');
 if(['publish','unpublish'].includes(action)&&user.role!=='owner')throw fail(403,'Only the owner can publish or unpublish a guide.');
 return transaction(db,()=>{
  if(action==='create'){
   slug=field(form,'slug',60);
   if(!slugPattern.test(slug)||['new','create'].includes(slug))throw fail(422,'Use a lowercase guide slug with letters, numbers and hyphens.');
   if(db.prepare('SELECT 1 FROM growing_guides WHERE slug=?').get(slug))throw fail(409,'This guide slug is already in use.');
   db.prepare('INSERT INTO growing_guides(slug,version,draft) VALUES(?,1,?)').run(slug,JSON.stringify(draftFields(form)));
   audit(db,user.name,'guide-create',slug,1);
   return slug;
  }
  const row=getGuide(db,slug);
  if(form.get('version')!==String(row.version))throw fail(409,'This guide changed. Reopen the editor before saving.');
  const v=row.version+1;
  if(action==='save')db.prepare('UPDATE growing_guides SET draft=?,version=? WHERE slug=?').run(JSON.stringify(draftFields(form)),v,slug);
  else if(action==='publish'){
   if(row.published===row.draft)throw fail(422,'There are no new guide changes to publish.');
   db.prepare('UPDATE growing_guides SET published=draft,published_at=CURRENT_TIMESTAMP,version=? WHERE slug=?').run(v,slug);
  }else if(action==='unpublish'){
   if(!row.published)throw fail(422,'This guide is already private.');
   db.prepare('UPDATE growing_guides SET published=NULL,published_at=NULL,version=? WHERE slug=?').run(v,slug);
  }else throw fail(404,'Unknown guide action.');
  audit(db,user.name,'guide-'+action,slug,v);
  return slug;
 });
}

const val=b=>JSON.parse(b);
const path=s=>'/guides/'+encodeURIComponent(s);
function page(title,content,meta='',canonical=''){
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <title>${h(title)} | Hari House</title><link rel="stylesheet" href="/shop.css">${meta}${canonical}</head>
 <body><main class="wrap admin"><a href="/">Hari House</a> · <a href="/guides">Growing guides</a><h1>${h(title)}</h1>${content}</main></body></html>`;
}
export function guideIndex(db,search){
 const n=Number(search.get('page')??1);
 if(!Number.isInteger(n)||n<1||n>10000)throw fail(422,'Choose a valid guide page.');
 const rows=db.prepare('SELECT slug,published FROM growing_guides WHERE published IS NOT NULL ORDER BY published_at DESC,slug LIMIT 21 OFFSET ?').all((n-1)*20);
 return page('Growing guides',`<p>Practical ideas for growing at home and caring for trees where space allows.</p>
  ${rows.length?rows.slice(0,20).map(r=>{const g=val(r.published);return `<article class="support-case"><h2><a href="${path(r.slug)}">${h(g.title)}</a></h2><p>${h(g.summary)}</p></article>`}).join(''):'<p>No guides published yet. <a href="/#tree-planner">See the tree planner.</a></p>'}
  <nav aria-label="Guide pages">${n>1?`<a href="/guides?page=${n-1}">Previous page</a> · `:''}Page ${n}${rows.length>20?` · <a href="/guides?page=${n+1}">Next page</a>`:''}</nav>`);
}
export function guidePage(db,slug,preview=false){
 const row=getGuide(db,slug);
 if(!preview&&!row.published)throw fail(404,'Guide not found.');
 const g=val(preview?row.draft:row.published);
 return page(g.title,(preview?`<aside class="notice">PRIVATE DRAFT PREVIEW · <a href="/admin/guides/${h(slug)}">Back to editor</a></aside>`:'')+
 `<p>${h(g.summary)}</p><article>${g.body.split(/\n{2,}/).map(p=>`<p class="guide-text">${h(p)}</p>`).join('')}</article>`,
 preview?'<meta name="robots" content="noindex, nofollow">':`<meta name="description" content="${h(g.summary)}">`,
 preview?'':`<link rel="canonical" href="${path(slug)}">`);
}
export function guidesQueue(db){
 const all=db.prepare('SELECT slug,draft,published FROM growing_guides ORDER BY slug LIMIT 100').all();
 return `<p><a href="/admin/guides/new">Create guide draft</a></p>
  ${all.length?`<ul>${all.map(r=>`<li><a href="/admin/guides/${h(r.slug)}">${h(val(r.draft).title)}</a> · ${r.published?(r.draft===r.published?'Published':'Published with draft changes'):'Private draft'}</li>`).join('')}</ul>`:'<p>No guide drafts yet.</p>'}`;
}
export function guideEditor(db,user,slug=null){
 const row=slug?getGuide(db,slug):null,g=row?val(row.draft):{title:'',summary:'',body:''};
 const meta=`<input type="hidden" name="csrf" value="${h(user.csrf)}"><input type="hidden" name="version" value="${row?.version??0}">`;
 return `<p><a href="/admin/guides">All guides</a></p>
  ${row?`<p>Version ${row.version} · ${row.published?'Published copy exists':'Private draft'} · <a href="/admin/guides/${h(slug)}/preview">Preview this guide</a></p>`:''}
  <form method="post" action="${row?'/admin/guides/'+h(slug)+'/save':'/admin/guides/create'}">${meta}
   ${row?'':'<label>Guide slug<input name="slug" required maxlength="60" placeholder="balcony-garden-basics"></label>'}
   <label>Guide title<input name="title" required maxlength="90" value="${h(g.title)}"></label>
   <label>Summary<input name="summary" required maxlength="170" value="${h(g.summary)}"></label>
   <label>Guide text (plain text, blank line between paragraphs)<textarea name="body" maxlength="5000" rows="8" required>${h(g.body)}</textarea></label>
   <button>Save guide draft</button></form>
  ${row&&user.role==='owner'?`<form method="post" action="/admin/guides/${h(slug)}/publish">${meta}<button>Publish guide</button></form>
   ${row.published?`<form method="post" action="/admin/guides/${h(slug)}/unpublish">${meta}<button>Unpublish guide</button></form>`:''}`:''}`;
}
