export const SAVED_KEY='hari-house-saved-items-v1',MAX_SAVED=50;
const sku=value=>typeof value==='string'&&/^[a-z][a-z0-9-]{0,39}$/.test(value)&&!Object.hasOwn(Object.prototype,value);

export function readSaved(storage){
 const raw=storage.getItem(SAVED_KEY);
 if(!raw||raw.length>4096)return [];
 let value;
 try{value=JSON.parse(raw)}catch{return []}
 return Array.isArray(value)?[...new Set(value.filter(sku))].slice(0,MAX_SAVED):[];
}
export function updateSaved(storage,id,save){
 if(!sku(id))throw TypeError('Invalid product SKU.');
 const ids=readSaved(storage);
 if(save&&!ids.includes(id)&&ids.length>=MAX_SAVED)throw RangeError('Your list can hold up to 50 products.');
 const next=save?ids.includes(id)?ids:[id,...ids]:ids.filter(i=>i!==id);
 if(next.length)storage.setItem(SAVED_KEY,JSON.stringify(next));
 else storage.removeItem(SAVED_KEY);
 return next;
}
export function savedProducts(ids,products){
 const byId=new Map(products.map(p=>[p.id,p]));
 return ids.map(id=>({id,product:byId.get(id)??null}));
}
