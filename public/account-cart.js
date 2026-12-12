const endpoint='/api/account/cart',checkout='/api/account/checkout';
async function request(path,options={}){
 const response=await fetch(path,{...options,cache:'no-store',signal:AbortSignal.timeout(7000)});
 let data;
 try{data=await response.json();}catch{data={};}
 if(!response.ok)throw Object.assign(Error(data.error??'Could not load your cart.'),{status:response.status});
 return data;
}
function validateCart(data){
 if(!Array.isArray(data.items)||!Number.isSafeInteger(data.revision))throw Error('Could not read your cart.');
 return data;
}
const change=(path,csrf,input)=>request(path,{method:'POST',headers:{'Content-Type':'application/json','X-Hari-CSRF':csrf},body:JSON.stringify(input)});
export const loadAccountCart=()=>request(endpoint).then(validateCart);
export const loadAccountCheckout=()=>request(checkout);
export const changeAccountCheckout=(csrf,input)=>change(checkout,csrf,input);
export const setAccountQuantity=(cart,id,quantity)=>change(endpoint,cart.csrf,{id,quantity,revision:cart.revision})
 .then(next=>({...validateCart(next),csrf:cart.csrf}));
export function cartMessage(error){
 if(error.status===401)return 'Sign in to use your account cart.';
 if(error.status===404)return 'Account shopping is not enabled in this demo.';
 return error.message??'Could not open your cart.';
}
