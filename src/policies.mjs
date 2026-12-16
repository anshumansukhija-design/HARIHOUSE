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
 if(action!=='save'&&user.role!=='owner')throw fail(403,'Only the owner can publish or remove policies.');
 return transaction(db,()=>{
  const current=lookup(db,slug),version=current.version+1;
  if(form.get('version')!==String(current.version))throw fail(409,'This policy changed. Reopen it before making changes.');
  if(action==='save'){
   db.prepare('UPDATE store_policies SET version=?,draft=? WHERE slug=?').run(version,text(form.get('body')),slug);
  }else if(action==='publish'){
   if(form.get('reviewed')!=='on')throw fail(422,'Confirm that you reviewed the draft before publishing.');
   if(!current.draft||current.published===current.draft)throw fail(422,'Save a nonempty change before publishing.');
   db.prepare('UPDATE store_policies SET version=?,published=draft,published_at=CURRENT_TIMESTAMP WHERE slug=?').run(version,slug);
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

export function policyPanel(db,user,slug=null){
 if(slug===null)return `<p>Add your own reviewed policy wording. No sample policy or legal language is published automatically.</p>
 <ul>${Object.entries(labels).map(([id,label])=>`<li><a href="${admin}/${id}">${h(label)}</a> ·
 ${lookup(db,id).published===null?'Not published':'Published'}</li>`).join('')}</ul>`;
 const row=lookup(db,slug),owner=user.role==='owner',target=admin+'/'+slug;
 const hidden=policyFields(user,row.version);
 return `<p><a href="${admin}">All store policies</a></p><h2>${h(labels[slug])}</h2>
 <p>${row.published===null?'Not published':'Published'} · Revision ${row.version}. Saving does not change the public page.</p>
 <form method="post" action="${target}/save">${hidden}
 <label>Policy wording<textarea name="body" maxlength="${max}" rows="8">${h(row.draft)}</textarea></label><button>Save policy draft</button></form>
 ${row.draft?`<p><a href="${target}/preview">Preview private policy draft</a></p>`:''}
 ${row.published!==null?`<p><a href="${routes(slug)}">Open published policy</a></p>`:''}
 <p><a href="${target}/compare">Compare published wording and saved draft</a></p>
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
