import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';

test('private Admin generation and attachment do not enable public indexing',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-sitemap-file-')),dbPath=join(dir,'store.sqlite');
 const db=openDatabase(dbPath);
 const server=createApp({dbPath,origin:null});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));db.close();await rm(dir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+server.address().port;
 const get=(path,u={cookie:''})=>fetch(base+path,{headers:{cookie:u.cookie}});
 const post=(path,data,u={cookie:''})=>fetch(base+path,{method:'POST',redirect:'manual',
   headers:{cookie:u.cookie,origin:base},body:new URLSearchParams({csrf:u.csrf??'',...data})});
 const login=async(name,role)=>{
   const r=await post('/admin/login',{code:issueTicket(db,name,role)});
   assert.equal(r.status,303);
   const cookie=r.headers.get('set-cookie').split(';')[0];
   const markup=await (await get('/admin',{cookie})).text();
   return {cookie,csrf:markup.match(/name="csrf" value="([^"]+)"/)[1]};
 };
 const owner=await login('sitemap-owner','owner'),staff=await login('site-helper','staff');
 assert.equal((await get('/admin/sitemap/download')).status,401);
 assert.equal((await get('/admin/sitemap/download',owner)).status,409);
 assert.match(await (await get('/admin/sitemap',owner)).text(),/Generate sitemap XML/);
 assert.equal((await post('/admin/sitemap-rebuild',{version:1},staff)).status,403);
 assert.equal((await post('/admin/sitemap-rebuild',{version:0},owner)).status,409);
 assert.equal((await post('/admin/sitemap-rebuild',{version:1},owner)).status,303);
 const file=await get('/admin/sitemap/download',owner);
 assert.equal(file.status,200);
 assert.equal(file.headers.get('content-disposition'),'attachment; filename="hari-house-sitemap-demo.xml"');
 assert.equal(file.headers.get('x-robots-tag'),'noindex, nofollow');
 assert.equal(file.headers.get('cache-control'),'no-store');
 assert.match(await file.text(),/<loc>https:\/\/harihouse.example\/products\/pot<\/loc>/);
 assert.match(await (await get('/admin/sitemap',owner)).text(),/Download sitemap XML/);
 assert.equal((await get('/sitemap.xml')).status,404);
 assert.match(await (await get('/robots.txt')).text(),/Disallow: \//);
 assert.equal((await post('/admin/pot/unpublish',{version:1},owner)).status,303);
 assert.equal((await get('/admin/sitemap/download',owner)).status,409);
 assert.equal((await post('/admin/sitemap-rebuild',{version:1},owner)).status,303);
 assert.doesNotMatch(await (await get('/admin/sitemap/download',owner)).text(),/\/products\/pot/);
});
