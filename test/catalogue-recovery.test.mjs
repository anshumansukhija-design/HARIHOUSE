import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,readFile,writeFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openDatabase} from '../src/server.mjs';
import {issueTicket} from '../src/access.mjs';
import {save} from '../src/catalogue.mjs';
import {recordMovement} from '../src/inventory.mjs';
import {exportCatalogue} from '../src/catalogue-backup.mjs';
import {rehearseCatalogueRecovery} from '../src/catalogue-recovery.mjs';

test('rehearsal rebuilds active, frozen, and retired catalogue states without touching the source file',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'hari-restore-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const source=join(dir,'source.sqlite'),input=join(dir,'backup.json');
 const db=openDatabase(source),user={name:'rehearsal-owner',role:'owner'},clock=Date.parse('2026-12-11T10:30:00Z');
 const edit=(id,action,data)=>save(db,user,id,new URLSearchParams(data),action);
 let raw;
 try{
  issueTicket(db,user.name,user.role);
  edit('pot','care-profile',{version:1,light:'sun',placement:'Sample patio'});
  edit('pot','product-seo',{version:2,sku:'pot',seo_title:'Published demo title',seo_noindex:'on'});
  edit('pot','publish',{version:3});
  edit('pot','edit',{version:4,type:'pots',sku:'pot',name:'Draft-only sample name',care:'Draft care',
    pack:'20 cm',note:'for test',price:31900,shipping:'bulky',weight:800});
  edit('trowel','unpublish',{version:1});
  recordMovement(db,user,'pot',new URLSearchParams({revision:0,kind:'opening',units:3,reason:'Private sample stock reason'}));
  recordMovement(db,user,'basil',new URLSearchParams({revision:0,kind:'opening',units:0,reason:'Private zero count'}));
  raw=exportCatalogue(db,user,clock).content;
 }finally{db.close();}
 await writeFile(input,raw,{mode:0o600});
 const before=await readFile(source);
 const run=(...args)=>spawnSync(process.execPath,['src/catalogue-rehearse-cli.mjs',...args],{
  encoding:'utf8',env:{...process.env,DB_PATH:source,HARI_DB_PATH:source}});
 const response=run(input);
 assert.equal(response.status,0,response.stderr);
 const report=JSON.parse(response.stdout);
 assert.deepEqual(report,{result:'rehearsal passed',backupTimeUtc:'2026-12-11T10:30:00.000Z',listings:8,workingVariants:8,
   publishedVariants:7,trackedStockCounts:2,recoveryScope:'in-memory catalogue only',storeChanged:false});
 assert.doesNotMatch(response.stdout,/rehearsal-owner|draft-only|Private sample stock reason/i);
 assert.equal(run(input,source).status,1);
 assert.deepEqual(await readFile(source),before);
 assert.deepEqual((await readdir(dir)).sort(),['backup.json','source.sqlite']);

 const alter=(change,error)=>{
  const bad=JSON.parse(raw);
  change(bad);
  assert.throws(()=>rehearseCatalogueRecovery(JSON.stringify(bad)),error);
 };
 alter(x=>x.workingVariants[1].position=x.workingVariants[0].position,/could not be rebuilt/);
 alter(x=>x.publishedVariants.find(p=>p.id==='basil').price_minor=10000,/rebuilt publishedVariants did not match/);
 alter(x=>x.publishedVariants=x.publishedVariants.filter(v=>v.id!=='pot'),/active listing is missing/);
 assert.throws(()=>rehearseCatalogueRecovery('not a backup'),/not readable JSON/);
});
