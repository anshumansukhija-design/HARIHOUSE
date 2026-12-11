import {fail} from './catalogue.mjs';
import {MAX_BACKUP_BYTES} from '../public/catalogue-backup-format.mjs';

async function readBackup(req){
 if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']??''))
  throw fail(415,'Choose a catalogue JSON file.');
 const message='Choose a backup no larger than 4 MB.';
 if(Number(req.headers['content-length'])>MAX_BACKUP_BYTES)throw fail(413,message);
 const chunks=[];
 let bytes=0;
 // Do not retain or drain an arbitrarily large body after the limit.
 for await(const chunk of req.iterator({destroyOnReturn:false})){
  bytes+=chunk.length;
  if(bytes>MAX_BACKUP_BYTES)throw fail(413,message);
  chunks.push(chunk);
 }
 try{return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,bytes))}
 catch{throw fail(422,'The backup must be a UTF-8 JSON file.')}
}

export async function adminRehearsal(req,res,headers,user){
 const respond=(status,body)=>res.writeHead(status,{...headers,'Content-Type':'application/json; charset=utf-8',
  'X-Robots-Tag':'noindex, nofollow',...(status===413?{Connection:'close'}:{})}).end(JSON.stringify(body));
 try{
  if(req.method!=='POST'){
   res.setHeader('Allow','POST');
   throw fail(405,'Open the catalogue backup screen to start a rehearsal.');
  }
  if(user.role!=='owner')throw fail(403,'Only the owner can run a recovery rehearsal.');
  if(req.headers['x-hari-csrf']!==user.csrf)throw fail(403,'Reopen Admin before running the rehearsal.');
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
