const endpoint='/api/account/cart';
async function request(options={}){
 const response=await fetch(endpoint,{...options,cache:'no-store',signal:AbortSignal.timeout(7000)});
 let data;
 try{data=await response.json();}catch{data={};}
 if(!response.ok)throw Object.assign(Error(data.error??'Could not load your cart.'),{status:response.status});
 if(!Array.isArray(data.items)||!Number.isSafeInteger(data.revision))throw Error('Could not read your cart.');
 return data;
}
export function loadAccountCart(){return request();}
export function setAccountQuantity(cart,id,quantity){
 return request({method:'POST',headers:{'Content-Type':'application/json','X-Hari-CSRF':cart.csrf},
  body:JSON.stringify({id,quantity,revision:cart.revision})}).then(next=>({...next,csrf:cart.csrf}));
}
export function cartMessage(error){
 if(error.status===401)return 'Sign in to use your account cart.';
 if(error.status===404)return 'Account shopping is not enabled in this demo.';
 return error.message??'Could not open your cart.';
}
