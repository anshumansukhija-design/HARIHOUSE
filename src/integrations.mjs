import {audit,fail,transaction} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';
import {publicOrigin} from './sitemap.mjs';

const host=/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/i;
const email=/^[a-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const definitions={
 'google-signin':{title:'Google sign-in',fields:{clientId:'Google web client ID',callback:'Planned redirect URL'},refs:['HARI_GOOGLE_CLIENT_SECRET'],blocker:'Implement and verify account linking, callback, state and nonce before enabling Google sign-in.'},
 'ga4':{title:'Google Analytics 4',fields:{measurementId:'GA4 measurement ID'},refs:[],blocker:'Verify consent and the event allowlist before any browser tag or analytics requests are enabled.'},
 'search':{title:'Search Console',fields:{property:'HTTPS URL-prefix property origin'},refs:[],blocker:'Verify property ownership and the public domain before submission. No Search Console request is made here.'},
 'smtp':{title:'Production SMTP',fields:{host:'SMTP host',port:'Port (465 or 587)',tls:'Encryption: implicit or starttls',sender:'Verified From address'},refs:['HARI_SMTP_USERNAME','HARI_SMTP_PASSWORD'],blocker:'Verify TLS, domain ownership and sender permissions in a separate provider test. Local capture tests are not production verification.'},
 'payments':{title:'Razorpay test setup',fields:{keyId:'Razorpay test key ID'},refs:['HARI_RAZORPAY_TEST_SECRET','HARI_RAZORPAY_TEST_WEBHOOK_SECRET'],blocker:'Verify sandbox orders, signed webhooks and refunds before any payment method is enabled.'}
};
const references=[...new Set(Object.values(definitions).flatMap(d=>d.refs))];

export function integrationPresence(env){
 const r={};
 for(const key of references)r[key]=typeof env?.[key]==='string'&&env[key].trim().length>0;
 return Object.freeze(r);
}
export function migrateIntegrations(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS integration_settings(
  id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL CHECK(revision>=1),
  payload TEXT NOT NULL
 ) STRICT;
 CREATE TABLE IF NOT EXISTS integration_checks(
  id INTEGER PRIMARY KEY,
  provider TEXT NOT NULL REFERENCES integration_settings(id),
  revision INTEGER NOT NULL,
  actor TEXT NOT NULL REFERENCES operators(name),
  result TEXT NOT NULL CHECK(result IN ('needs-setup','local-pass')),
  at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
 ) STRICT;`);
 const seed=db.prepare("INSERT OR IGNORE INTO integration_settings VALUES(?,1,'{}')");
 for(const key of Object.keys(definitions))seed.run(key);
}
function read(db,id){
 if(typeof id!=='string'||!Object.hasOwn(definitions,id))throw fail(404,'Integration not found.');
 const r=db.prepare('SELECT * FROM integration_settings WHERE id=?').get(id);
 return {revision:r.revision,data:JSON.parse(r.payload)};
}
function text(form,name){
 const value=(form.get(name)??'').trim();
 if(value.length>220||/[\x00-\x1f\x7f]/.test(value))throw fail(422,'Check the fields and their character limits.');
 return value;
}
function safeFields(id,form){
 const keys=Object.keys(definitions[id].fields);
 for(const [key] of form)if(!['csrf','revision',...keys].includes(key)||form.getAll(key).length!==1)
  throw fail(422,'Only the displayed non-secret settings may be saved.');
 const value=Object.fromEntries(keys.map(k=>[k,text(form,k)]));
 const {clientId,callback,measurementId,property,port,tls,sender,keyId}=value;
 if(id==='google-signin'){
  if(clientId&&!/^[a-z0-9-]{5,120}\.apps\.googleusercontent\.com$/i.test(clientId))throw fail(422,'Use a Google web client ID.');
  if(callback){
   let u;try{u=new URL(callback);}catch{}
   if(!u||!publicOrigin(u.origin)||u.username||u.password||u.search||u.hash||u.pathname!=='/auth/google/callback')
    throw fail(422,'Use an HTTPS origin with the planned /auth/google/callback path.');
  }
 }
 if(id==='ga4'&&measurementId&&!/^G-[A-Z0-9]{6,20}$/.test(measurementId))throw fail(422,'Use a GA4 measurement ID beginning with G-.');
 if(id==='search'&&property&&!publicOrigin(property))throw fail(422,'Use an HTTPS property origin without a path.');
 if(id==='smtp'){
  if(value.host&&!host.test(value.host))throw fail(422,'Use a hostname, not a URL or IP address.');
  if(port&&port!=='465'&&port!=='587')throw fail(422,'Use port 465 or 587.');
  if(tls&&!['implicit','starttls'].includes(tls))throw fail(422,'Use implicit or starttls encryption.');
  if(port&&tls&&((port==='465')!==(tls==='implicit')))throw fail(422,'Use implicit TLS with 465 and STARTTLS with 587.');
  if(sender&&!email.test(sender))throw fail(422,'Enter a valid sender address.');
 }
 if(id==='payments'&&keyId&&!/^rzp_test_[a-zA-Z0-9]{5,60}$/.test(keyId))throw fail(422,'Only Razorpay test key IDs are accepted here.');
 return value;
}
export function integrationChecks(db,id,data,{origin,refs,smtpCapturePort}){
 const base=Object.entries(definitions[id].fields).map(([k,label])=>({label,ok:Boolean(data[k])}));
 if(id==='google-signin')base.push({label:'Planned callback matches deployment origin',ok:Boolean(origin&&data.callback===origin+'/auth/google/callback')});
 if(id==='search'){
  base.push({label:'Property matches deployment origin',ok:Boolean(origin&&publicOrigin(data.property)===origin)});
  base.push({label:'Automatic sitemap enabled for this origin',ok:Boolean(origin&&db.prepare('SELECT enabled FROM sitemap_state WHERE id=1').get()?.enabled)});
 }
 if(id==='smtp'&&smtpCapturePort!==null)base.push({label:'Separate local SMTP capture port configured (not a production test)',ok:true});
 for(const ref of definitions[id].refs)base.push({label:'Deployment secret reference: '+ref,ok:refs[ref]===true});
 return base;
}
export function changeIntegration(db,user,id,form,action,ctx){
 if(user.role!=='owner')throw fail(403,'Only the owner can change or check integration settings.');
 return transaction(db,()=>{
  const r=read(db,id);
  if(form.get('revision')!==String(r.revision))throw fail(409,'Integration settings changed. Reopen the form.');
  if(action==='save'){
   const data=safeFields(id,form),v=r.revision+1;
   db.prepare('UPDATE integration_settings SET revision=?,payload=? WHERE id=?').run(v,JSON.stringify(data),id);
   audit(db,user.name,'integration-settings-save',id,v);
  }else if(action==='check'){
   const checks=integrationChecks(db,id,r.data,ctx);
   const summary=checks.every(c=>c.ok)?'local-pass':'needs-setup';
   db.prepare('INSERT INTO integration_checks(provider,revision,actor,result) VALUES(?,?,?,?)').run(id,r.revision,user.name,summary);
   audit(db,user.name,'integration-local-check',id,r.revision);
  }else throw fail(404,'Integration action not found.');
 });
}
export function integrationPanel(db,user,id=null,ctx){
 const cards=Object.entries(definitions).map(([key,v])=>`<li><a href="/admin/integrations/${key}">${v.title}</a> · Not connected</li>`).join('');
 if(!id)return `<p>Configuration and synthetic local checks only. No live accounts are connected. No settings here enable a provider.</p><ul>${cards}</ul>`;
 const d=definitions[id],s=read(db,id),owner=user.role==='owner';
 const list=integrationChecks(db,id,s.data,ctx);
 const fr=`<input type="hidden" name="csrf" value="${h(user.csrf)}"><input type="hidden" name="revision" value="${s.revision}">`;
 const checked=db.prepare('SELECT revision,actor,result,at FROM integration_checks WHERE provider=? ORDER BY id DESC LIMIT 1').get(id);
 const localPayload={event:'add_to_cart',currency:'INR',value:249,items:[{item_id:'DEMO-POT',quantity:1}]};
 return `<p><a href="/admin/integrations">Back to integrations</a></p><h2>${d.title}</h2><p><strong>Not connected.</strong> ${d.blocker}</p>
 <p>Saved revision ${s.revision}. Do not enter secret values in Admin.</p>
 ${owner?`<form method="post" action="/admin/integrations/${id}/save">${fr}
 ${Object.entries(d.fields).map(([name,label])=>`<label>${label}<input name="${name}" value="${h(s.data[name]??'')}" maxlength="220" autocomplete="off"></label>`).join('')}
 <button>Save integration settings</button></form>
 <form method="post" action="/admin/integrations/${id}/check">${fr}<button>Run local readiness check</button></form>`:''}
 ${id==='google-signin'&&ctx.origin?`<p>Planned callback: <code>${h(ctx.origin)}/auth/google/callback</code>. No callback is enabled.</p>`:''}
 ${id==='smtp'?'<p><a href="/admin/messages">Open the separate local SMTP capture test</a></p>':''}
 <h2>Current local checks</h2>
 <ul>${list.map(c=>`<li>${h(c.label)}: ${c.ok?'Present or matches':'Missing or does not match'}</li>`).join('')}</ul>
 <p>${checked?`Last local check: ${checked.result==='local-pass'?'Local checks passed':'Needs setup'} · Revision ${checked.revision} · ${h(checked.at)} UTC${checked.revision!==s.revision?' · Previous revision':''}`:'No local check recorded.'}</p>
 ${id==='ga4'?'<h2>Synthetic event preview (not sent)</h2><pre>'+h(JSON.stringify(localPayload,null,2))+'</pre>':''}`;
}
