import {fail} from './catalogue.mjs';
import {shopperSession,customerDemoAllowed} from './customer-demo.mjs';

export function requireShopper(db,req,now,enabled){
 if(!customerDemoAllowed(req,enabled))throw fail(404,'Customer sign-in is not enabled in this demo.');
 const shopper=shopperSession(db,req,now());
 if(!shopper)throw fail(401,'Sign in to access your account.');
 return shopper;
}

export function requireShopperWrite(req,shopper,csrf=req.headers['x-hari-csrf']){
 if(req.headers.origin!==(req.socket.encrypted?'https://':'http://')+req.headers.host||csrf!==shopper.csrf)
  throw fail(403,'Reopen the signed-in page before editing.');
}

export async function readShopperForm(req,limit,message){
 if((req.headers['content-type']??'').split(';',1)[0]!=='application/x-www-form-urlencoded')throw fail(415,message);
 let size=0;const chunks=[];
 for await(const chunk of req.iterator({destroyOnReturn:false})){
  size+=chunk.length;
  if(size>limit)throw fail(413,'The form is too large.');
  chunks.push(chunk);
 }
 return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}
