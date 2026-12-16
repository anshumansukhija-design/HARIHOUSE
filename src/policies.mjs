import {audit,fail,transaction} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';

const labels={delivery:'Delivery policy',returns:'Returns policy',privacy:'Privacy policy'};
const base='/policies',admin='/admin/policies';
const max=3000,maxBytes=4500;
const valid=slug=>typeof slug==='string'&&Object.hasOwn(labels,slug);
const routes=slug=>base+'/'+slug;

export function migratePolicies(db){
 db.exec(`CREATE TABLE IF NOT EXISTS store_policies(
  slug TEXT PRIMARY KEY,
  version INTEGER NOT NULL CHECK(version>=1),
  draft TEXT NOT NULL,
  published TEXT,
  published_at TEXT
 ) STRICT`);
 const insert=db.prepare("INSERT OR IGNORE INTO store_policies VALUES(?,1,'',NULL,NULL)");
 for(const slug of Object.keys(labels))insert.run(slug);
 db.exec(`CREATE TABLE IF NOT EXISTS store_policy_publications(
  slug TEXT NOT NULL REFERENCES store_policies(slug),
  revision INTEGER NOT NULL CHECK(revision>=0),
  wording TEXT NOT NULL,
  published_at TEXT,
  PRIMARY KEY(slug,revision)
 ) STRICT;
 INSERT OR IGNORE INTO store_policy_publications(slug,revision,wording,published_at)
 SELECT p.slug,0,p.published,p.published_at FROM store_policies p
 WHERE p.published IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM store_policy_publications v WHERE v.slug=p.slug
 );`);

}

function lookup(db,slug){
 if(!valid(slug))throw fail(404,'Policy not found.');
 return db.prepare('SELECT * FROM store_policies WHERE slug=?').get(slug);
}
function text(input){
 const clean=(input??'').replace(/\r\n?/g,'\n').trim();
 if(clean.length>max||Buffer.byteLength(clean)>maxBytes||/[\x00-\x08\x0b-\x1f\x7f]/.test(clean))
  throw fail(422,'Enter plain text up to 3,000 characters and 4.5 KB.');
 return clean;
}

export function changePolicy(db,user,slug,form,action){
 if(!['owner','staff'].includes(user.role))throw fail(403,'Staff access required.');
 if(action!=='save'&&user.role!=='owner')throw fail(403,'Only the owner can publish, remove or restore policies.');
 return transaction(db,()=>{
  const current=lookup(db,slug),version=current.version+1;
  if(form.get('version')!==String(current.version))throw fail(409,'This policy changed. Reopen it before making changes.');
  if(action==='save'){
   db.prepare('UPDATE store_policies SET version=?,draft=? WHERE slug=?').run(version,text(form.get('body')),slug);
  }else if(action==='publish'){
   if(form.get('reviewed')!=='on')throw fail(422,'Confirm that you reviewed the draft before publishing.');
   if(!current.draft||current.published===current.draft)throw fail(422,'Save a nonempty change before publishing.');
   db.prepare('UPDATE store_policies SET version=?,published=draft,published_at=CURRENT_TIMESTAMP WHERE slug=?').run(version,slug);
   db.prepare(`INSERT INTO store_policy_publications(slug,revision,wording,published_at)
    SELECT slug,version,published,published_at FROM store_policies WHERE slug=?`).run(slug);
  }else if(action==='restore'){
   if(form.get('reviewed')!=='on')throw fail(422,'Confirm replacement of the saved draft.');
   const raw=form.get('publication')??'';
   if(!/^(0|[1-9][0-9]{0,14})$/.test(raw))throw fail(422,'Choose a saved publication.');
   const saved=db.prepare('SELECT wording FROM store_policy_publications WHERE slug=? AND revision=?').get(slug,Number(raw));
   if(!saved)throw fail(404,'Saved policy publication not found.');
   if(saved.wording===current.draft)throw fail(422,'That wording already matches the saved draft.');
   db.prepare('UPDATE store_policies SET version=?,draft=? WHERE slug=?').run(version,saved.wording,slug);
  }else if(action==='unpublish'){
   if(current.published===null)throw fail(409,'This policy is not currently published.');
   if(form.get('reviewed')!=='on')throw fail(422,'Confirm that you want to hide the published policy.');
   db.prepare('UPDATE store_policies SET version=?,published=NULL,published_at=NULL WHERE slug=?').run(version,slug);
  }else throw fail(404,'Action not found.');
  audit(db,user.name,'policy-'+action,slug,version);
 });
}

export function publishedPolicyRoutes(db){
 return db.prepare('SELECT slug,published_at FROM store_policies WHERE published IS NOT NULL ORDER BY slug').all()
   .filter(r=>valid(r.slug)).map(r=>({path:routes(r.slug),label:labels[r.slug],publishedAt:r.published_at}));
}

export function policyLinks(db){
 const rows=publishedPolicyRoutes(db);
 if(!rows.length)return '';
 return `<nav class="policy-links" aria-label="Store policies">${rows.map(r=>`<a href="${h(r.path)}">${h(r.label)}</a>`).join('')}</nav>`;
}

const policyFields=(user,version)=>`<input type="hidden" name="csrf" value="${h(user.csrf)}"><input type="hidden" name="version" value="${version}">`;
const reviewed=label=>`<label class="policy-confirm"><input type="checkbox" name="reviewed" required> ${label}</label>`;
const policyText=wording=>`<article class="policy-text">${wording.split(/\n(?:[ \t]*\n)+/).map(p=>`<p>${h(p)}</p>`).join('')}</article>`;

export function comparePolicy(db,user,slug){
 const row=lookup(db,slug),target=admin+'/'+slug;
 const canPublish=Boolean(row.draft)&&row.draft!==row.published;
 const note=!row.draft?'Save a nonempty draft before publishing.':
  !canPublish?'The saved draft matches what shoppers already see.':
  user.role==='owner'?'Publishing replaces the shopper-facing wording with this saved draft.':'Only the owner can publish this draft.';
 return `<nav><a href="${target}">Back to policy editor</a> · <a href="${admin}">All store policies</a></nav>
 <h2>${h(labels[slug])}</h2>
 <p>Private comparison · Revision ${row.version}. This page does not publish changes. Only saved wording is shown.</p>
 <div class="comparison-columns">
 <section aria-labelledby="policy-current"><h3 id="policy-current">Currently published</h3>
 ${row.published===null?'<p>No policy is visible to shoppers.</p>':policyText(row.published)}</section>
 <section aria-labelledby="policy-draft"><h3 id="policy-draft">Saved draft</h3>
 ${row.draft?policyText(row.draft):'<p>No saved draft.</p>'}</section></div>
 <p>${note}</p>
 ${user.role==='owner'&&canPublish?`<form method="post" action="${target}/publish">${policyFields(user,row.version)}
 ${reviewed('I reviewed this wording and want it visible to shoppers.')}<button>Publish policy</button></form>`:''}`;
}

export function policyHistory(db,user,slug,query){
 if(user.role!=='owner')throw fail(403,'Only the owner can review policy publication history.');
 const row=lookup(db,slug),target=admin+'/'+slug;
 const raw=query.get('page')??'1',size=10;
 if(!/^[1-9][0-9]{0,8}$/.test(raw))throw fail(422,'Choose a valid history page.');
 const total=db.prepare('SELECT count(*) AS n,max(revision) AS latest FROM store_policy_publications WHERE slug=?').get(slug);
 const pages=Math.max(1,Math.ceil(total.n/size)),page=Math.min(Number(raw),pages);
 const versions=db.prepare(`SELECT revision,wording,datetime(published_at,'+330 minutes') AS ist
   FROM store_policy_publications WHERE slug=? ORDER BY revision DESC LIMIT ? OFFSET ?`)
  .all(slug,size,(page-1)*size);
 return `<nav><a href="${target}">Back to policy editor</a> · <a href="${target}/compare">Compare current wording</a></nav>
 <h2>${h(labels[slug])}</h2>
 <p>Private history of published wording. The baseline, if shown, is what was published when history began; earlier versions were not recorded. Copying wording replaces the saved draft, not the public page.</p>
 ${versions.length?`<p>Page ${page} of ${pages}</p>${versions.map(v=>`<details><summary>
 ${v.revision?'Published revision '+v.revision:'Baseline publication'}${v.ist?' · '+h(v.ist)+' IST':''}
 ${row.published!==null&&v.revision===total.latest?' · Currently published':''}</summary>
 ${policyText(v.wording)}
 ${v.wording===row.draft?'<p>This wording already matches the saved draft.</p>':`<form method="post" action="${target}/restore">
 ${policyFields(user,row.version)}<input type="hidden" name="publication" value="${v.revision}">
 ${reviewed('Replace the saved draft with this wording. This will not publish it.')}
 <button>Copy to draft</button></form>`}</details>`).join('')}`:'<p>No published versions recorded yet.</p>'}
 ${pages>1?`<nav aria-label="Policy history pages">${page>1?`<a href="?page=${page-1}">Newer versions</a>`:''}
 ${page<pages?`<a href="?page=${page+1}">Older versions</a>`:''}</nav>`:''}`;
}

const statusLabels={
 empty:'No wording saved',
 draft:'Unpublished draft',
 revised:'Published, changes awaiting review',
 cleared:'Published, saved draft is empty',
 current:'Published, draft matches'
};
function policyStatus(row){
 if(row.published===null)return row.draft?'draft':'empty';
 if(!row.draft)return 'cleared';
 return row.draft===row.published?'current':'revised';
}
export function policyReviewSummary(db){
 const rows=db.prepare('SELECT slug,draft,published FROM store_policies').all();
 const bySlug=new Map(rows.map(row=>[row.slug,row]));
 return Object.entries(labels).map(([slug,label])=>{
  const status=policyStatus(bySlug.get(slug));
  return {slug,label,status,description:statusLabels[status]};
 });
}

export function policyPanel(db,user,slug=null){
 if(slug===null){
  const rows=policyReviewSummary(db);
  const visible=rows.filter(r=>['current','revised','cleared'].includes(r.status)).length;
  const review=rows.filter(r=>['draft','revised'].includes(r.status)).length;
  return `<p>Add your own reviewed policy wording. No sample policy or legal language is published automatically.</p>
  <p>${visible} of ${rows.length} policies visible to shoppers · ${review} saved change${review===1?'':'s'} to review. Status does not confirm legal approval.</p>
  <ul>${rows.map(({slug,label,description,status})=>`<li><a href="${admin}/${slug}">${h(label)}</a> · <strong>${description}</strong>
  ${['draft','revised'].includes(status)?` · <a href="${admin}/${slug}/compare">Review ${h(label.toLowerCase())}</a>`:''}</li>`).join('')}</ul>
  ${user.role==='owner'?'<p><a href="/admin/policies/backup">Download a private policy backup</a></p>':''}`;
 }
 const row=lookup(db,slug),owner=user.role==='owner',target=admin+'/'+slug;
 const hidden=policyFields(user,row.version);
 return `<p><a href="${admin}">All store policies</a></p><h2>${h(labels[slug])}</h2>
 <p>${statusLabels[policyStatus(row)]} · Revision ${row.version}. Saving does not change the public page.</p>
 <form method="post" action="${target}/save">${hidden}
 <label>Policy wording<textarea name="body" maxlength="${max}" rows="8">${h(row.draft)}</textarea></label><button>Save policy draft</button></form>
 ${row.draft?`<p><a href="${target}/preview">Preview private policy draft</a></p>`:''}
 ${row.published!==null?`<p><a href="${routes(slug)}">Open published policy</a></p>`:''}
 <p><a href="${target}/compare">Compare published wording and saved draft</a></p>
 ${owner?`<p><a href="${target}/history">Published policy history</a></p>`:''}
 ${owner&&row.published!==null?`<form method="post" action="${target}/unpublish">${hidden}
 ${reviewed('Hide this policy from shoppers and the sitemap.')}<button>Unpublish policy</button></form>`:''}`;
}

export function policyPage(db,slug,preview=false){
 const row=lookup(db,slug);
 const wording=preview?row.draft:row.published;
 if(!wording)throw fail(404,'Policy not found.');
 const label=h(labels[slug]);
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <title>${label} | Hari House</title><link rel="stylesheet" href="/shop.css"></head>
 <body><a class="skip" href="#policy-main">Skip to policy</a>
 <header class="wrap mast"><a href="/" class="brand">Hari House</a><a href="/help">Help &amp; Contact</a></header>
 <main id="policy-main" class="wrap help-page">
 ${preview?`<p class="notice">Private draft preview · <a href="${admin}/${h(slug)}">Back to editor</a></p>`:
   '<p class="notice">Demo store. No live orders are accepted.</p>'}
 <h1>${label}</h1>${policyText(wording)}
 </main></body></html>`;
}
