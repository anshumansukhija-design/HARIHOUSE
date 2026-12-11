import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createApp,openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const jpeg=Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAADAAQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDmaKKK9Q+GP//Z','base64');
test('photo bytes and alt text are private until the owner publishes, and old photos survive staged removal',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-photo-')),dbPath=join(dir,'test.sqlite'),db=openDatabase(dbPath),server=createApp({dbPath});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));db.close();await rm(dir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+server.address().port;
 const get=(path,u={})=>fetch(base+path,{headers:{cookie:u.cookie??''}});
 const post=(path,data,u={})=>fetch(base+path,{method:'POST',headers:{cookie:u.cookie??'',origin:base},redirect:'manual',
   body:new URLSearchParams({csrf:u.csrf??'',...data})});
 const login=async(name,role)=>{
  const r=await post('/admin/login',{code:issueTicket(db,name,role)});
  const cookie=r.headers.get('set-cookie').split(';')[0];
  const html=await (await get('/admin',{cookie})).text();
  return {cookie,csrf:html.match(/name="csrf" value="([^"]+)"/)[1]};
 };
 const owner=await login('photo-owner','owner'),staff=await login('photo-editor','staff');
 const upload=(u,body=jpeg,patch={})=>fetch(base+'/admin/photos/pot/upload',{method:'POST',headers:{
   origin:base,cookie:u?.cookie??'','Content-Type':'image/jpeg','X-Hari-CSRF':u?.csrf??'',
   'X-Hari-Photo-Version':'1','X-Hari-Photo-Alt':encodeURIComponent('Terracotta pot & saucer'),...patch},body});
 const media='/media/products/pot.jpg';
 assert.equal((await upload(null)).status,401);
 assert.equal((await upload(staff,jpeg,{'X-Hari-CSRF':'wrong'})).status,403);
 assert.equal((await upload(staff,Buffer.from('not an image'))).status,422);
 assert.equal((await upload(staff,jpeg,{'X-Hari-Photo-Alt':''})).status,422);
 const stored=await upload(staff);
 assert.equal(stored.status,200,await stored.clone().text());
 assert.equal((await upload(staff)).status,409);
 assert.equal((await get(media)).status,404);
 assert.equal((await get('/admin/photos/pot')).status,401);
 const draft=await get('/admin/photos/pot',staff);
 assert.equal(draft.headers.get('x-robots-tag'),'noindex');
 assert.deepEqual(Buffer.from(await draft.arrayBuffer()),jpeg);
 assert.equal((await post('/admin/pot/publish',{version:2},staff)).status,403);
 assert.equal((await post('/admin/pot/publish',{version:2},owner)).status,303);
 const published=await get(media);
 assert.equal(published.headers.get('content-type'),'image/jpeg');
 assert.equal(published.headers.get('x-content-type-options'),'nosniff');
 assert.deepEqual(Buffer.from(await published.arrayBuffer()),jpeg);
 assert.match(await (await get('/products/pot')).text(),/alt="Terracotta pot &amp; saucer"/);
 assert.equal((await (await get('/api/products')).json()).find(r=>r.id==='pot').photoAlt,'Terracotta pot & saucer');
 assert.equal((await post('/admin/photos/pot/remove',{version:3},staff)).status,303);
 assert.equal((await get('/admin/photos/pot',staff)).status,404);
 assert.equal((await get(media)).status,200);
 assert.equal((await post('/admin/pot/publish',{version:4},owner)).status,303);
 assert.equal((await get(media)).status,404);
});
