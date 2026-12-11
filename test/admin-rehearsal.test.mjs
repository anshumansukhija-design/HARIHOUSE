import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';
import {catalogueSnapshot} from '../src/catalogue-backup.mjs';
import {MAX_BACKUP_BYTES} from '../public/catalogue-backup-format.mjs';

test('Admin rehearsal requires a local owner and CSRF and never writes the uploaded snapshot',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-admin-rehearsal-')),dbPath=join(dir,'demo.sqlite');
 const db=openDatabase(dbPath),server=createApp({dbPath});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));db.close();await rm(dir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+server.address().port;
 const login=async(name,role)=>{
  const r=await fetch(base+'/admin/login',{method:'POST',redirect:'manual',headers:{origin:base},
   body:new URLSearchParams({code:issueTicket(db,name,role)})});
  assert.equal(r.status,303);
  const cookie=r.headers.get('set-cookie').split(';')[0];
  const page=await (await fetch(base+'/admin',{headers:{cookie}})).text();
  return {cookie,csrf:page.match(/name="csrf" value="([^"]+)"/)[1]};
 };
 const owner=await login('admin-rehearsal-owner','owner'),staff=await login('admin-rehearsal-staff','staff');
 const path=base+'/admin/catalogue-backup/rehearse';
 const doc=catalogueSnapshot(db,Date.parse('2026-12-11T10:30:00Z'));
 doc.workingVariants.find(v=>v.id==='pot').name='Backup-only sample pot';
 doc.publishedVariants.find(v=>v.id==='pot').name='Backup-only sample pot';
 const raw=JSON.stringify(doc), before=await readFile(dbPath);
 const send=(user,body=raw,headers={})=>fetch(path,{method:'POST',
  headers:{origin:base,cookie:user?.cookie??'','X-Hari-CSRF':user?.csrf??'','Content-Type':'application/json',...headers},body});
 assert.equal((await fetch(path,{headers:{cookie:owner.cookie}})).status,405);
 assert.equal((await send(null)).status,401);
 assert.equal((await send(staff)).status,403);
 assert.equal((await send(owner,raw,{origin:'https://example.invalid'})).status,403);
 assert.equal((await send(owner,raw,{'X-Hari-CSRF':'wrong'})).status,403);
 assert.equal((await send(owner,raw,{'Content-Type':'text/plain'})).status,415);
 assert.equal((await send(owner,Buffer.from([255]))).status,422);
 assert.equal((await send(owner,' '.repeat(MAX_BACKUP_BYTES+1))).status,413);
 const invalid=await send(owner,'not JSON');
 assert.equal(invalid.status,422);
 assert.doesNotMatch(await invalid.text(),/not JSON/);
 const result=await send(owner);
 assert.equal(result.status,200);
 assert.equal(result.headers.get('x-robots-tag'),'noindex, nofollow');
 assert.equal(result.headers.get('cache-control'),'no-store');
 const output=await result.text();
 assert.doesNotMatch(output,/Backup-only sample pot|admin-rehearsal-owner/);
 assert.deepEqual(JSON.parse(output).report,{
  backupTimeUtc:'2026-12-11T10:30:00.000Z',listings:8,workingVariants:8,publishedVariants:8,trackedStockCounts:0,
  recoveryScope:'in-memory catalogue only',storeChanged:false
 });
 assert.equal(db.prepare("SELECT name FROM products WHERE id='pot'").get().name,'Terracotta Grow Pot');
 assert.deepEqual(await readFile(dbPath),before);
 assert.deepEqual(await readdir(dir),['demo.sqlite']);
});
