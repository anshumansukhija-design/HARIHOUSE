import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CART_KEY,parseCart,readCart,writeCart,withoutOrderedItems} from '../public/cart-store.mjs';
import {productPage} from '../src/product-page.mjs';

test('product page basket shares the stored cart and preserves additions during checkout',()=>{
 const store=new Map();
 const storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
 store.set(CART_KEY,'{"pot":1,"basil":2,"unused":200,"constructor":1,"__proto__":1,"bad-sku":0}');
 const saved=readCart(storage);
 assert.deepEqual({...saved},{pot:1,basil:2});
 assert.equal(Object.getPrototypeOf(saved),null);
 assert.deepEqual({...parseCart('bad JSON')},{});
 assert.deepEqual({...parseCart('[1,2]')},{});
 saved.pot++;
 saved.marigold=1;
 writeCart(storage,saved);
 const remainder=withoutOrderedItems(readCart(storage),{pot:1,basil:2});
 assert.deepEqual({...remainder},{pot:1,marigold:1});
 assert.deepEqual({...withoutOrderedItems({pot:1},{pot:3})},{});
 writeCart(storage,{});
 assert.equal(store.has(CART_KEY),false);
});

test('buyer product actions use the correct variant, while previews and sold-out items cannot add',()=>{
 const row={id:'basil-large',name:'Large seed packet',category:'Seeds',details:'1 packet',price_minor:14900};
 const valid=productPage(row,[],false,2);
 assert.match(valid,/script src="\/product-cart\.js"/);
 assert.match(valid,/data-cart-product="basil-large" data-available="2"/);
 assert.match(valid,/href="\/#cart">View cart/);
 const soldOut=productPage(row,[],false,0);
 assert.match(soldOut,/Currently out of stock/);
 assert.doesNotMatch(soldOut,/Add to cart|product-cart\.js/);
 const preview=productPage(row,[],true);
 assert.doesNotMatch(preview,/Add to cart|View cart|product-cart\.js/);
});
