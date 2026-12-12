import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';

test('local Admin email label is owner-only, bounded by fresh authentication and never grants access by itself',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-owner-alias-')),dbPath=join(dir,'store.sqlite'),db=openDatabase(dbPath);
 const app=createApp({dbPath});
 await new Promise(r=>app.listen(0,'127.0.0.1',r));
 t.after(async()=>{await new Promise(r=>app.close(r));db.close();await rm(dir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+app.address().port;
 const get=(path,cookie='')=>fetch(base+path,{headers:{cookie}});
 const post=(path,fields,user={})=>fetch(base+path,{method:'POST',redirect:'manual',
  headers:{origin:base,cookie:user.cookie??''},body:new URLSearchParams({csrf:user.csrf??'',...fields})});
 const session=async r=>{
  assert.equal(r.status,303);
  const cookie=r.headers.getSetCookie()[0].split(';')[0];
  return {cookie,csrf:(await (await get('/admin',cookie)).text()).match(/name="csrf" value="([^"]+)"/)[1]};
 };
 const ticket=async(name,role)=>session(await post('/admin/login',{code:issueTicket(db,name,role)}));
 const name='sample-owner',alias='owner.ops@example.test',passphrase=randomBytes(32).toString('base64');
 const login=(label,pass=passphrase)=>post('/admin/passphrase-login',{name:label,passphrase:pass});
 const path='/admin/sign-in-setup';
 const owner=await ticket(name,'owner'),staff=await ticket('sample-staff','staff');
 assert.equal((await get(path)).status,401);
 assert.equal((await get(path,staff.cookie)).status,403);
 assert.equal((await post(path,{email:alias,revision:0},staff)).status,403);
 assert.equal((await post(path,{email:alias,revision:0},owner)).status,403);
 assert.equal((await post('/admin/owner-access',{passphrase,confirm:passphrase},owner)).status,303);
 const stale=await session(await login(name));
 db.exec('UPDATE recent_owner_auth SET until_ms=0');
 assert.equal((await post(path,{email:alias,revision:0},stale)).status,403);
 const fresh=await session(await login(name));
 assert.equal((await post(path,{email:'bad address',revision:0},fresh)).status,422);
 assert.equal((await post(path,{email:alias,revision:1},fresh)).status,409);
 assert.equal((await post(path,{email:alias,revision:0},fresh)).status,303);
 assert.equal((await get('/admin',stale.cookie)).status,401);
 assert.equal((await get('/admin',fresh.cookie)).status,200);
 const privatePage=await get(path,fresh.cookie);
 assert.match(privatePage.headers.get('cache-control'),/no-store/);
 assert.match(await privatePage.text(),/owner\.ops@example\.test/);
 assert.doesNotMatch(await (await get('/admin/login')).text(),/owner\.ops@example\.test/);
 const denied=await login(alias,'incorrect'),unknown=await login('unknown@example.test');
 assert.equal(denied.status,401);assert.equal(unknown.status,401);
 assert.equal(await denied.text(),await unknown.text());
 const byAlias=await session(await login(alias.toUpperCase()));
 assert.match(await (await get('/admin',byAlias.cookie)).text(),/Signed in as sample-owner/);
 assert.equal((await post(path,{email:'',revision:1},byAlias)).status,303);
 assert.equal((await get('/admin',fresh.cookie)).status,401);
 assert.equal((await login(alias)).status,401);
 assert.equal((await login(name)).status,303);
 assert.equal(db.prepare('SELECT count(*) n FROM audit WHERE target=? OR sku=?').get(alias,alias).n,0);
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});

