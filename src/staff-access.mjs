import {audit,fail,transaction} from './catalogue.mjs';
import {createLocalTicket} from './access.mjs';
import {escapeHtml as h} from '../public/html.mjs';

const maxStaff=20;
const namePattern=/^[a-z][a-z0-9-]{0,31}$/;
const path='/admin/staff-access';
export function migrateStaffAccess(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS staff_access (
  actor TEXT PRIMARY KEY REFERENCES operators(name),
  disabled INTEGER NOT NULL CHECK(disabled IN (0,1)),
  version INTEGER NOT NULL CHECK(version>=1)
 ) STRICT;
 CREATE TABLE IF NOT EXISTS recent_owner_auth (
  session_hash TEXT PRIMARY KEY REFERENCES sessions(hash) ON DELETE CASCADE,
  until_ms INTEGER NOT NULL
 ) STRICT;`);
}

function owner(user){
 if(user.role!=='owner')throw fail(403,'Only the owner can manage staff access.');
}
export function recentOwnerAuth(db,user,hash){
 return !!db.prepare(`SELECT 1 FROM recent_owner_auth r JOIN sessions s ON s.hash=r.session_hash
  JOIN operators o ON o.name=s.actor WHERE s.hash=? AND s.actor=? AND o.role='owner' AND min(r.until_ms,s.expires)>?`)
  .get(hash,user.name,Date.now());
}

export function manageStaff(db,user,hash,form){
 owner(user);
 return transaction(db,()=>{
  if(!recentOwnerAuth(db,user,hash))throw fail(403,'Sign in again as owner before changing staff access.');
  const name=(form.get('name')??'').trim(),action=form.get('action');
  if(!namePattern.test(name))throw fail(422,'Use a short name starting with a lowercase letter, with only lowercase letters, numbers or hyphens.');
  const row=db.prepare(`SELECT o.role,coalesce(s.disabled,0) disabled,coalesce(s.version,0) version
   FROM operators o LEFT JOIN staff_access s ON s.actor=o.name WHERE o.name=?`).get(name);
  if(action==='create'){
   if(row)throw fail(409,'That operator name already exists. Use a different name or open the existing staff entry.');
   if(db.prepare("SELECT count(*) AS n FROM operators WHERE role='staff'").get().n>=maxStaff)
    throw fail(409,'This demo supports up to 20 staff records.');
   db.prepare("INSERT INTO operators VALUES(?,'staff')").run(name);
   audit(db,user.name,'staff-added',name,0);
   const code=createLocalTicket(db,name,user.name);
   return {name,code};
  }
  if(!row||row.role!=='staff')throw fail(404,'Staff operator not found.');
  if(form.get('version')!==String(row.version))throw fail(409,'Staff access changed. Reopen the staff list and try again.');
  if(action==='ticket'){
   if(row.disabled)throw fail(409,'Restore access before generating another code.');
   const code=createLocalTicket(db,name,user.name);
   return {name,code};
  }
  const disabled=action==='disable'?1:action==='enable'?0:null;
  if(disabled===null)throw fail(422,'Choose a staff access action.');
  if(disabled===row.disabled)throw fail(409,'Staff access has already changed.');
  db.prepare(`INSERT INTO staff_access VALUES(?,?,?)
   ON CONFLICT(actor) DO UPDATE SET disabled=excluded.disabled,version=excluded.version`).run(name,disabled,row.version+1);
  db.prepare('DELETE FROM sessions WHERE actor=?').run(name);
  db.prepare('DELETE FROM tickets WHERE actor=?').run(name);
  audit(db,user.name,disabled?'staff-disabled':'staff-enabled',name,row.version+1);
  return null;
 });
}

export function staffPanel(db,user,hash){
 owner(user);
 const canChange=recentOwnerAuth(db,user,hash);
 const rows=db.prepare(`SELECT o.name,coalesce(s.disabled,0) disabled,coalesce(s.version,0) version
  FROM operators o LEFT JOIN staff_access s ON s.actor=o.name WHERE o.role='staff' ORDER BY o.name`).all();
 const hidden=(name,value)=>`<input name="${name}" type="hidden" value="${h(value)}">`;
 const action=(row,key,label)=>`<form method="post">${hidden('csrf',user.csrf)}${hidden('name',row.name)}${hidden('version',row.version)}
  ${hidden('action',key)}<button type="submit">${label}</button></form>`;
 return `<p><a href="/admin/operations">Back to Store operations</a></p>
 <p>Local demo only. Staff can edit drafts and work on orders, but cannot publish or make owner decisions.</p>
 <p>Disabling access signs a staff operator out and invalidates any unused code. Restoring access does not issue a new code.</p>
 ${canChange?'': '<p>To make changes, <a href="/admin/login">sign in again as owner</a> and return here within five minutes.</p>'}
 ${canChange&&rows.length<maxStaff?`<h2>Add staff</h2><form method="post">${hidden('csrf',user.csrf)}${hidden('action','create')}
 <label>Staff operator name<input name="name" required pattern="[a-z][a-z0-9\\-]{0,31}" maxlength="32" autocomplete="off"></label>
 <p>Start with a lowercase letter. Use only lowercase letters, numbers and hyphens.</p><button>Add staff and generate code</button></form>`:''}
 <h2>Staff operators</h2><p>${rows.length} staff record(s). Demo limit for adding staff: ${maxStaff}.</p>
 ${rows.length?`<div class="operations-grid">${rows.map(row=>`<section aria-labelledby="staff-${h(row.name)}">
 <h3 id="staff-${h(row.name)}">${h(row.name)}</h3><p>${row.disabled?'Access disabled':'Access enabled'}</p>
 ${!canChange?'':row.disabled?action(row,'enable','Restore access'):action(row,'ticket','Generate new code')+action(row,'disable','Disable access')}
 </section>`).join('')}</div>`:'<p>No staff operators yet.</p>'}`;
}

export function staffCodePanel({name,code}){
 return `<p>For <strong>${h(name)}</strong>. The code is shown once, can be used only once, and expires in five minutes.</p>
 <p>Give it only to that staff member for local Admin sign-in. Nothing is sent automatically. A newer code invalidates this one.</p>
 <p><code class="recovery-code">${h(code)}</code></p><p><a href="${path}">Return to staff access</a></p>`;
}
