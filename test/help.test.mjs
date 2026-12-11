import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';

test('help is public but contact drafts require owner publication and can be removed',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-help-')),dbPath=join(dir,'demo.sqlite');
 const db=openDatabase(dbPath),server=createApp({dbPath,origin:null});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));db.close();await rm(dir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+server.address().port;
 const get=(path,u={})=>fetch(base+path,{headers:{cookie:u.cookie??''}});
 const read=async(path,u)=>await (await get(path,u)).text();
 const post=(path,data,u={})=>fetch(base+path,{method:'POST',redirect:'manual',headers:{origin:base,cookie:u.cookie??''},
   body:new URLSearchParams({csrf:u.csrf??'',...data})});
 const login=async(name,role)=>{
  const r=await post('/admin/login',{code:issueTicket(db,name,role)});
  assert.equal(r.status,303);
  const cookie=r.headers.get('set-cookie').split(';')[0];
  return {cookie,csrf:(await read('/admin',{cookie})).match(/name="csrf" value="([^"]+)"/)[1]};
 };
 const owner=await login('help-owner','owner'),staff=await login('help-staff','staff');
 const save='/admin/help/save',pub='/admin/help/publish',preview='/admin/help/preview';
 const fields={version:1,email:'help+store@example.invalid',phone:'+1 (202) 555-0100',hours:'10:00–17:00 IST',note:'Orders & plant care'};
 assert.match(await read('/'),/href="\/help">Help &amp; Contact/);
 assert.match(await read('/help'),/private tracking link/);
 assert.doesNotMatch(await read('/help'),/Contact Hari House|mailto:|tel:/);
 assert.equal((await get(preview)).status,401);
 assert.equal((await post(save,fields)).status,401);
 assert.equal((await post(save,fields,{...staff,csrf:'no'})).status,403);
 assert.equal((await post(save,{...fields,email:'too many@example.invalid'},staff)).status,422);
 assert.equal((await post(save,{...fields,phone:'call me'},staff)).status,422);
 assert.equal((await post(save,{...fields,email:'',phone:''},staff)).status,422);
 assert.equal((await post(save,fields,staff)).status,303);
 assert.equal((await post(save,fields,staff)).status,409);
 const draft=await get(preview,staff);
 assert.equal(draft.headers.get('x-robots-tag'),'noindex, nofollow');
 assert.match(await draft.text(),/Orders &amp; plant care/);
 assert.doesNotMatch(await read('/help'),/example\.invalid|mailto:|tel:/);
 assert.equal((await post(pub,{version:2},staff)).status,403);
 assert.equal((await post(pub,{version:2},owner)).status,303);
 const page=await read('/help');
 assert.match(page,/href="mailto:help\+store@example\.invalid"/);
 assert.match(page,/href="tel:\+12025550100"/);
 assert.match(page,/10:00–17:00 IST/);
 assert.match(page,/Orders &amp; plant care/);
 assert.equal((await post('/admin/sitemap-rebuild',{version:1},owner)).status,303);
 assert.match(await read('/admin/sitemap/download',owner),/<loc>https:\/\/harihouse\.example\/help<\/loc>/);
 assert.equal((await get('/sitemap.xml')).status,404);
 assert.equal((await post(save,{version:3},staff)).status,303);
 assert.match(await read('/help'),/mailto:/);
 assert.equal((await post(pub,{version:4},owner)).status,303);
 assert.doesNotMatch(await read('/help'),/Contact Hari House|mailto:|tel:/);
 assert.deepEqual(db.prepare('SELECT action FROM audit WHERE target=? ORDER BY id').all('help').map(r=>r.action),
  ['help-save','help-publish','help-save','help-publish']);
});
