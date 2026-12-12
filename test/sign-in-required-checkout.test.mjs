import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,openDatabase} from '../src/server.mjs';

test('the actual storefront never permits guest holds, codes or orders',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-signed-in-only-')),dbPath=join(dir,'store.sqlite');
 const db=openDatabase(dbPath),now=Date.now(),legacy=randomUUID(),account='acct-'+randomUUID();
 const add=db.prepare("INSERT INTO demo_holds VALUES(?,'[]','[]',0,?,'held')");
 add.run(legacy,now+300_000);add.run(account,now+300_000);
 const otp=db.prepare('INSERT INTO checkout_otp_challenges(request_key,answer,sent_ms,expires_ms) VALUES(?,?,?,?)');
 otp.run(legacy,'test',now,now+300_000);otp.run(account,'test',now,now+300_000);
 db.prepare("INSERT INTO orders(id,request_key,cart_json,currency,subtotal_minor) VALUES(?,?,'[]','INR',0)").run(randomUUID(),randomUUID());
 const app=createApp({dbPath,customerOtpEnabled:true});
 await new Promise(r=>app.listen(0,'127.0.0.1',r));
 t.after(async()=>{await new Promise(r=>app.close(r));db.close();await rm(dir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+app.address().port;
 const request=(path,method,body)=>fetch(base+path,{method,headers:{origin:base,'Content-Type':'application/json','Idempotency-Key':legacy},body:body===undefined?undefined:JSON.stringify(body)});
 const oldInput={pin:'000000',items:[{id:'pot',quantity:1}]};
 const status=key=>db.prepare('SELECT status FROM demo_holds WHERE request_key=?').get(key).status;
 assert.equal(status(legacy),'released');
 assert.equal(status(account),'held');
 assert.equal(db.prepare('SELECT count(*) AS n FROM checkout_otp_challenges').get().n,1);
 for(const path of ['/api/demo-orders','/api/demo-holds','/api/demo-checkout-otp/send','/api/demo-checkout-otp/verify']){
  assert.equal((await request(path,'POST',oldInput)).status,404);
  assert.equal((await request(path,'GET')).status,404);
 }
 assert.equal((await request('/api/demo-holds','DELETE')).status,404);
 assert.equal((await request('/api/account/checkout','POST',{action:'review',pin:'000000',cartRevision:0})).status,401);
 assert.equal((await request('/api/account/checkout','POST',{action:'confirm',reviewVersion:1})).status,401);
 assert.equal((await request('/api/demo-delivery','POST',oldInput)).status,200);
 assert.equal((await request('/products/pot','GET')).status,200);
 for(const path of ['/checkout-recovery.mjs','/cart-store.mjs'])assert.equal((await request(path,'GET')).status,404);
 assert.equal(db.prepare('SELECT count(*) AS n FROM orders').get().n,1);
 assert.equal(db.prepare('SELECT count(*) AS n FROM demo_holds').get().n,2);
 assert.equal(db.prepare('SELECT count(*) AS n FROM order_tracking_links').get().n,0);
});

