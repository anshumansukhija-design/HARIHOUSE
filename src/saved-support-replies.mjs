import {audit,fail,transaction} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';

export const savedRepliesPath='/admin/support-replies';
export const maxSupportReply=500;
const activeLimit=40;
const labelled=/^[1-9][0-9]{0,8}$/;

export function migrateSavedReplies(db){
 db.exec(`
  CREATE TABLE IF NOT EXISTS saved_support_replies(
   id INTEGER PRIMARY KEY, title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 80),
   body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 500),
   revision INTEGER NOT NULL CHECK(revision>=1), archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1))
  ) STRICT;
  CREATE INDEX IF NOT EXISTS saved_support_replies_title ON saved_support_replies(archived,title,id);
 `);
}

function content(form){
 const title=(form.get('title')??'').trim(),body=(form.get('body')??'').replace(/\r\n?/g,'\n').trim();
 if(!title||title.length>80||/[\x00-\x1f\x7f]/.test(title))throw fail(422,'Enter a reply name up to 80 characters.');
 if(!body||body.length>maxSupportReply||/[\x00-\x08\x0b-\x1f\x7f]/.test(body))throw fail(422,'Enter a plain-text reply up to 500 characters.');
 return {title,body};
}

function getReply(db,id,canSeeArchive=false){
 if(!labelled.test(id??''))throw fail(404,'Saved reply not found.');
 const row=db.prepare('SELECT * FROM saved_support_replies WHERE id=?').get(Number(id));
 if(!row||row.archived&&!canSeeArchive)throw fail(404,'Saved reply not found.');
 return row;
}

function requireRoom(db){
 if(db.prepare('SELECT count(*) AS n FROM saved_support_replies WHERE archived=0').get().n>=activeLimit)
  throw fail(409,'Archive an active reply before adding another.');
}

export function editSavedReply(db,user,id,form,action){
 if(user.role!=='owner')throw fail(403,'Only the owner can manage saved replies.');
 return transaction(db,()=>{
  if(action==='create'){
   requireRoom(db);
   const {title,body}=content(form);
   const result=db.prepare('INSERT INTO saved_support_replies(title,body,revision) VALUES(?,?,1)').run(title,body);
   audit(db,user.name,'saved-support-reply-created',String(result.lastInsertRowid),1);
   return Number(result.lastInsertRowid);
  }
  const row=getReply(db,id,true);
  if(form.get('revision')!==String(row.revision))throw fail(409,'The reply changed. Reopen it and review the latest version.');
  if(action==='save'){
   if(row.archived)throw fail(409,'Restore this reply before editing.');
   const {title,body}=content(form);
   db.prepare('UPDATE saved_support_replies SET title=?,body=?,revision=revision+1 WHERE id=?').run(title,body,row.id);
  }else if(action==='archive'||action==='restore'){
   const archived=action==='archive'?1:0;
   if(row.archived===archived)throw fail(409,'This reply has already changed.');
   if(!archived)requireRoom(db);
   db.prepare('UPDATE saved_support_replies SET archived=?,revision=revision+1 WHERE id=?').run(archived,row.id);
  }else throw fail(404,'Action not found.');
  audit(db,user.name,'saved-support-reply-'+action,String(row.id),row.revision+1);
  return row.id;
 });
}

const fields=(row={})=>`<label>Reply name<input name="title" maxlength="80" required value="${h(row.title??'')}"></label>
 <label>Reply text<textarea name="body" maxlength="${maxSupportReply}" rows="5" required>${h(row.body??'')}</textarea></label>`;

export function savedRepliesPanel(db,user,id=null){
 const owner=user.role==='owner',path=savedRepliesPath;
 const csrf=`<input type="hidden" name="csrf" value="${h(user.csrf)}">`;
 if(id===null){
  const rows=db.prepare('SELECT id,title,archived FROM saved_support_replies WHERE archived=0 OR ?=1 ORDER BY archived,title,id').all(owner?1:0);
  return `<p><a href="/admin/support">Back to Order support</a></p>
 <p>Use these as starting points in a support case. Keep them generic: don’t include customer details, order references or promises you haven’t approved. Editing a saved reply never changes replies already posted.</p>
 ${rows.length?`<ul>${rows.map(r=>`<li><a href="${path}/${r.id}">${h(r.title)}</a>${r.archived?' · Archived':''}</li>`).join('')}</ul>`:'<p>No replies saved yet.</p>'}
 ${owner?`<h2>New saved reply</h2><form action="${path}/create" method="post">${csrf}${fields()}<button>Save new reply</button></form>`:''}`;
 }
 const row=getReply(db,id,owner),target=path+'/'+row.id;
 const hidden=csrf+`<input type="hidden" name="revision" value="${row.revision}">`;
 return `<p><a href="${path}">All saved replies</a></p><h2>${h(row.title)}${row.archived?' · Archived':''}</h2>
 <h3>Saved reply preview</h3><p class="support-message">${h(row.body)}</p>
 ${owner&&!row.archived?`<form action="${target}/save" method="post">${hidden}${fields(row)}<button>Save reply changes</button></form>`:''}
 ${owner?`<form action="${target}/${row.archived?'restore':'archive'}" method="post">${hidden}
 <button>${row.archived?'Restore saved reply':'Archive saved reply'}</button></form>`:''}`;
}

export function supportReplyPicker(db){
 const rows=db.prepare('SELECT id,title,body FROM saved_support_replies WHERE archived=0 ORDER BY title,id').all();
 if(!rows.length)return `<p><a href="${savedRepliesPath}">Saved support replies</a> · No replies saved yet.</p>`;
 return `<fieldset data-saved-reply hidden><legend>Use a saved reply</legend>
 <label for="saved-reply-chooser">Saved reply</label><select id="saved-reply-chooser"><option value="">Choose a reply</option>
 ${rows.map(r=>`<option value="${r.id}" data-reply="${h(r.body)}">${h(r.title)}</option>`).join('')}</select>
 <button type="button" data-copy-reply>Copy to reply draft</button><p role="status" data-reply-status></p>
 <p>The text is editable and is not sent until you submit the case form.</p></fieldset>
 <p><a href="${savedRepliesPath}">Browse saved support replies</a></p><script type="module" src="/support-reply-picker.js"></script>`;
}

