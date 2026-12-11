import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../src/server.mjs';
import {productPage} from '../src/product-page.mjs';
import {CART_KEY} from '../public/cart-store.mjs';
import {SAVED_KEY,MAX_SAVED,readSaved,updateSaved,savedProducts} from '../public/saved-store.mjs';

test('saved items store holds only valid unique product IDs and never edits the cart',()=>{
 const memory=new Map([[CART_KEY,'{"pot":1}'],[SAVED_KEY,'["pot","pot","constructor","__proto__",5,"basil"]']]);
 const storage={getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)};
 assert.deepEqual(readSaved(storage),['pot','basil']);
 assert.deepEqual(updateSaved(storage,'marigold',true),['marigold','pot','basil']);
 assert.deepEqual(updateSaved(storage,'marigold',true),['marigold','pot','basil']);
 assert.deepEqual(updateSaved(storage,'pot',false),['marigold','basil']);
 assert.equal(memory.get(CART_KEY),'{"pot":1}');
 const current=[{id:'basil',name:'Current basil title',priceMinor:10000}];
 assert.deepEqual(savedProducts(readSaved(storage),current),[{id:'marigold',product:null},{id:'basil',product:current[0]}]);
 memory.set(SAVED_KEY,JSON.stringify(Array.from({length:MAX_SAVED},(_,i)=>'sku-'+i)));
 assert.throws(()=>updateSaved(storage,'pot',true),RangeError);
 assert.equal(readSaved(storage).length,MAX_SAVED);
 memory.set(SAVED_KEY,'broken JSON');
 assert.deepEqual(readSaved(storage),[]);
 assert.throws(()=>updateSaved(storage,'bad sku',true),TypeError);
});

test('saved list is not indexable and public products expose save controls only outside admin preview',async t=>{
 const server=createApp({dbPath:':memory:'});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port;
 const list=await fetch(base+'/saved');
 assert.equal(list.status,200);
 assert.equal(list.headers.get('x-robots-tag'),'noindex, nofollow');
 assert.equal(list.headers.get('cache-control'),'no-store');
 assert.match(await list.text(),/Your list is kept in this browser/);
 assert.match(await (await fetch(base)).text(),/href="\/saved">Saved items/);
 assert.match(await (await fetch(base+'/products/basil')).text(),/data-save-product="basil"/);
 const variant={id:'test',name:'Sample',category:'Seeds',details:'1 packet',price_minor:8900};
 assert.doesNotMatch(productPage(variant,[],true),/data-save-product|saved\.js/);
 assert.match(productPage(variant,[],false,0),/data-save-product="test"/);
});
