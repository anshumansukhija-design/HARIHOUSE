import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createApp,openDatabase} from '../src/server.mjs';
import {productPage} from '../src/product-page.mjs';

test('single-product delivery checks use the published variant and never create a reservation',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-product-delivery-')),dbPath=join(dir,'demo.sqlite');
 const db=openDatabase(dbPath),server=createApp({dbPath});
 db.prepare('UPDATE products SET shipping=? WHERE id=?').run('live-plant','marigold');
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));db.close();await rm(dir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+server.address().port;
 const quote=(pin,id)=>fetch(base+'/api/demo-delivery',{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({pin,items:[{id,quantity:1}]})});
 const page=await (await fetch(base+'/products/pot')).text();
 assert.match(page,/src="\/product-delivery\.js"/);
 assert.match(page,/data-delivery-product="pot"/);
 assert.match(page,/Do not enter your real PIN/);
 const script=await fetch(base+'/product-delivery.js');
 assert.match(script.headers.get('content-type'),/text\/javascript/);
 const eligible=await (await quote('000000','pot')).json();
 assert.equal(eligible.mode,'published');
 assert.equal(eligible.shippingMinor,4900);
 assert.deepEqual(eligible.lines,[{id:'pot',name:'Terracotta Grow Pot',quantity:1,eligible:true,reason:null}]);
 const blocked=await (await quote('000000','marigold')).json();
 assert.equal(blocked.lines[0].eligible,false);
 assert.match(blocked.lines[0].reason,/shipping class/);
 assert.equal(blocked.shippingMinor,0);
 const offRoute=await (await quote('099999','pot')).json();
 assert.match(offRoute.lines[0].reason,/No synthetic delivery rule/);
 assert.equal((await quote('110001','pot')).status,422);
 for(const table of ['orders','demo_holds','demo_hold_delivery']){
  assert.equal(db.prepare('SELECT count(*) AS n FROM '+table).get().n,0);
 }
 const sample={id:'pot-preview',name:'Sample pot',category:'Pots',details:'1 pot',price_minor:100};
 assert.doesNotMatch(productPage(sample,[],true),/data-delivery-product|product-delivery\.js/);
 assert.match(productPage(sample,[],false,0),/data-delivery-product="pot-preview"/);
});
