import {publishedPolicyRoutes} from './policies.mjs';
import {audit,fail,transaction} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';

const interval=6*60*60*1000;
const maxEntries=50000;
const maxBytes=50*1024*1024;
const demoOrigin='https://harihouse.example';
const safeSlug=/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

export function publicOrigin(value=process.env.HARI_PUBLIC_ORIGIN){
 if(typeof value!=='string'||!value)return null;
 try{
  const u=new URL(value);
  return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&u.pathname==='/'&&!u.search&&!u.hash&&
    /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*$/.test(u.hostname)&&
    !/\.(?:local|localhost|internal|test|invalid)$/.test(u.hostname)?u.origin:null;
 }catch{return null;}
}

export function migrateSitemap(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS sitemap_state(
  id INTEGER PRIMARY KEY CHECK(id=1),
  version INTEGER NOT NULL,
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
  products INTEGER NOT NULL CHECK(products IN (0,1)),
  guides INTEGER NOT NULL CHECK(guides IN (0,1)),
  dirty INTEGER NOT NULL CHECK(dirty IN (0,1)),
  built_ms INTEGER,
  signature TEXT,
  xml TEXT,
  url_count INTEGER,
  error TEXT
 ) STRICT;
 INSERT OR IGNORE INTO sitemap_state(id,version,enabled,products,guides,dirty) VALUES(1,1,0,1,1,1);
 CREATE TRIGGER IF NOT EXISTS sitemap_guide_insert AFTER INSERT ON growing_guides
  WHEN NEW.published IS NOT NULL BEGIN UPDATE sitemap_state SET dirty=1 WHERE id=1; END;
 CREATE TRIGGER IF NOT EXISTS sitemap_guide_publish AFTER UPDATE OF published,published_at ON growing_guides
  WHEN NEW.published IS NOT OLD.published OR NEW.published_at IS NOT OLD.published_at
  BEGIN UPDATE sitemap_state SET dirty=1 WHERE id=1; END;
 CREATE TRIGGER IF NOT EXISTS sitemap_guide_delete AFTER DELETE ON growing_guides
  WHEN OLD.published IS NOT NULL BEGIN UPDATE sitemap_state SET dirty=1 WHERE id=1; END;
 CREATE TRIGGER IF NOT EXISTS sitemap_listing_status AFTER UPDATE OF status,published_version ON listings
  WHEN NEW.status IS NOT OLD.status OR NEW.published_version IS NOT OLD.published_version
  BEGIN UPDATE sitemap_state SET dirty=1 WHERE id=1; END;
 CREATE TRIGGER IF NOT EXISTS sitemap_listing_insert AFTER INSERT ON listings
  WHEN NEW.status='active' BEGIN UPDATE sitemap_state SET dirty=1 WHERE id=1; END;
 CREATE TRIGGER IF NOT EXISTS sitemap_listing_delete AFTER DELETE ON listings
  WHEN OLD.status='active' BEGIN UPDATE sitemap_state SET dirty=1 WHERE id=1; END;
 CREATE TRIGGER IF NOT EXISTS sitemap_public_variant_insert AFTER INSERT ON published_variants
  BEGIN UPDATE sitemap_state SET dirty=1 WHERE id=1; END;
 CREATE TRIGGER IF NOT EXISTS sitemap_public_variant_delete AFTER DELETE ON published_variants
  BEGIN UPDATE sitemap_state SET dirty=1 WHERE id=1; END;
 CREATE TRIGGER IF NOT EXISTS sitemap_home_publish AFTER UPDATE OF published_version ON storefront_content
  WHEN NEW.published_version IS NOT OLD.published_version BEGIN UPDATE sitemap_state SET dirty=1 WHERE id=1; END;
 CREATE TRIGGER IF NOT EXISTS sitemap_policy_publish AFTER UPDATE OF published,published_at ON store_policies
  WHEN NEW.published IS NOT OLD.published OR NEW.published_at IS NOT OLD.published_at
  BEGIN UPDATE sitemap_state SET dirty=1 WHERE id=1; END;`);
}
const settings=db=>db.prepare('SELECT * FROM sitemap_state WHERE id=1').get();
const snapshotSignature=(origin,s)=>origin+'|'+s.products+'|'+s.guides+'|help-v1';
const xmlEncode=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'})[c]);
function mod(value){
 if(typeof value!=='string'||!value)return null;
 const ms=Date.parse(value.replace(' ','T')+'Z');
 return Number.isFinite(ms)?new Date(ms).toISOString():null;
}
function canonicalRows(db,s){
 const home=db.prepare('SELECT h.at FROM storefront_content c JOIN storefront_history h ON h.version=c.published_version WHERE c.id=1').get();
 const rows=[{path:'/',date:mod(home?.at)},{path:'/help',date:null},
  ...publishedPolicyRoutes(db).map(p=>({path:p.path,date:mod(p.publishedAt)}))];
 if(s.products)for(const p of db.prepare(`SELECT v.id FROM public_variants v LEFT JOIN product_search_settings s ON s.sku=v.id
   WHERE coalesce(s.published_noindex,0)=0 ORDER BY v.id LIMIT 50001`).all()){
  if(/^[a-z][a-z0-9-]{0,39}$/.test(p.id))rows.push({path:'/products/'+encodeURIComponent(p.id),date:null});
 }
 if(s.guides){
  rows.push({path:'/guides',date:null});
  for(const g of db.prepare('SELECT slug,published_at FROM growing_guides WHERE published IS NOT NULL ORDER BY slug LIMIT 50001').all()){
   if(g.slug.length<=60&&safeSlug.test(g.slug))rows.push({path:'/guides/'+encodeURIComponent(g.slug),date:mod(g.published_at)});
  }
 }
 const seen=new Set();
 return rows.filter(r=>!seen.has(r.path)&&seen.add(r.path));
}

export function sitemapDocument(db,origin,now,{force=false,encode=xmlEncode,privatePreview=false}={}){
 const current=settings(db);
 if(!origin||(!privatePreview&&!current.enabled))return {status:404,xml:null};
 const signature=snapshotSignature(origin,current);
 if(!force&&!current.dirty&&current.xml&&current.signature===signature&&current.built_ms+interval>now)return {status:200,xml:current.xml};
 try{
  return transaction(db,()=>{
   const s=settings(db);
   if(!privatePreview&&!s.enabled)return {status:404,xml:null};
   const sig=snapshotSignature(origin,s);
   const rows=canonicalRows(db,s);
   if(rows.length>maxEntries)throw fail(503,'This sitemap needs to be split before publishing.');
   const entries=rows.map(r=>`<url><loc>${encode(new URL(r.path,origin).href)}</loc>${r.date?'<lastmod>'+r.date+'</lastmod>':''}</url>`);
   const xml='<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'+entries.join('\n')+'\n</urlset>\n';
   if(Buffer.byteLength(xml)>maxBytes)throw fail(503,'This sitemap needs to be split before publishing.');
   db.prepare('UPDATE sitemap_state SET dirty=0,built_ms=?,signature=?,xml=?,url_count=?,error=NULL WHERE id=1')
    .run(now,sig,xml,rows.length);
   return {status:200,xml};
  });
 }catch(error){
  const current=settings(db);
  if(!privatePreview&&!current.enabled)return {status:404,xml:null};
  const activeSig=snapshotSignature(origin,current);
  db.prepare('UPDATE sitemap_state SET error=? WHERE id=1')
   .run(error.status===503?error.message:'Sitemap generation failed. The last good snapshot was retained.');
  // Never expose stale entries after a publication or scope change.
  if(!current.dirty&&current.signature===activeSig&&current.xml)return {status:200,xml:current.xml,stale:true};
  return {status:503,xml:null};
 }
}

export function generateAdminSitemap(db,user,form,origin,now){
 if(user.role!=='owner')throw fail(403,'Only the owner can generate the sitemap.');
 const s=settings(db);
 if(form.get('version')!==String(s.version))throw fail(409,'Sitemap settings changed. Reopen the settings before generating.');
 const result=sitemapDocument(db,origin??demoOrigin,now,{force:true,privatePreview:true});
 if(result.status===200&&!result.stale)audit(db,user.name,'sitemap-generate','sitemap',s.version);
 return result;
}

function downloadable(s,origin){
 return !s.dirty&&Boolean(s.xml)&&s.signature===snapshotSignature(origin??demoOrigin,s);
}

function downloadState(s,origin){
 const ready=downloadable(s,origin),needsRefresh=!ready&&Boolean(s.xml);
 return {ready,needsRefresh,label:ready?'Ready to download':needsRefresh?'Refresh needed':'Not generated yet'};
}
export function sitemapReadiness(db,origin){
 const s=settings(db);
 return {enabled:Boolean(s.enabled&&origin),...downloadState(s,origin)};
}
export function adminSitemapDownload(db,origin){
 const s=settings(db);
 if(!downloadable(s,origin))throw fail(409,'Generate the current sitemap before downloading.');
 return {xml:s.xml,filename:origin?'sitemap.xml':'hari-house-sitemap-demo.xml'};
}

export function robotsText(db,origin){
 const s=settings(db);
 if(!origin||!s.enabled)return 'User-agent: *\nDisallow: /\n';
 return 'User-agent: *\nDisallow: /admin\nDisallow: /track\nDisallow: /account\nDisallow: /api/\nSitemap: '+origin+'/sitemap.xml\n';
}

export function saveSitemapSettings(db,user,form,origin){
 if(user.role!=='owner')throw fail(403,'Only the owner can enable or configure the sitemap.');
 return transaction(db,()=>{
  const s=settings(db);
  if(form.get('version')!==String(s.version))throw fail(409,'Sitemap settings changed. Reopen the settings.');
  const enabled=Number(form.get('enabled')==='on');
  if(enabled&&!origin)throw fail(422,'A verified HTTPS public origin must be configured before enabling the sitemap.');
  const version=s.version+1;
  db.prepare('UPDATE sitemap_state SET enabled=?,products=?,guides=?,version=?,dirty=1,error=NULL WHERE id=1')
   .run(enabled,Number(form.get('products')==='on'),Number(form.get('guides')==='on'),version);
  audit(db,user.name,'sitemap-settings','sitemap',version);
 });
}
export function sitemapPanel(db,user,origin){
 const s=settings(db), rows=canonicalRows(db,s);
 const hidden=`<input type="hidden" name="csrf" value="${h(user.csrf)}"><input type="hidden" name="version" value="${s.version}">`;
 const check=(name,label,disabled=false)=>`<label><input name="${name}" type="checkbox" ${s[name]?'checked':''} ${disabled?'disabled':''}> ${label}</label>`;
 const {ready,needsRefresh,label:downloadStatus}=downloadState(s,origin);
 const how=ready?'This XML reflects the current published pages and sitemap settings.':[
  needsRefresh?'The previous file is not available to download because the published pages or settings changed.':'There is no saved XML file.',
  user.role==='owner'?'Choose Generate sitemap XML below.':'Ask the store owner to generate the XML.'
 ].join(' ');
 return `<p>${s.enabled&&origin?'Enabled for '+h(origin):'Off for this environment.'} ${!origin?'Configure an approved HTTPS origin at deployment.':''}</p>
 <p><strong>XML download: ${downloadStatus}</strong> · ${how}</p>
 ${s.error?`<p role="alert">Last generation attempt: ${h(s.error)}</p>`:''}
 ${s.built_ms!==null?`<p>Last successful generation: ${h(new Date(s.built_ms).toISOString())} · ${s.url_count} URLs</p>`:''}
 ${user.role==='owner'?`<form method="post" action="/admin/sitemap-save">${hidden}
  ${check('enabled','Enable automatic sitemap',!origin)}${check('products','Include published product pages')}${check('guides','Include published guides')}
  <button>Save sitemap settings</button></form>
  <form id="generate-xml" method="post" action="/admin/sitemap-rebuild">${hidden}<button>Generate sitemap XML</button></form>`:''}
 <h2 id="download-xml">Download XML</h2>
 <p>${origin?'The Admin download does not enable public indexing.':'Test files use harihouse.example and are not for submission.'}</p>
 ${ready?'<p><a class="pill" href="/admin/sitemap/download">Download sitemap XML</a></p>':''}
 <p>The homepage, Help page, and published policy pages are included when enabled. Private, transactional, and product pages marked noindex are excluded.</p>
 <h2>Read-only inclusion preview</h2><p>${rows.length} eligible URLs. Showing up to 50. This preview does not enable indexing.</p>
 <ol>${rows.slice(0,50).map(r=>`<li>${h(r.path)}</li>`).join('')}</ol>
 ${s.enabled&&origin?'<p><a href="/sitemap.xml">Open sitemap XML</a> · <a href="/robots.txt">Open robots.txt</a></p>':''}`;
}
