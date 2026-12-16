import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createApp,openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {crc32} from 'node:zlib';
import {maxPhotoArchiveBytes} from '../src/photo-backup.mjs';

function zipEntries(bytes){
 const entries=new Map(),offsets=new Map();
 let i=0;
 while(bytes.readUInt32LE(i)===0x04034b50){
  const size=bytes.readUInt32LE(i+18),nameLength=bytes.readUInt16LE(i+26);
  assert.equal(bytes.readUInt16LE(i+8),0);
  const name=bytes.toString('ascii',i+30,i+30+nameLength);
  assert.ok(!entries.has(name));
  offsets.set(name,i);
  const start=i+30+nameLength+bytes.readUInt16LE(i+28);
  const data=bytes.subarray(start,start+size);
  assert.equal(crc32(data),bytes.readUInt32LE(i+14));
  entries.set(name,data);
  i=start+size;
 }
 const centralStart=i;
 for(const name of entries.keys()){
  assert.equal(bytes.readUInt32LE(i),0x02014b50);
  const nameLength=bytes.readUInt16LE(i+28);
  assert.equal(bytes.toString('ascii',i+46,i+46+nameLength),name);
  assert.equal(bytes.readUInt32LE(i+42),offsets.get(name));
  i+=46+nameLength;
 }
 assert.equal(bytes.readUInt32LE(i),0x06054b50);
 assert.equal(bytes.readUInt16LE(i+10),entries.size);
 assert.equal(bytes.readUInt32LE(i+12),i-centralStart);
 assert.equal(bytes.readUInt32LE(i+16),centralStart);
 assert.equal(bytes.length,i+22);
 return entries;
}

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
 const archivePath='/admin/catalogue-backup/photos';
 assert.match(await (await get('/admin/catalogue-backup',owner)).text(),/Download product photo backup/);
 assert.equal((await get('/admin/catalogue-backup',staff)).status,403);
 assert.equal((await get(archivePath,owner)).status,404);
 assert.equal((await post(archivePath,{})).status,401);
 assert.equal((await post(archivePath,{},staff)).status,403);
 assert.equal((await post(archivePath,{csrf:'wrong'},owner)).status,403);
 assert.equal((await fetch(base+archivePath,{method:'POST',headers:{cookie:owner.cookie,origin:'https://example.test'},
  body:new URLSearchParams({csrf:owner.csrf})})).status,403);
 async function download(){
  const r=await post(archivePath,{},owner);
  assert.equal(r.status,200);
  assert.equal(r.headers.get('cache-control'),'no-store');
  assert.equal(r.headers.get('content-type'),'application/zip');
  assert.match(r.headers.get('content-disposition'),/^attachment; filename="hari-house-product-photos-\d{4}-\d{2}-\d{2}\.zip"$/);
  assert.equal(r.headers.get('x-robots-tag'),'noindex, nofollow');
  const body=Buffer.from(await r.arrayBuffer());
  assert.equal(body.length,Number(r.headers.get('content-length')));
  const files=zipEntries(body);
  const manifest=JSON.parse(files.get('manifest.json'));
  assert.equal(manifest.format,'hari-house-product-photos');
  assert.equal(manifest.version,1);
  return {files,photos:manifest.photos};
 }
 assert.deepEqual((await download()).photos,[]);
 const upload=(u,body=jpeg,patch={})=>fetch(base+'/admin/photos/pot/upload',{method:'POST',headers:{
   origin:base,cookie:u?.cookie??'','Content-Type':'image/jpeg','X-Hari-CSRF':u?.csrf??'',
   'X-Hari-Photo-Version':'1','X-Hari-Photo-Alt':encodeURIComponent('Terracotta pot & saucer'),...patch},body});
 const media='/media/products/pot.jpg';
 const photoReview='/admin/catalogue-setup/photos',potReview=photoReview+'?q=POT';
 const review=async(path=potReview)=>await (await get(path,owner)).text();
 assert.equal((await get(photoReview)).status,401);
 assert.equal((await get(photoReview,staff)).status,403);
 const stateBefore=db.prepare('PRAGMA data_version').get().data_version;
 const missing=await review();
 assert.match(missing,/No photo yet; shoppers see an illustration/);
 assert.match(missing,/href="\/admin\/listing\/pot#photo-pot"/);
 assert.match(missing,/href="\/products\/pot"/);
 assert.doesNotMatch(missing,/SKU basil/);
 assert.equal(db.prepare('PRAGMA data_version').get().data_version,stateBefore);
 assert.match(await review(photoReview+'?q=%3Cnone%3E'),/value="&lt;none&gt;"/);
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
 assert.match(await review(),/Photo saved in draft; shoppers still see an illustration/);
 assert.doesNotMatch(await review(),/Terracotta pot &amp; saucer/);
 const beforePublish=await download();
 const draftEntry={path:'draft/pot.jpg',alt:'Terracotta pot & saucer'};
 const publicEntry={...draftEntry,path:'published/pot.jpg'};
 assert.deepEqual([...beforePublish.files.keys()],['manifest.json','draft/pot.jpg']);
 assert.deepEqual(beforePublish.photos,[{sku:'pot',listingId:'pot',draft:draftEntry,published:null}]);
 assert.deepEqual(beforePublish.files.get(draftEntry.path),jpeg);
 assert.equal((await post('/admin/pot/publish',{version:2},staff)).status,403);
 assert.equal((await post('/admin/pot/publish',{version:2},owner)).status,303);
 const published=await get(media);
 assert.equal(published.headers.get('content-type'),'image/jpeg');
 assert.equal(published.headers.get('x-content-type-options'),'nosniff');
 assert.deepEqual(Buffer.from(await published.arrayBuffer()),jpeg);
 assert.match(await (await get('/products/pot')).text(),/alt="Terracotta pot &amp; saucer"/);
 assert.equal((await (await get('/api/products')).json()).find(r=>r.id==='pot').photoAlt,'Terracotta pot & saucer');
 assert.doesNotMatch(await review(),/SKU pot/);
 const afterPublish=await download();
 assert.deepEqual(afterPublish.photos,[{sku:'pot',listingId:'pot',draft:draftEntry,published:publicEntry}]);
 assert.deepEqual(afterPublish.files.get(publicEntry.path),jpeg);
 assert.equal((await post('/admin/photos/pot/remove',{version:3},staff)).status,303);
 assert.equal((await get('/admin/photos/pot',staff)).status,404);
 assert.equal((await get(media)).status,200);
 assert.match(await review(),/Removal saved in draft; shoppers still see the photo/);
 const afterStagedRemoval=await download();
 assert.deepEqual(afterStagedRemoval.photos,[{sku:'pot',listingId:'pot',draft:null,published:publicEntry}]);
 assert.deepEqual([...afterStagedRemoval.files.keys()],['manifest.json','published/pot.jpg']);
 assert.equal((await post('/admin/pot/publish',{version:4},owner)).status,303);
 assert.equal((await get(media)).status,404);
 assert.match(await review(),/No photo yet; shoppers see an illustration/);
 const downloadedBy=()=>db.prepare("SELECT actor FROM audit WHERE action='product-photos-backup-download'").all().map(r=>r.actor);
 assert.deepEqual(downloadedBy(),Array(4).fill('photo-owner'));
 db.prepare("UPDATE product_photos SET draft=zeroblob(?) WHERE sku='pot'").run(maxPhotoArchiveBytes+1);
 const tooLarge=await post(archivePath,{},owner);
 assert.equal(tooLarge.status,413);
 assert.equal(tooLarge.headers.get('content-disposition'),null);
 assert.match(await tooLarge.text(),/No partial backup/);
 assert.equal(downloadedBy().length,4);
});
