import {mkdtempSync,rmSync,statSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {withRebuiltOperations} from './operations-recovery.mjs';
import {maxRecoveredCopyBytes} from '../public/operations-backup-format.mjs';
import {fail} from './catalogue.mjs';

export function buildRecoveredCopy(raw){
 return withRebuiltOperations(raw,(scratch,summary)=>{
  // The app initializer generates local demo keys even for scratch databases.
  // Omit those too. Only the freshly reconstructed business records leave it.
  scratch.exec(`DELETE FROM local_tracking_secret;
   DELETE FROM checkout_otp_secret;
   DELETE FROM demo_customer_otp_secret;
   CREATE TABLE recovered_demo_copy(
    id INTEGER PRIMARY KEY CHECK(id=1),
    source_backup_time TEXT NOT NULL,
    purpose TEXT NOT NULL CHECK(purpose='inspection only')
   ) STRICT;`);
  scratch.prepare("INSERT INTO recovered_demo_copy VALUES(1,?,'inspection only')").run(summary.generatedAt);
  const checkSize=bytes=>{if(bytes>maxRecoveredCopyBytes)throw fail(413,'The recovered copy exceeds 32 MiB. No file was downloaded.');};
  checkSize(scratch.prepare('PRAGMA page_size').get().page_size*scratch.prepare('PRAGMA page_count').get().page_count);
  const dir=mkdtempSync(join(tmpdir(),'hari-recovered-'));
  try{
   const path=join(dir,'recovered.sqlite');
   // The path is generated locally. Compact the new copy, not the active store.
   scratch.prepare('VACUUM INTO ?').run(path);
   checkSize(statSync(path).size);
   const verify=new DatabaseSync(path,{readOnly:true});
   try{
    if(verify.prepare('PRAGMA quick_check').all().some(row=>row.quick_check!=='ok')||
       verify.prepare('PRAGMA foreign_key_check').all().length||
       verify.prepare('SELECT source_backup_time FROM recovered_demo_copy WHERE id=1').get()?.source_backup_time!==summary.generatedAt)
     throw Error('The saved copy did not pass verification.');
   }finally{verify.close();}
   return {filename:'hari-house-recovered-demo-'+summary.generatedAt.slice(0,10)+'.sqlite',body:readFileSync(path)};
  }finally{rmSync(dir,{recursive:true,force:true});}
 });
}
