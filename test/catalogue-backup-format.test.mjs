import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../src/server.mjs';
import {exportCatalogue} from '../src/catalogue-backup.mjs';
import {checkCatalogueBackup,compareBackupSkus,MAX_BACKUP_BYTES} from '../public/catalogue-backup-format.mjs';
import {issueTicket} from '../src/access.mjs';

test('backup checker accepts a real version-one download and rejects broken files and references',()=>{
 const db=openDatabase(':memory:');
 let raw;
 try{
  issueTicket(db,'backup-check-owner','owner');
  raw=exportCatalogue(db,{name:'backup-check-owner',role:'owner'},Date.parse('2026-12-11T11:00:00Z')).content;
 }finally{db.close();}
 const summary=checkCatalogueBackup(raw);
 assert.equal(summary.generatedAt,'2026-12-11T11:00:00.000Z');
 assert.equal(summary.listingCount,8);
 assert.equal(summary.variantCount,8);
 assert.equal(summary.publishedCount,8);
 assert.equal(summary.trackedCount,0);
 const current=summary.skus.filter(x=>x!=='pot').concat('mint');
 assert.deepEqual(compareBackupSkus(summary.skus,current),{onlyInBackup:['pot'],onlyInCurrent:['mint']});
 assert.throws(()=>checkCatalogueBackup('{"bad"'),/not readable JSON/);
 assert.throws(()=>checkCatalogueBackup('{"format":"other-backup"}'),/not a Hari House/);
 assert.throws(()=>checkCatalogueBackup('a'.repeat(MAX_BACKUP_BYTES+1)),/no larger than 4 MB/);
 const change=(fn,message)=>{
   const value=JSON.parse(raw);
   fn(value);
   assert.throws(()=>checkCatalogueBackup(JSON.stringify(value)),message);
 };
 change(x=>x.version=99,/version is not supported/);
 change(x=>x.generatedAt='2026-02-30T00:00:00.000Z',/Backup header/);
 change(x=>x.workingVariants.push(x.workingVariants[0]),/duplicate ID/);
 change(x=>x.workingVariants[0].listing_id='missing',/workingVariants row/);
 change(x=>x.publishedVariants[0].id='missing',/publishedVariants row/);
 change(x=>x.onHand[0].units=-1,/onHand row/);
 change(x=>x.onHand.pop(),/missing its stock count/);
 change(x=>delete x.growingRequirements,/growingRequirements section/);
 change(x=>x.searchSettings.push({sku:'missing'}),/searchSettings row/);
});
