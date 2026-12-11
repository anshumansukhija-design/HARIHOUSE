import {policyLinks} from './policies.mjs';
import {readFileSync} from 'node:fs';
import {audit,fail,transaction} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';

const defaults={
 title:'Hari House | Home Gardening & Trees',description:'Hari House is a home-gardening store with a mission: help households grow and care for multiple trees where space allows.',
 shopHeading:'Garden essentials',shopIntro:'Shop by category or search the sample catalogue.',
 announcementEnabled:false,announcement:'',announcementLink:'#shop',
 bannerEnabled:false,bannerTitle:'Har ghar, kai ped.',bannerCopy:'Find essentials to grow at home.',bannerLabel:'Plan your trees',bannerLink:'#tree-planner'
};
const links={'#shop':'Shop catalogue','#tree-planner':'Tree planner'};
const template=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');

export function migrateStorefront(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS storefront_content (
  id INTEGER PRIMARY KEY CHECK(id=1),
  version INTEGER NOT NULL,
  published_version INTEGER NOT NULL,
  draft TEXT NOT NULL,
  published TEXT NOT NULL
 ) STRICT;
 CREATE TABLE IF NOT EXISTS storefront_history (
  version INTEGER PRIMARY KEY,
  snapshot TEXT NOT NULL,
  actor TEXT REFERENCES operators(name),
  at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
 ) STRICT;`);
 const seed=JSON.stringify(defaults);
 transaction(db,()=>{
  db.prepare('INSERT OR IGNORE INTO storefront_content VALUES(1,1,1,?,?)').run(seed,seed);
  db.prepare('INSERT OR IGNORE INTO storefront_history(version,snapshot) VALUES(1,?)').run(seed);
 });
}

export function storefrontState(db){
 const r=db.prepare('SELECT version,published_version,draft,published FROM storefront_content WHERE id=1').get();
 return {version:r.version,publishedVersion:r.published_version,draft:JSON.parse(r.draft),published:JSON.parse(r.published)};
}

function str(form,name,max,required=true){
 const value=(form.get(name)??'').trim();
 if((required&&!value)||value.length>max||/[\x00-\x1f\x7f]/.test(value))throw fail(422,'Check '+name+' and its character limit.');
 return value;
}
function link(form,name){
 const path=form.get(name);
 if(!Object.hasOwn(links,path??''))throw fail(422,'Choose an existing storefront destination.');
 return path;
}
function fromForm(form){
 const announcementEnabled=form.get('announcementEnabled')==='on',bannerEnabled=form.get('bannerEnabled')==='on';
 return {title:str(form,'title',75),description:str(form,'description',180),
  shopHeading:str(form,'shopHeading',70),shopIntro:str(form,'shopIntro',160),
  announcementEnabled,announcement:str(form,'announcement',110,announcementEnabled),announcementLink:link(form,'announcementLink'),
  bannerEnabled,bannerTitle:str(form,'bannerTitle',72,bannerEnabled),bannerCopy:str(form,'bannerCopy',190,bannerEnabled),
  bannerLabel:str(form,'bannerLabel',32,bannerEnabled),bannerLink:link(form,'bannerLink')};
}

export function changeStorefront(db,user,form,action){
 if(!['owner','staff'].includes(user.role))throw fail(403,'Staff access required.');
 if(action!=='storefront-save'&&user.role!=='owner')throw fail(403,'Only the owner can publish or restore content.');
 return transaction(db,()=>{
  const s=storefrontState(db);
  if(form.get('version')!==String(s.version))throw fail(409,'Storefront content changed. Reopen the editor and review the latest draft.');
  const v=s.version+1;
  if(action==='storefront-save'){
   db.prepare('UPDATE storefront_content SET version=?,draft=? WHERE id=1').run(v,JSON.stringify(fromForm(form)));
  }else if(action==='storefront-publish'){
   if(JSON.stringify(s.draft)===JSON.stringify(s.published))throw fail(422,'There are no pending storefront changes.');
   db.prepare('UPDATE storefront_content SET version=?,published_version=?,published=draft WHERE id=1').run(v,v);
   db.prepare('INSERT INTO storefront_history(version,snapshot,actor) VALUES(?,?,?)').run(v,JSON.stringify(s.draft),user.name);
  }else if(action==='storefront-restore'){
   const raw=form.get('from')??'';
   if(!/^[1-9][0-9]{0,9}$/.test(raw))throw fail(422,'Choose a published version to restore.');
   const source=db.prepare('SELECT snapshot FROM storefront_history WHERE version=?').get(Number(raw));
   if(!source)throw fail(404,'Published version not found.');
   db.prepare('UPDATE storefront_content SET version=?,draft=? WHERE id=1').run(v,source.snapshot);
  }else throw fail(404,'Storefront action not found.');
  audit(db,user.name,action,'homepage',v);
 });
}

export function renderHome(db,{preview=false,accountLink=false,demoCod=false}={}){
 const state=storefrontState(db),v=preview?state.draft:state.published;
 const notices=(preview?'<aside class="notice" aria-label="Preview mode">PRIVATE DRAFT PREVIEW · <a href="/admin/storefront">Back to editor</a></aside>':'')+
  (v.announcementEnabled?`<aside class="home-announcement"><a href="${h(v.announcementLink)}">${h(v.announcement)}</a></aside>`:'');
 const banner=v.bannerEnabled?`<section class="home-banner wrap" aria-label="Store announcement">
  <h2>${h(v.bannerTitle)}</h2><p>${h(v.bannerCopy)}</p><a class="pill" href="${h(v.bannerLink)}">${h(v.bannerLabel)}</a></section>`:'';
 const tags={TITLE:h(v.title),DESCRIPTION:h(v.description),SHOP_HEADING:h(v.shopHeading),SHOP_INTRO:h(v.shopIntro),
  BODY_MARK:preview?'data-home-preview':'',CART_MARK:preview?'hidden':'',ROBOTS:preview?'<meta name="robots" content="noindex, nofollow">':'',
  NOTICES:notices,BANNER:banner,DEMO_PAYMENT:!preview&&demoCod?'':'hidden',SAVED_LINK:preview?'':'<a href="/saved">Saved items</a>',POLICY_LINKS:policyLinks(db),ACCOUNT_LINK:accountLink?'<a href="/account">Demo account</a>':''};
 return template.replace(/%%([A-Z_]+)%%/g,(raw,key)=>Object.hasOwn(tags,key)?tags[key]:raw);
}

export function storefrontPanel(db,user){
 const s=storefrontState(db),d=s.draft,owner=user.role==='owner';
 const hidden=(name,value)=>`<input type="hidden" name="${name}" value="${h(value)}">`;
 const common=hidden('csrf',user.csrf)+hidden('version',s.version);
 const input=(name,label,length,required=false)=>`<label>${label}<input name="${name}" maxlength="${length}" value="${h(d[name])}" ${required?'required':''}></label>`;
 const check=(name,label)=>`<label><input type="checkbox" name="${name}" ${d[name]?'checked':''}> ${label}</label>`;
 const select=(name,label)=>`<label>${label}<select name="${name}">${Object.entries(links).map(([k,l])=>`<option value="${k}" ${d[name]===k?'selected':''}>${l}</option>`).join('')}</select></label>`;
 const history=db.prepare('SELECT version,actor,at FROM storefront_history ORDER BY version DESC LIMIT 20').all();
 return `<p>Working draft v${s.version} · Published v${s.publishedVersion} · ${JSON.stringify(d)===JSON.stringify(s.published)?'No pending edits':'Unpublished changes'}</p>
 <p>Save first, then <a href="/admin/storefront/preview">preview the draft homepage</a>. Only published changes reach shoppers.</p>
 <form method="post" action="/admin/storefront-save">${common}
 <fieldset><legend>Homepage and search appearance</legend>
 ${input('title','Page title',75,true)}${input('description','Search description',180,true)}
 ${input('shopHeading','Shop heading',70,true)}${input('shopIntro','Shop description',160,true)}</fieldset>
 <fieldset><legend>Optional announcement strip</legend>${check('announcementEnabled','Show announcement')}
 ${input('announcement','Announcement text',110)}${select('announcementLink','Announcement destination')}</fieldset>
 <fieldset><legend>Optional banner</legend>${check('bannerEnabled','Show banner')}
 ${input('bannerTitle','Banner title',72)}${input('bannerCopy','Banner text',190)}${input('bannerLabel','Banner button label',32)}${select('bannerLink','Banner destination')}</fieldset>
 <button>Save homepage draft</button></form>
 ${owner?`<form method="post" action="/admin/storefront-publish">${common}<button>Publish homepage</button></form>`:''}
 <h2>Recent published versions</h2>
 <ol>${history.map(r=>`<li>Version ${r.version} · ${h(r.actor??'Initial defaults')} · ${h(r.at)} UTC
 ${owner?`<form method="post" action="/admin/storefront-restore">${common}${hidden('from',r.version)}<button>Restore v${r.version} to draft</button></form>`:''}</li>`).join('')}</ol>`;
}
