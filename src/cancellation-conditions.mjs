import {audit,fail,transaction} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';

export const cancellationSettingsPath='/admin/cancellation-conditions';
const maxNotes=1200;

export function migrateCancellationConditions(db){
 db.exec(`
  CREATE TABLE IF NOT EXISTS cancellation_condition_versions(
   revision INTEGER PRIMARY KEY CHECK(revision>=1),
   window_minutes INTEGER NOT NULL CHECK(window_minutes BETWEEN 0 AND 10080),
   notes TEXT NOT NULL
  ) STRICT;
  INSERT OR IGNORE INTO cancellation_condition_versions VALUES(1,0,'');
  CREATE TABLE IF NOT EXISTS cancellation_condition_draft(
   id INTEGER PRIMARY KEY CHECK(id=1),
   version INTEGER NOT NULL CHECK(version>=1),
   window_minutes INTEGER NOT NULL CHECK(window_minutes BETWEEN 0 AND 10080),
   notes TEXT NOT NULL
  ) STRICT;
  INSERT OR IGNORE INTO cancellation_condition_draft VALUES(1,1,0,'');
  CREATE TABLE IF NOT EXISTS cancellation_request_conditions(
   order_id TEXT PRIMARY KEY REFERENCES buyer_cancel_requests(order_id),
   revision INTEGER NOT NULL REFERENCES cancellation_condition_versions(revision)
  ) STRICT;
 `);
}
export function currentCancellationConditions(db){
 return db.prepare('SELECT * FROM cancellation_condition_versions ORDER BY revision DESC LIMIT 1').get();
}
export function requestCancellationConditions(db,id){
 return db.prepare(`SELECT v.* FROM cancellation_request_conditions c JOIN cancellation_condition_versions v
  ON v.revision=c.revision WHERE c.order_id=?`).get(id)??null;
}
export function deadlineForCancellation(order,conditions){
 if(!conditions.window_minutes)return null;
 return Date.parse(order.created_at.replace(' ','T')+'Z')+conditions.window_minutes*60_000;
}
export function cancellationWindowOpen(order,conditions,now){
 const deadline=deadlineForCancellation(order,conditions);
 return deadline===null||now<deadline;
}

export function cancellationConditionsText(conditions,product=false){
 const window=conditions.window_minutes;
 return `<ul>
 ${product?'':'<li>These conditions apply to the entire demo order.</li>'}
 <li>${window?`Send the request within ${window} minute${window===1?'':'s'} of placing the order and before packing starts.`:'Send the request before packing starts.'}</li>
 <li>Submitting a request does not cancel the order. The owner reviews it, and packing can close a pending request.</li>
 </ul>${conditions.notes?`<div class="policy-text"><p>${h(conditions.notes)}</p></div>`:''}`;
}
function getDraft(db){return db.prepare('SELECT * FROM cancellation_condition_draft WHERE id=1').get();}
const differs=(a,b)=>a.window_minutes!==b.window_minutes||a.notes!==b.notes;
function requireOwner(user){if(user.role!=='owner')throw fail(403,'Only the owner can edit cancellation conditions.');}

export function saveCancellationConditions(db,user,form,action){
 requireOwner(user);
 return transaction(db,()=>{
  const draft=getDraft(db);
  if(form.get('version')!==String(draft.version))throw fail(409,'The draft changed. Reopen cancellation conditions before editing.');
  const version=draft.version+1;
  if(action==='save'){
   const raw=form.get('window_minutes')??'',window=Number(raw);
   const notes=(form.get('notes')??'').replace(/\r\n?/g,'\n').trim();
   if(!/^[0-9]{1,5}$/.test(raw)||window>10080)throw fail(422,'Enter a request window from 0 to 10,080 minutes.');
   if(notes.length>maxNotes||Buffer.byteLength(notes)>3600||/[\x00-\x08\x0b-\x1f\x7f]/.test(notes))
    throw fail(422,'Enter plain-text conditions up to 1,200 characters.');
   db.prepare('UPDATE cancellation_condition_draft SET version=?,window_minutes=?,notes=? WHERE id=1').run(version,window,notes);
  }else if(action==='publish'){
   const published=currentCancellationConditions(db);
   if(form.get('reviewed')!=='on'||!differs(draft,published))throw fail(422,'Save a change and confirm you reviewed the draft before publishing.');
   db.prepare('INSERT INTO cancellation_condition_versions VALUES(?,?,?)').run(published.revision+1,draft.window_minutes,draft.notes);
   db.prepare('UPDATE cancellation_condition_draft SET version=? WHERE id=1').run(version);
  }else throw fail(404,'Action not found.');
  audit(db,user.name,'cancellation-conditions-'+action,'orders',version);
 });
}
export function cancellationConditionsPanel(db,user){
 requireOwner(user);
 const draft=getDraft(db),published=currentCancellationConditions(db),path=cancellationSettingsPath;
 const hidden=`<input type="hidden" name="csrf" value="${h(user.csrf)}"><input type="hidden" name="version" value="${draft.version}">`;
 return `<p><a href="/admin/orders">Back to Demo orders</a></p>
 <p>Applies to new signed-in whole-order requests. Existing requests keep the version the customer saw. A time limit affects submission only, not how long you have to act on a pending request.</p>
 <p><a href="${path}/rules">Manage reusable product rules</a></p>
 <div class="cancellation-grid">
 <section><h2>Edit draft</h2><form action="${path}/save" method="post">${hidden}
 <label>Request window in minutes after ordering (0 means until packing starts)<input name="window_minutes" type="number" min="0" max="10080" required value="${draft.window_minutes}"></label>
 <label>Extra instructions for customers (optional)<textarea name="notes" maxlength="${maxNotes}" rows="5">${h(draft.notes)}</textarea></label>
 <p>Extra instructions are displayed as text. Only the request window and packing status are enforced automatically.</p><button>Save draft</button></form>
 <h3>Saved draft preview</h3>${cancellationConditionsText(draft)}
 ${differs(draft,published)?`<form action="${path}/publish" method="post">${hidden}
 <label class="policy-confirm"><input type="checkbox" name="reviewed" required> I reviewed this preview and want customers to see it.</label><button>Publish conditions</button></form>`:'<p>The saved draft matches the published conditions.</p>'}
 </section><section><h2>Published conditions · Version ${published.revision}</h2>${cancellationConditionsText(published)}</section></div>`;
}

