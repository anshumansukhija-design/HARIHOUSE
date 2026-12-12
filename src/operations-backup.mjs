import {audit,fail,transaction} from './catalogue.mjs';
import {catalogueSnapshot} from './catalogue-backup.mjs';
import {recentOwnerAuth} from './staff-access.mjs';
import {escapeHtml as h} from '../public/html.mjs';

import {maxOperationsBytes,maxOperationsRows,operationsVersion as version,operationsFormat as format,operationsSections} from '../public/operations-backup-format.mjs';

const large=()=>fail(413,'The demo operations backup exceeds the file or row limit. No partial backup was downloaded.');

function owner(user){
 if(user.role!=='owner')throw fail(403,'Only the owner can download an operations backup.');
}

export function operationsBackupPanel(db,user,hash){
 owner(user);
 return `<p><a href="/admin/catalogue-backup">Back to catalogue and photo backups</a></p>
 <p>Save a private copy of demo catalogue records, orders, stock history, cancellation requests, support and return records, and store settings such as delivery rules and storefront content.</p>
 <p>It may contain internal notes and operator names. Keep it offline and out of GitHub. It excludes photo files, account credentials, tracking links, checkout holds, retry keys, OTPs and integration settings.</p>
 <p>Limit: 8 MiB and 5,000 records per operations section. This screen cannot restore or replace the store.</p>
 ${recentOwnerAuth(db,user,hash)?`<form method="post"><input name="csrf" type="hidden" value="${h(user.csrf)}"><button>Download operations backup</button></form>`:
 '<p><a href="/admin/login">Sign in again as owner</a>, then return here within five minutes to download.</p>'}
 <section id="operations-file-check" data-rehearsal-csrf="${recentOwnerAuth(db,user,hash)?h(user.csrf):''}" hidden aria-labelledby="operations-file-title">
 <h2 id="operations-file-title">Check a saved operations backup</h2>
 <p>While checking, the file stays in this browser. The checker reviews the file structure and record links, not whether the store can be restored.</p>
 <label>Operations backup JSON file<input type="file" accept=".json,application/json"></label>
 <button type="button" disabled>Check operations backup</button>
 <p role="status"></p><dl></dl>
 <h3>Operations recovery rehearsal</h3>
 <p>This optional step sends the checked file to your local Hari House server. It rebuilds the saved demo records in temporary memory, then discards the copy. It does not restore photos, accounts, or access links, and it never replaces the current store.</p>
 ${recentOwnerAuth(db,user,hash)?`<button type="button" data-rehearse disabled>Run operations recovery rehearsal</button>`:
 '<p>Sign in again as owner for the option to run a rehearsal.</p>'}
 <p id="operations-rehearsal-status" role="status"></p>
 ${recentOwnerAuth(db,user,hash)?`<h3>Save a separate recovered copy</h3>
 <p>After a successful rehearsal, download a verified SQLite copy for inspection. This sends the checked file to the local server again. It excludes credentials, old tracking links and photos. Keep it offline; the store cannot start from this copy.</p>
 <button type="button" data-recovered-copy disabled>Download recovered demo copy</button>
 <p id="operations-copy-status" role="status"></p>
 <section id="recovered-records-panel" hidden aria-labelledby="recovered-records-title">
 <h3 id="recovered-records-title">Inspect verified backup records</h3>
 <p>These are saved records from the JSON backup that passed rehearsal, not current store data. No changes can be made here. Internal notes are not shown.</p>
 <label for="recovered-record-type">Record type</label><select id="recovered-record-type"><option value="orders">Orders</option><option value="balances">Stock balances</option>
 <option value="movements">Stock history</option><option value="support">Support and returns</option></select>
 <label>Search these records<input type="search" maxlength="100" placeholder="Order reference, SKU, or status"></label>
 <p role="status"></p><ul class="recovered-records" data-records></ul>
 <nav aria-label="Recovered record pages"><button type="button" data-previous>Previous records</button>
 <button type="button" data-next>Next records</button></nav>
 </section>`:''}
 </section><script type="module" src="/operations-backup-check.js"></script>`;
}

export function exportOperationsBackup(db,user,hash,now){
 owner(user);
 return transaction(db,()=>{
  if(!recentOwnerAuth(db,user,hash))throw fail(403,'Sign in again as owner before downloading.');
  const catalogue=catalogueSnapshot(db,now),generatedAt=catalogue.generatedAt;
  const chunks=[];
  let bytes=0;
  function add(text){
   bytes+=Buffer.byteLength(text);
   if(bytes>maxOperationsBytes)throw large();
   chunks.push(text);
  }
  // Row-by-row encoding bounds memory even when a section is too large.
  add(JSON.stringify({format,version,demo:true,generatedAt}).slice(0,-1));
  add(',"catalogue":');add(JSON.stringify(catalogue));
  add(',"operations":{');
  operationsSections.forEach(([table,columns,order],i)=>{
   add((i?',':'')+JSON.stringify(table)+':[');
   const stmt=db.prepare(`SELECT ${columns} FROM ${table} ORDER BY ${order} LIMIT ${maxOperationsRows+1}`);
   let count=0;
   for(const row of stmt.iterate()){
    if(++count>maxOperationsRows)throw large();
    add((count>1?',':'')+JSON.stringify(row));
   }
   add(']');
  });
  add('}}\n');
  audit(db,user.name,'operations-backup-download','operations-backup',version);
  return {filename:'hari-house-demo-operations-'+generatedAt.slice(0,10)+'.json',content:chunks.join(''),bytes};
 });
}
