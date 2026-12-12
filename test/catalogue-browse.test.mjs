import {test} from 'node:test';
import assert from 'node:assert/strict';
import {browseProducts,lightChoices,publishedLight,publishedSpaces,spaceBrowsePath} from '../public/catalogue-browse.mjs';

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


test('planting spaces compose with catalogue filters and never infer untagged products',()=>{
 const products=[
  {id:'basil',name:'Basil',details:'Seed packet',category:'Seeds',light:'sun',priceMinor:8900,spaces:['ground','terrace']},
  {id:'mint',name:'Mint',details:'Seed packet',category:'Seeds',light:'indirect',priceMinor:9900,spaces:['terrace']},
  {id:'pot',name:'Outdoor pot',details:'Garden pot',category:'Pots',light:null,priceMinor:10000}
 ];
 assert.deepEqual(publishedSpaces(['terrace','constructor','terrace','ground']),['ground','terrace']);
 assert.deepEqual(publishedSpaces('terrace'),[]);
 assert.equal(spaceBrowsePath('terrace'),'/?space=terrace#shop');
 assert.equal(spaceBrowsePath('spot name & address'),'/#shop');
 assert.deepEqual(browseProducts(products,{space:'terrace',category:'Seeds',light:'sun',query:'seed'}).map(r=>r.id),['basil']);
 assert.deepEqual(browseProducts(products,{space:'terrace',sort:'price-desc'}).map(r=>r.id),['mint','basil']);
 assert.deepEqual(browseProducts(products,{space:'shared'}),[]);
});
