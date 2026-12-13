import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {fail} from './catalogue.mjs';

const key=randomBytes(32);
const lifetime=4*60*60*1000;
export function worksheetBatch(now){
 return (now+lifetime).toString(36)+'.'+randomBytes(12).toString('hex');
}
export function worksheetMarker(user,batch,row){
 const evidence=[user.csrf,batch,row.sku,row.version,row.marker,row.balance];
 return batch+'.'+createHmac('sha256',key).update(JSON.stringify(evidence)).digest('hex');
}
export function verifyWorksheet(user,rows,markers,now){
 let batch;
 for(const [i,row] of rows.entries()){
  const marker=markers[i];
  const parts=/^([0-9a-z]{1,10}\.[0-9a-f]{24})\.([0-9a-f]{64})$/.exec(marker);
  if(!parts||(batch&&batch!==parts[1])||parseInt(parts[1].split('.')[0],36)<=now||
     !timingSafeEqual(Buffer.from(marker),Buffer.from(worksheetMarker(user,parts[1],row)))){
   throw fail(409,'Row '+(i+2)+' ('+row.sku+'): worksheet is stale or invalid. Download a fresh protected worksheet and recount.');
  }
  batch=parts[1];
 }
}
