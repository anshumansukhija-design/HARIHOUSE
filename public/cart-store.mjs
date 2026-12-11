export const CART_KEY='sprig-soil-cart';
export const MAX_PRODUCTS=12;
export const MAX_QUANTITY=99;

export function parseCart(value){
 let raw;
 try{raw=JSON.parse(value??'{}')}catch{return Object.create(null)}
 const safe=Object.create(null);
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return safe;
 for(const [sku,quantity] of Object.entries(raw)){
  if(/^[a-z][a-z0-9-]{0,39}$/.test(sku)&&!Object.hasOwn(Object.prototype,sku)&&
     Number.isInteger(quantity)&&quantity>0&&quantity<=MAX_QUANTITY)safe[sku]=quantity;
 }
 return safe;
}

export function readCart(storage){
 return parseCart(storage.getItem(CART_KEY));
}

export function writeCart(storage,cart){
 if(Object.keys(cart).length)storage.setItem(CART_KEY,JSON.stringify(cart));
 else storage.removeItem(CART_KEY);
}

export function withoutOrderedItems(cart,ordered){
 const remaining=Object.assign(Object.create(null),cart);
 for(const [sku,quantity] of Object.entries(ordered)){
  if((remaining[sku]??0)>quantity)remaining[sku]-=quantity;
  else delete remaining[sku];
 }
 return remaining;
}
