import {closeSync,constants,fstatSync,openSync,readSync} from 'node:fs';
import {MAX_BACKUP_BYTES} from '../public/catalogue-backup-format.mjs';
import {rehearseCatalogueRecovery} from './catalogue-recovery.mjs';

function readBackup(path){
 let fd;
 try{fd=openSync(path,constants.O_RDONLY|constants.O_NONBLOCK)}catch{throw Error('Could not open the backup file.')}
 try{
  const stat=fstatSync(fd);
  if(!stat.isFile()||stat.size>MAX_BACKUP_BYTES)throw Error('Choose a local catalogue JSON file no larger than 4 MB.');
  const buffer=Buffer.alloc(MAX_BACKUP_BYTES+1);
  let len=0;
  while(len<buffer.length){
   const read=readSync(fd,buffer,len,buffer.length-len,null);
   if(read===0)break;
   len+=read;
  }
  if(len>MAX_BACKUP_BYTES)throw Error('Choose a local catalogue JSON file no larger than 4 MB.');
  return buffer.subarray(0,len).toString('utf8');
 }finally{closeSync(fd)}
}

try{
 if(process.argv.length!==3||process.argv[2].startsWith('-'))throw Error('Usage: npm run catalogue:rehearse -- path-to-backup.json');
 const result=rehearseCatalogueRecovery(readBackup(process.argv[2]));
 console.log(JSON.stringify({result:'rehearsal passed',...result},null,2));
}catch(error){
 console.error(error.message);
 process.exitCode=1;
}
