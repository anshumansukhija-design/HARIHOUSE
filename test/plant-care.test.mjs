import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';

test('care requirements share variant revisions and stay private until owner publication',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-care-')),dbPath=join(dir,'store.sqlite');
 const db=openDatabase(dbPath),server=createApp({dbPath});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));db.close();await rm(dir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+server.address().port;
 const get=(path,cookie='')=>fetch(base+path,{headers:{cookie}});
 const read=async(path,cookie)=>await (await get(path,cookie)).text();
 const post=(path,data,u={})=>fetch(base+path,{method:'POST',redirect:'manual',
  headers:{origin:base,cookie:u.cookie??''},body:new URLSearchParams({csrf:u.csrf??'',...data})});
 const login=async(name,role)=>{
  const r=await post('/admin/login',{code:issueTicket(db,name,role)});
  assert.equal(r.status,303);
  const cookie=r.headers.get('set-cookie').split(';')[0];
  const csrf=(await read('/admin',cookie)).match(/name="csrf" value="([^"]+)"/)[1];
  return {cookie,csrf};
 };
 const owner=await login('garden-owner','owner'),staff=await login('garden-editor','staff');
 const products=async()=>await (await get('/api/products')).json();
 const light=async id=>(await products()).find(p=>p.id===id)?.light;
 const spaces=async id=>(await products()).find(p=>p.id===id)?.spaces;
 const draft={version:1,light:'sun',growing_space:'terrace',water:'Water when topsoil is dry',placement:'Balcony & courtyard',space:'Allow room for a wider pot'};
 const publicPath='/products/basil',adminPath='/admin/basil',listing='/admin/listing/basil',care=adminPath+'/care-profile';
 assert.match(await read(listing,staff.cookie),/Save growing requirements draft/);
 assert.equal((await post(care,draft)).status,401);
 assert.equal((await post(care,draft,{...staff,csrf:'wrong'})).status,403);
 assert.equal((await post(care,{...draft,light:'invalid'},staff)).status,422);
 assert.equal((await post(care,{...draft,growing_space:'constructor'},staff)).status,422);
 assert.equal((await post(care,{...draft,space:'a'.repeat(181)},staff)).status,422);
 assert.doesNotMatch(await read(publicPath),/Growing requirements/);
 const save=await post(care,draft,staff);
 assert.equal(save.status,303);
 assert.equal(save.headers.get('location'),listing+'#growing-requirements');
 assert.equal((await post(care,draft,staff)).status,409);
 assert.equal((await get('/admin/preview/basil')).status,401);
 assert.equal(await light('basil'),null);
 assert.deepEqual(await spaces('basil'),[]);
 assert.doesNotMatch(await read(publicPath),/Planting space tags/);
 assert.match(await read('/admin/preview/basil',staff.cookie),/Balcony or terrace/);
 assert.match(await read('/admin/preview/basil',staff.cookie),/Balcony &amp; courtyard/);
 assert.doesNotMatch(await read(publicPath),/Growing requirements/);
 assert.equal((await post(adminPath+'/publish',{version:2},staff)).status,403);
 assert.equal((await post(adminPath+'/publish',{version:2},owner)).status,303);
 assert.equal(await light('basil'),'sun');
 const first=await read(publicPath);
 assert.match(first,/Full sun/);
 assert.match(first,/Balcony or terrace/);
 assert.deepEqual(await spaces('basil'),['terrace']);
 assert.match(first,/Water when topsoil is dry/);
 assert.match(first,/Space when mature/);

 assert.equal((await post(adminPath+'/variant',{version:3,type:'seeds',care:'Keep seed packets dry',sku:'basil-large',
  name:'Large basil packet',pack:'Large pack',note:'Extra seeds',price:'14900',shipping:'standard'},staff)).status,303);
 assert.equal((await get('/products/basil-large')).status,404);
 assert.equal((await post(care,{version:4,light:'mixed',placement:'Courtyard',growing_space:'ground'},staff)).status,303);
 assert.match(await read('/admin/preview/basil-large',staff.cookie),/Partial sun or shade/);
 assert.match(await read(publicPath),/Full sun/);
 assert.equal(await light('basil'),'sun');
 assert.equal(await light('basil-large'),undefined);
 assert.equal((await post(adminPath+'/publish',{version:5},owner)).status,303);
 assert.equal(await light('basil'),'mixed');
 assert.equal(await light('basil-large'),'mixed');
 assert.deepEqual(await spaces('basil'),['ground']);
 assert.deepEqual(await spaces('basil-large'),['ground']);
 for(const path of [publicPath,'/products/basil-large']){
  const html=await read(path);
  assert.match(html,/Partial sun or shade/);
  assert.doesNotMatch(html,/Water when topsoil|Allow room for|Balcony or terrace/);
 }
 assert.equal((await post(adminPath+'/unpublish',{version:6},owner)).status,303);
 assert.equal((await get(publicPath)).status,404);
 assert.equal(await light('basil'),undefined);
 assert.match(await read('/admin/preview/basil',staff.cookie),/Partial sun or shade/);
 assert.equal((await post(care,{version:7,light:''},staff)).status,303);
 assert.equal((await post(adminPath+'/publish',{version:8},owner)).status,303);
 assert.doesNotMatch(await read(publicPath),/Growing requirements/);
 assert.equal(await light('basil'),null);
 assert.deepEqual(await spaces('basil'),[]);
 assert.deepEqual(db.prepare('SELECT version FROM audit WHERE target=? AND action=? ORDER BY version').all('basil','care-profile').map(x=>x.version),[2,5,8]);
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});
