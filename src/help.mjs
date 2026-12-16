import {policyLinks} from './policies.mjs';
import {audit,fail,transaction} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';

const defaults={email:'',phone:'',hours:'',note:''};
const fields={email:'Support email',phone:'Support phone',hours:'Support hours',note:'Support note'};
const changes=s=>Object.keys(fields).filter(key=>s.draft[key]!==s.published[key]);
const formFields=(user,version)=>`<input type="hidden" name="csrf" value="${h(user.csrf)}"><input type="hidden" name="version" value="${version}">`;

export function migrateHelp(db){
 db.exec(`CREATE TABLE IF NOT EXISTS help_content (
  id INTEGER PRIMARY KEY CHECK(id=1),
  version INTEGER NOT NULL,
  published_version INTEGER NOT NULL,
  draft TEXT NOT NULL CHECK(json_valid(draft)),
  published TEXT NOT NULL CHECK(json_valid(published))
 ) STRICT`);
 const blank=JSON.stringify(defaults);
 db.prepare('INSERT OR IGNORE INTO help_content VALUES(1,1,1,?,?)').run(blank,blank);
}

function helpState(db){
 const r=db.prepare('SELECT * FROM help_content WHERE id=1').get();
 return {...r,draft:JSON.parse(r.draft),published:JSON.parse(r.published)};
}

function optional(form,name,max,label){
 const value=(form.get(name)??'').trim();
 if(value.length>max||/[\x00-\x1f\x7f]/.test(value))throw fail(422,'Check '+label+' and its length.');
 return value;
}

function validate(form){
 const email=optional(form,'email',160,'the support email');
 const entered=optional(form,'phone',30,'the support phone number');
 const phone=entered.replace(/[ ()-]/g,'');
 const hours=optional(form,'hours',100,'support hours');
 const note=optional(form,'note',240,'the support note');
 if(email){
  const [local,domain,...extras]=email.split('@');
  if(extras.length||!domain||!/^[a-z0-9_+-]+(?:\.[a-z0-9_+-]+)*$/i.test(local)||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(domain))
   throw fail(422,'Enter one support email address without spaces.');
 }
 if(entered&&!/^\+[1-9]\d{7,14}$/.test(phone))throw fail(422,'Include the country code, starting with +, for the support phone number.');
 if(hours&&!email&&!phone)throw fail(422,'Add a support email or phone number before setting contact hours.');
 return {email,phone,hours,note};
}

export function changeHelp(db,user,form,action){
 if(!['owner','staff'].includes(user.role))throw fail(403,'Staff access required.');
 if(action==='publish'&&user.role!=='owner')throw fail(403,'Only the owner can publish contact information.');
 return transaction(db,()=>{
  const s=helpState(db),version=s.version+1;
  if(form.get('version')!==String(s.version))throw fail(409,'Help settings changed. Reopen the editor before continuing.');
  if(action==='save'){
   db.prepare('UPDATE help_content SET version=?,draft=? WHERE id=1').run(version,JSON.stringify(validate(form)));
  }else if(action==='publish'){
   if(!changes(s).length)throw fail(422,'No changes to publish.');
   if(form.get('reviewed')!=='on')throw fail(422,'Confirm that you reviewed the public contact changes.');
   db.prepare('UPDATE help_content SET version=?,published_version=?,published=draft WHERE id=1').run(version,version);
  }else throw fail(404,'Action not found.');
  audit(db,user.name,'help-'+action,'help',version);
 });
}

export function helpPanel(db,user){
 const s=helpState(db),d=s.draft;
 const hidden=formFields(user,s.version);
 return `<p>Published revision ${s.published_version} · Working revision ${s.version}</p>
 <p>Use public business contact details only. Blank fields are hidden. Nothing is sent from this editor.</p>
 <form method="post" action="/admin/help/save">${hidden}
 <label>Support email<input name="email" type="email" maxlength="160" value="${h(d.email)}"></label>
 <label>Support phone with country code<input name="phone" type="tel" maxlength="30" value="${h(d.phone)}"></label>
 <label>Support hours, with time zone<input name="hours" maxlength="100" value="${h(d.hours)}"></label>
 <label>Support note<input name="note" maxlength="240" value="${h(d.note)}"></label>
 <button>Save help draft</button></form>
 <p><a href="/admin/help/preview">Preview private help page</a> · <a href="/help">Open published help page</a></p>
 <p><a href="/admin/help/compare">Review help changes before publishing</a></p>`;
}

export function compareHelp(db,user){
 const s=helpState(db),changed=changes(s);
 const lastChannelRemoved=(s.published.email||s.published.phone)&&!s.draft.email&&!s.draft.phone;
 const details=(content,mark=false)=>`<dl>${Object.entries(fields).map(([key,label])=>`<dt>${label}${mark&&changed.includes(key)?' (changed)':''}</dt>
 <dd>${content[key]?h(content[key]):'Not shown'}</dd>`).join('')}</dl>`;
 return `<nav><a href="/admin/help">Back to Help &amp; Contact settings</a> · <a href="/help">Open published help page</a></nav>
 <p>This private comparison shows saved wording only. Nothing is sent or published here unless the owner confirms publication.</p>
 <div class="comparison-columns">
 <section><h2>Currently published</h2>${details(s.published)}</section>
 <section><h2>Saved draft</h2>${details(s.draft,true)}</section></div>
 ${lastChannelRemoved?'<p class="notice">Publishing this draft removes all support email and phone details from the shopper page.</p>':''}
 ${!changed.length?'<p>The saved draft matches the published help page.</p>':
 user.role==='owner'?`<form method="post" action="/admin/help/publish">${formFields(user,s.version)}
 <label class="policy-confirm"><input type="checkbox" name="reviewed" required> I reviewed these public business contact changes and want shoppers to see this version.</label>
 <button>Publish help page</button></form>`:'<p>Only the owner can publish these changes.</p>'}`;
}

export function helpPage(db,preview=false){
 const s=helpState(db),c=preview?s.draft:s.published;
 const email=c.email?h(c.email):'';
 return `<!doctype html><html lang="en"><head><meta charset="utf-8">
 <meta name="viewport" content="width=device-width,initial-scale=1"><title>Help &amp; Contact | Hari House</title>
 <link rel="stylesheet" href="/shop.css"></head>
 <body><a class="skip" href="#help">Skip to help</a>
 <header class="wrap mast"><a href="/" class="brand">Hari House</a><a href="/#shop">Browse products</a></header>
 <main id="help" class="wrap help-page">
 ${preview?'<p class="notice">Private draft preview · <a href="/admin/help">Back to editor</a></p>':''}
 <h1>Help &amp; Contact</h1>
 <section aria-labelledby="help-orders"><h2 id="help-orders">Need help with an order?</h2>
 <p>Open the private tracking link from your demo order confirmation to check its status, print an order summary or report an issue. Keep that link private.</p></section>
 <section aria-labelledby="help-delivery"><h2 id="help-delivery">Checking delivery</h2>
 <p>Use a test PIN such as 000000 on a product page or in the cart. The demo does not accept real postal PINs, take payments or ship orders.</p></section>
 ${c.email||c.phone||c.note?`<section aria-labelledby="help-contact"><h2 id="help-contact">Contact Hari House</h2><ul>
 ${email?`<li>Email: <a href="mailto:${email}">${email}</a></li>`:''}
 ${c.phone?`<li>Phone: <a href="tel:${h(c.phone)}">${h(c.phone)}</a></li>`:''}
 ${c.hours?`<li>Support hours: ${h(c.hours)}</li>`:''}
 </ul>${c.note?`<p>${h(c.note)}</p>`:''}</section>`:''}
 ${policyLinks(db)}<p><a href="/guides">Read the growing guides</a></p></main></body></html>`;
}
