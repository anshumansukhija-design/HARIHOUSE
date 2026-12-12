import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {createApp,openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';

test('local owner enrollment, rotation, session freshness and persistent sign-in budget',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'owner-access-')),dbPath=join(dir,'demo.sqlite');
 const db=openDatabase(dbPath);
 let server,base;
 async function start(){
  server=createApp({dbPath});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  base='http://127.0.0.1:'+server.address().port;
 }
 const close=()=>new Promise(resolve=>server.close(resolve));
 await start();
 t.after(async()=>{await close();db.close();await rm(dir,{recursive:true,force:true});});
 const get=(path,cookie='')=>fetch(base+path,{headers:{cookie}});
 const post=(path,data,cookie='',origin=base)=>fetch(base+path,{method:'POST',redirect:'manual',headers:{origin,cookie},body:new URLSearchParams(data)});
 const session=async response=>{
  assert.equal(response.status,303);
  const header=response.headers.get('set-cookie');
  for(const flag of ['HttpOnly','Secure','SameSite=Strict'])assert.ok(header.includes(flag));
  const cookie=header.split(';')[0];
  const home=await (await get('/admin',cookie)).text();
  return {cookie,csrf:home.match(/name="csrf" value="([^"]+)"/)[1]};
 };
 const ticket=async(name,role)=>session(await post('/admin/login',{code:issueTicket(db,name,role)}));
 const path='/admin/owner-access',login='/admin/passphrase-login',name='sample-owner';
 const password=randomBytes(30).toString('base64'),replacement=randomBytes(30).toString('base64');
 const auth=(passphrase=password,operator=name)=>post(login,{name:operator,passphrase});
 const set=(s,value=password,csrf=s.csrf)=>post(path,{csrf,passphrase:value,confirm:value},s.cookie);
 assert.equal((await get(path)).status,401);
 const owner=await ticket(name,'owner'),staff=await ticket('sample-staff','staff');
 assert.equal((await get(path,staff.cookie)).status,403);
 assert.equal((await set(staff)).status,403);
 assert.equal((await set(owner,password,'wrong')).status,403);
 assert.equal((await set(owner,'short')).status,422);
 assert.equal((await set(owner,'🪴'.repeat(100))).status,422);
 const protectedPage=await get(path,owner.cookie);
 assert.match(protectedPage.headers.get('cache-control'),/no-store/);
 assert.match(protectedPage.headers.get('x-robots-tag'),/noindex/);
 assert.equal((await set(owner)).status,303);
 assert.equal((await get('/admin',owner.cookie)).status,401);
 const stored=db.prepare('SELECT salt,verifier FROM owner_passphrases').get();
 assert.equal(stored.salt.length,16);assert.equal(stored.verifier.length,32);
 assert.notEqual(Buffer.from(stored.verifier).toString(),password);
 assert.equal((await post(login,{name,passphrase:password},'','https://elsewhere.invalid')).status,403);
 const passSession=await session(await auth());
 assert.equal((await set(passSession,replacement)).status,403);
 const fresh=await ticket(name,'owner');
 db.exec('UPDATE owner_enrollment SET until_ms=0');
 assert.equal((await set(fresh,replacement)).status,403);
 const rotate=await ticket(name,'owner');
 assert.equal((await set(rotate,replacement)).status,303);
 assert.equal((await get('/admin',passSession.cookie)).status,401);
 const failures=[];
 for(const [operator,value] of [[name,password],['sample-staff',replacement],['unknown',replacement]]){
  const r=await auth(value,operator);assert.equal(r.status,401);failures.push(await r.text());
 }
 assert.equal(new Set(failures).size,1);
 for(let i=0;i<5;i++)assert.equal((await auth(password,'missing-'+i)).status,401);
 await close();await start();
 assert.equal((await auth(replacement)).status,429);
 assert.equal(db.prepare('SELECT count(*) n FROM owner_login_budget').get().n,1);
 await ticket(name,'owner');
 db.exec('UPDATE owner_login_budget SET started=0');
 const renewed=await session(await auth(replacement));
 assert.equal((await post('/admin/logout',{csrf:renewed.csrf},renewed.cookie)).status,303);
 assert.equal((await get('/admin',renewed.cookie)).status,401);
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});
