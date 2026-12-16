import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';

test('demo content rehearsal keeps drafts private and removes a withdrawn policy from fresh XML',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-pilot-content-'));
 const dbPath=join(dir,'pilot.sqlite'),db=openDatabase(dbPath);
 const app=createApp({dbPath,origin:null,integrationEnv:{}});
 await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{
  await new Promise(resolve=>app.close(resolve));
  db.close();
  await rm(dir,{recursive:true,force:true});
 });
 const base='http://127.0.0.1:'+app.address().port;
 const get=(path,cookie='')=>fetch(base+path,{headers:{cookie},redirect:'manual'});
 const post=(path,fields,cookie='')=>fetch(base+path,{method:'POST',headers:{cookie,origin:base},body:new URLSearchParams(fields),redirect:'manual'});
 const login=await post('/admin/login',{code:issueTicket(db,'content-pilot-owner','owner')});
 assert.equal(login.status,303);
 const cookie=login.headers.get('set-cookie').split(';')[0];
 const read=async(path,{owner=false,status=200}={})=>{
  const response=await get(path,owner?cookie:'');
  assert.equal(response.status,status,path);
  return response.text();
 };
 const admin='/admin/policies/delivery',policy='/policies/delivery',download='/admin/sitemap/download';
 const csrf=(await read('/admin',{owner:true})).match(/name="csrf" value="([^"]+)"/)[1];
 const save=async(path,fields)=>{
  const response=await post(path,{...fields,csrf},cookie);
  assert.equal(response.status,303,path);
 };
 const generate=async()=>{
  await save('/admin/sitemap-rebuild',{version:1});
  const response=await get(download,cookie);
  assert.equal(response.status,200);
  assert.match(response.headers.get('content-disposition'),/hari-house-sitemap-demo\.xml/);
  return response.text();
 };
 const helpNote='Synthetic pilot contact note';
 const wording='Synthetic pilot delivery policy';
 const policyLink=/href="\/policies\/delivery"/;
 const policyUrl=/<loc>https:\/\/harihouse\.example\/policies\/delivery<\/loc>/;
 const helpUrl=/<loc>https:\/\/harihouse\.example\/help<\/loc>/;

 await save('/admin/help/save',{version:1,email:'help@example.invalid',note:helpNote});
 await save(admin+'/save',{version:1,body:wording});
 assert.ok((await read('/admin/help/compare',{owner:true})).includes(helpNote));
 assert.ok((await read(admin+'/preview',{owner:true})).includes(wording));
 assert.ok(!(await read('/help')).includes(helpNote));
 assert.doesNotMatch(await read('/'),policyLink);
 assert.doesNotMatch(await read('/help'),policyLink);
 await read(policy,{status:404});
 const draftXml=await generate();
 assert.match(draftXml,helpUrl);
 assert.doesNotMatch(draftXml,policyUrl);

 await save('/admin/help/publish',{version:2,reviewed:'on'});
 await save(admin+'/publish',{version:2,reviewed:'on'});
 await read(download,{owner:true,status:409});
 assert.ok((await read('/help')).includes(helpNote));
 assert.ok((await read(policy)).includes(wording));
 assert.match(await read('/'),policyLink);
 assert.match(await read('/help'),policyLink);
 const publishedXml=await generate();
 assert.match(publishedXml,policyUrl);
 assert.match(publishedXml,helpUrl);
 assert.doesNotMatch(publishedXml,/<loc>https:\/\/harihouse\.example\/(?:admin|account|track|api)(?:[/<])/);
 await read('/sitemap.xml',{status:404});

 await save(admin+'/save',{version:3,body:''});
 assert.match(await read('/'),policyLink);
 assert.ok((await read(policy)).includes(wording));
 assert.match(await read(download,{owner:true}),policyUrl);
 await save(admin+'/unpublish',{version:4,reviewed:'on'});
 await read(download,{owner:true,status:409});
 await read(policy,{status:404});
 assert.doesNotMatch(await read('/'),policyLink);
 const help=await read('/help');
 assert.doesNotMatch(help,policyLink);
 assert.ok(help.includes(helpNote));
 const finalXml=await generate();
 assert.doesNotMatch(finalXml,policyUrl);
 assert.match(finalXml,helpUrl);
 await read('/sitemap.xml',{status:404});
 assert.equal(await read('/robots.txt'),'User-agent: *\nDisallow: /\n');
});
