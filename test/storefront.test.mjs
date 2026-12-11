import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';

test('homepage drafts, protected preview, owner publishing and restore',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-content-')),dbPath=join(dir,'store.sqlite');
 const db=openDatabase(dbPath),app=createApp({dbPath});
 await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>app.close(resolve));db.close();await rm(dir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+app.address().port;
 const get=(path,u={cookie:''})=>fetch(base+path,{headers:{cookie:u.cookie}});
 const post=(path,fields,u={cookie:''},origin=base)=>fetch(base+path,{method:'POST',redirect:'manual',
  headers:{origin,cookie:u.cookie},body:new URLSearchParams({csrf:u.csrf??'',...fields})});
 const login=async(name,role)=>{
  const res=await post('/admin/login',{code:issueTicket(db,name,role)});
  assert.equal(res.status,303);
  const cookie=res.headers.get('set-cookie').split(';')[0];
  const page=await (await get('/admin',{cookie})).text();
  return {cookie,csrf:page.match(/name="csrf" value="([^"]+)"/)[1]};
 };
 const home=async()=>await (await get('/')).text();
 const initial=await home();
 assert.doesNotMatch(initial,/home-banner|home-announcement|PRIVATE DRAFT PREVIEW|%%[A-Z_]+%%/);
 assert.ok(initial.indexOf('Garden essentials')<initial.indexOf('Har ghar, kai ped.'));
 assert.equal((await get('/admin/storefront/preview')).status,401);
 const owner=await login('content-owner','owner'),staff=await login('content-staff','staff');
 const save={version:1,title:'Hari House & Spring',description:'Useful growing supplies',
  shopHeading:'Spring essentials',shopIntro:'Grow at home <script>alert(1)</script>',
  announcementEnabled:'on',announcement:'Check the growing plan',announcementLink:'#tree-planner',
  bannerEnabled:'on',bannerTitle:'Grow this weekend',bannerCopy:'Make some room for greenery.',
  bannerLabel:'Find supplies',bannerLink:'#shop'};
 assert.equal((await post('/admin/storefront-save',{...save,bannerLink:'https://example.invalid'},staff)).status,422);
 assert.equal((await post('/admin/storefront-save',save,staff,'https://example.invalid')).status,403);
 assert.equal((await post('/admin/storefront-save',save,staff)).status,303);
 assert.equal((await post('/admin/storefront-save',save,staff)).status,409);
 assert.equal(await home(),initial);
 const preview=await get('/admin/storefront/preview',staff);
 assert.equal(preview.status,200);
 assert.equal(preview.headers.get('x-robots-tag'),'noindex, nofollow');
 assert.equal(preview.headers.get('cache-control'),'no-store');
 const markup=await preview.text();
 assert.match(markup,/PRIVATE DRAFT PREVIEW/);
 assert.match(markup,/data-home-preview/);
 assert.match(markup,/id="openCart" class="pill outline" hidden/);
 assert.match(markup,/Grow this weekend/);
 assert.match(markup,/Check the growing plan/);
 assert.match(markup,/&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
 assert.doesNotMatch(markup,/<script>alert/);
 assert.equal((await post('/admin/storefront-publish',{version:2},staff)).status,403);
 assert.equal((await post('/admin/storefront-publish',{version:2},owner)).status,303);
 const published=await home();
 assert.match(published,/<title>Hari House &amp; Spring<\/title>/);
 assert.match(published,/Spring essentials/);
 assert.match(published,/Grow this weekend/);
 assert.doesNotMatch(published,/PRIVATE DRAFT PREVIEW|data-home-preview/);
 assert.equal((await post('/admin/storefront-restore',{version:3,from:1},staff)).status,403);
 assert.equal((await post('/admin/storefront-restore',{version:3,from:1},owner)).status,303);
 assert.equal(await home(),published);
 assert.doesNotMatch(await (await get('/admin/storefront/preview',staff)).text(),/Grow this weekend/);
 assert.equal((await post('/admin/storefront-publish',{version:4},owner)).status,303);
 assert.equal(await home(),initial);
 assert.deepEqual(db.prepare('SELECT version FROM storefront_history ORDER BY version').all().map(r=>r.version),[1,3,5]);
 assert.deepEqual(db.prepare("SELECT action FROM audit WHERE target='homepage' ORDER BY id").all().map(r=>r.action),['storefront-save','storefront-publish','storefront-restore','storefront-publish']);
});
