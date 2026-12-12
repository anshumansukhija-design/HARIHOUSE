export const plantingSpaces=Object.freeze({ground:'Yard or planting ground',terrace:'Balcony or terrace',shared:'Shared planting area'});
export const validPlantingSpace=code=>typeof code==='string'&&Object.hasOwn(plantingSpaces,code);
export function publishedSpaces(codes){
 if(!Array.isArray(codes))return [];
 const stored=new Set(codes);
 return Object.keys(plantingSpaces).filter(code=>stored.has(code));
}
export const spaceBrowsePath=code=>validPlantingSpace(code)?'/?space='+encodeURIComponent(code)+'#shop':'/#shop';

export const lightOptions=Object.freeze({
 '':'Not specified',
 sun:'Full sun',
 mixed:'Partial sun or shade',
 indirect:'Bright indirect light',
 shade:'Shade'
});

export function publishedLight(code){
 return typeof code==='string'&&code&&Object.hasOwn(lightOptions,code)?code:null;
}

export function lightChoices(products){
 const inUse=new Set(products.map(product=>publishedLight(product.light)));
 return Object.entries(lightOptions).filter(([code])=>inUse.has(code));
}

export function browseProducts(products,{category='All',query='',light='',space='',sort='default'}={}){
 const needle=query.trim().toLowerCase();
 const matches=products.filter(p=>(category==='All'||p.category===category)&&
   (!light||p.light===light)&&(!space||publishedSpaces(p.spaces).includes(space))&&[p.name,p.details,p.category].join(' ').toLowerCase().includes(needle));
 if(sort==='price-asc')matches.sort((a,b)=>a.priceMinor-b.priceMinor);
 if(sort==='price-desc')matches.sort((a,b)=>b.priceMinor-a.priceMinor);
 return matches;
}
