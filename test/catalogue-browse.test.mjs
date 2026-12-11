import {test} from 'node:test';
import assert from 'node:assert/strict';
import {browseProducts,lightChoices,publishedLight} from '../public/catalogue-browse.mjs';

test('light filters compose with category and search, and price sorting is stable',()=>{
 const products=Object.freeze([
  {id:'basil',name:'Sweet Basil',category:'Seeds',details:'1 packet',light:'sun',priceMinor:8900},
  {id:'pot',name:'Pot',category:'Pots',details:'For an herb',light:null,priceMinor:24900},
  {id:'mint',name:'Mint',category:'Seeds',details:'1 packet',light:'indirect',priceMinor:8900},
  {id:'thyme',name:'Thyme',category:'Seeds',details:'An herb seed',light:'sun',priceMinor:7900}
 ]);
 const ids=options=>browseProducts(products,options).map(p=>p.id);
 assert.deepEqual(ids({sort:'price-asc'}),['thyme','basil','mint','pot']);
 assert.deepEqual(ids({sort:'price-desc'}),['pot','basil','mint','thyme']);
 assert.deepEqual(ids({category:'Seeds',light:'sun',query:' HERB ',sort:'price-desc'}),['thyme']);
 assert.deepEqual(ids({category:'Pots',light:'sun'}),[]);
 assert.deepEqual(ids(),['basil','pot','mint','thyme']);
 assert.deepEqual(lightChoices(products),[['sun','Full sun'],['indirect','Bright indirect light']]);
 for(const bad of ['',null,[],true,'constructor','unknown'])assert.equal(publishedLight(bad),null);
});
