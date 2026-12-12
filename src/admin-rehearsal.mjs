import {recentOwnerAuth} from './staff-access.mjs';
import {maxOperationsBytes} from '../public/operations-backup-format.mjs';
import {fail} from './catalogue.mjs';
import {MAX_BACKUP_BYTES} from '../public/catalogue-backup-format.mjs';

async function readBackup(req,maxBytes=MAX_BACKUP_BYTES,label='catalogue'){
 if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']??''))
  throw fail(415,'Choose a '+label+' JSON file.');
 const message='Choose a backup no larger than '+(maxBytes/1048576)+' MiB.';
 if(Number(req.headers['content-length'])>maxBytes)throw fail(413,message);
 const chunks=[];
 let bytes=0;
 // Do not retain or drain an arbitrarily large body after the limit.
 for await(const chunk of req.iterator({destroyOnReturn:false})){
  bytes+=chunk.length;
  if(bytes>maxBytes)throw fail(413,message);
  chunks.push(chunk);
 }
 try{return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,bytes))}
 catch{throw fail(422,'The backup must be a UTF-8 JSON file.')}
}

let operationsBusy=false;
export async function adminRehearsal(req,res,headers,user,operations=null){
 const respond=(status,body)=>res.writeHead(status,{...headers,'Content-Type':'application/json; charset=utf-8',
  'X-Robots-Tag':'noindex, nofollow',...(status===413?{Connection:'close'}:{})}).end(JSON.stringify(body));
 try{
  if(req.method!=='POST'){
   res.setHeader('Allow','POST');
   throw fail(405,'Open the catalogue backup screen to start a rehearsal.');
  }
  if(user.role!=='owner')throw fail(403,'Only the owner can run a recovery rehearsal.');
  if(req.headers['x-hari-csrf']!==user.csrf)throw fail(403,'Reopen Admin before running the rehearsal.');
  if(operations){
   const fresh=()=>recentOwnerAuth(operations.db,user,operations.hash);
   if(!fresh())throw fail(403,'Sign in again as owner before starting a rehearsal.');
   if(operationsBusy)throw fail(429,'Another recovery operation is already running.');
   operationsBusy=true;
   try{
    const raw=await readBackup(req,maxOperationsBytes,'demo operations');
    const task=operations.downloadCopy?await import('./recovered-copy.mjs'):await import('./operations-recovery.mjs');
    if(!fresh())throw fail(403,'Sign in again as owner before starting a rehearsal.');
    let report;
    try{
     if(operations.downloadCopy){
      const file=task.buildRecoveredCopy(raw);
      return res.writeHead(200,{...headers,'Content-Type':'application/vnd.sqlite3',
       'X-Robots-Tag':'noindex, nofollow','Content-Disposition':'attachment; filename="'+file.filename+'"',
       'Content-Length':file.body.length}).end(file.body);
     }
     report=task.rehearseOperations(raw);
    }
    catch(error){if(error.status)throw error;throw fail(422,'The file could not rebuild matching demo operations. Check the file and try a fresh export.')}
    return respond(200,{report});
   }finally{operationsBusy=false;}
  }
  const raw=await readBackup(req);
  const {rehearseCatalogueRecovery}=await import('./catalogue-recovery.mjs');
  let report;
  try{report=rehearseCatalogueRecovery(raw)}
  catch{throw fail(422,'The file could not rebuild an identical scratch catalogue. Check the backup file and try a fresh export.')}
  return respond(200,{report});
 }catch(error){
  return respond(error.status??500,{error:error.status?error.message:'The rehearsal did not complete.'});
 }
}
