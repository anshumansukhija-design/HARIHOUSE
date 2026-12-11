import {audit,fail,transaction} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';
import {sampleSender,sampleRecipient,sendLocalSample} from './smtp-sample.mjs';

const templates={
 placed:{title:'Order confirmation',status:'Placed',subject:'Order [[order_reference]] received',body:'Your [[store_name]] demo order is [[status]].\n[[demo_note]]'},
 dispatched:{title:'Dispatch update',status:'Dispatched',subject:'Demo order [[order_reference]] has a dispatch update',body:'Your demo order is now [[status]].\n[[demo_note]]'},
 support:{title:'Support reply',status:'Support updated',subject:'An update for demo order [[order_reference]]',body:'There is an update from [[store_name]]: [[status]].\n[[demo_note]]'},
 returns:{title:'Return decision',status:'Return reviewed',subject:'Return update for demo order [[order_reference]]',body:'Your request status is [[status]].\n[[demo_note]]'}
};
const vars=new Set(['store_name','order_reference','status','demo_note']);

export function migrateMessages(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS demo_message_templates(
  event TEXT PRIMARY KEY,
  revision INTEGER NOT NULL CHECK(revision>=1),
  subject TEXT NOT NULL,
  body TEXT NOT NULL
 ) STRICT;
 CREATE TABLE IF NOT EXISTS demo_smtp_tests(
  id INTEGER PRIMARY KEY,
  event TEXT NOT NULL REFERENCES demo_message_templates(event),
  revision INTEGER NOT NULL,
  actor TEXT NOT NULL REFERENCES operators(name),
  started_ms INTEGER NOT NULL,
  outcome TEXT NOT NULL CHECK(outcome IN ('pending','accepted','failed'))
 ) STRICT;`);
 const seed=db.prepare('INSERT OR IGNORE INTO demo_message_templates VALUES(?,1,?,?)');
 for(const [event,v] of Object.entries(templates))seed.run(event,v.subject,v.body);
}
function template(db,event){
 if(typeof event!=='string'||!Object.hasOwn(templates,event))throw fail(404,'Demo message template not found.');
 return db.prepare('SELECT * FROM demo_message_templates WHERE event=?').get(event);
}
function checked(raw,kind,max){
 const s=(raw??'').trim().replace(/\r\n/g,'\n');
 if(!s||s.length>max||/[\x00-\x08\x0b-\x1f\x7f]/.test(s)||(kind==='subject'&&/[\n\t]/.test(s)))
  throw fail(422,'Check the message '+kind+' and its character limit.');
 for(const m of s.matchAll(/\[\[([^\]]*)\]\]/g))if(!vars.has(m[1]))throw fail(422,'Use only the supported template fields.');
 if(/\[\[|\]\]/.test(s.replace(/\[\[[a-z_]+\]\]/g,'')))throw fail(422,'Check the template field brackets.');
 return s;
}
export function saveMessage(db,user,event,form){
 if(!['owner','staff'].includes(user.role))throw fail(403,'Staff access required.');
 return transaction(db,()=>{
  const t=template(db,event);
  if(form.get('revision')!==String(t.revision))throw fail(409,'This template changed. Reopen it before saving.');
  const subject=checked(form.get('subject'),'subject',120);
  const body=checked(form.get('body'),'body',3000);
  const revision=t.revision+1;
  db.prepare('UPDATE demo_message_templates SET subject=?,body=?,revision=? WHERE event=?').run(subject,body,revision,event);
  audit(db,user.name,'demo-template-save',event,revision);
 });
}
function render(t){
 const sample={store_name:'Hari House',order_reference:'SAMPLE-1042',status:templates[t.event].status,
  demo_note:'This is a sample only. No payment was taken and nothing will ship.'};
 const expand=v=>v.replace(/\[\[([a-z_]+)\]\]/g,(_,k)=>sample[k]);
 return {subject:expand(t.subject),body:expand(t.body)};
}
export async function testMessage(db,user,event,form,port,now){
 if(user.role!=='owner')throw fail(403,'Only the owner can run a local SMTP capture test.');
 if(port===null)throw fail(422,'Configure a local SMTP capture port before running a test.');
 const flight=transaction(db,()=>{
  const t=template(db,event);
  if(form.get('revision')!==String(t.revision))throw fail(409,'This template changed. Preview it again before testing.');
  const start=now();
  if(db.prepare('SELECT 1 FROM demo_smtp_tests WHERE started_ms>? LIMIT 1').get(start-8000))
   throw fail(429,'Wait a few seconds before another local SMTP test.');
  const id=db.prepare("INSERT INTO demo_smtp_tests(event,revision,actor,started_ms,outcome) VALUES(?,?,?,?,'pending')")
   .run(event,t.revision,user.name,start).lastInsertRowid;
  return {id,message:render(t)};
 });
 let outcome='failed';
 try{await sendLocalSample(port,flight.message);outcome='accepted';}catch{}
 db.prepare('UPDATE demo_smtp_tests SET outcome=? WHERE id=?').run(outcome,flight.id);
 return outcome;
}
export function messagesPanel(db,user,event=null,port=null){
 const items=db.prepare('SELECT event,revision FROM demo_message_templates ORDER BY event').all();
 const active=event?template(db,event):null, sample=active?render(active):null;
 const logs=db.prepare('SELECT event,revision,actor,started_ms,outcome FROM demo_smtp_tests ORDER BY id DESC LIMIT 15').all();
 const hidden=active?`<input type="hidden" name="csrf" value="${h(user.csrf)}"><input type="hidden" name="revision" value="${active.revision}">`:'';
 return `<p>These templates are for previews and local tests only. Order events do not send mail.</p>
 <ul>${items.map(t=>`<li><a href="/admin/messages/${h(t.event)}">${templates[t.event].title}</a> · Version ${t.revision}</li>`).join('')}</ul>
 <h2>SMTP capture setup</h2><p>${port===null?'Not configured. Preview still works.':'Local capture endpoint: 127.0.0.1:'+port+'.'}
 Uses ${h(sampleSender)} → ${h(sampleRecipient)}; there is no real recipient, relay or password field.</p>
 ${active?`<h2>${templates[active.event].title} draft</h2>
 <p>Supported fields: ${[...vars].map(v=>'<code>[['+v+']]</code>').join(', ')}. Save edits to update the sample.</p>
 <form method="post" action="/admin/messages/${h(active.event)}/save">${hidden}
 <label>Subject<input name="subject" maxlength="120" required value="${h(active.subject)}"></label>
 <label>Plain-text body<textarea name="body" maxlength="3000" rows="8" required>${h(active.body)}</textarea></label>
 <button>Save message draft</button></form>
 <h2>Synthetic preview</h2><p><strong>${h(sample.subject)}</strong></p><p class="support-message">${h(sample.body)}</p>
 ${user.role==='owner'&&port!==null?`<form method="post" action="/admin/messages/${h(active.event)}/test">${hidden}<button>Send to local test inbox</button></form>`:''}`:''}
 <h2>Recent local SMTP tests</h2>
 ${logs.length?`<ol>${logs.map(l=>`<li>${templates[l.event]?.title??'Message'} v${l.revision} · ${h(l.actor)} · ${h(new Date(l.started_ms).toISOString())} ·
 ${l.outcome==='accepted'?'Accepted by local capture':l.outcome==='failed'?'Local SMTP test failed':'In progress'}</li>`).join('')}</ol>`:'<p>No local SMTP tests yet.</p>'}`;
}
