import {test} from 'node:test';
import assert from 'node:assert/strict';
import {productPage} from '../src/product-page.mjs';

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
