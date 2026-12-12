import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {fail} from './catalogue.mjs';

const reviewMs=10*60_000,key=randomBytes(32);
function sign(user,scope,payload){return createHmac('sha256',key).update(scope).update('.').update(user.csrf).update('.').update(payload).digest();}
export function makeReview(user,scope,fields,now){
 const payload=Buffer.from(JSON.stringify({...fields,until:now+reviewMs})).toString('base64url');
 return payload+'.'+sign(user,scope,payload).toString('hex');
}
export function readReview(user,scope,value,now){
 const match=/^([A-Za-z0-9_-]{1,8192})\.([a-f0-9]{64})$/.exec(value??'');
 if(!match||!timingSafeEqual(sign(user,scope,match[1]),Buffer.from(match[2],'hex')))throw fail(409,'Review this stock batch before saving.');
 const data=JSON.parse(Buffer.from(match[1],'base64url').toString('utf8'));
 if(now>=data.until)throw fail(409,'The stock review has expired. Review the counts again.');
 return data;
}
