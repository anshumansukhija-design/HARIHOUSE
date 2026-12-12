import {audit,fail,transaction} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';

import {BACKUP_FORMAT as format,BACKUP_VERSION as version,MAX_BACKUP_ROWS as maxRows,MAX_BACKUP_BYTES as maxBytes} from '../public/catalogue-backup-format.mjs';
const limit=`LIMIT ${maxRows+1}`;
function owner(user){
 if(user.role!=='owner')throw fail(403,'Only the owner can export a catalogue backup.');
}
function selected(db,sql){
 const rows=db.prepare(`${sql} ${limit}`).all();
 if(rows.length>maxRows)throw fail(413,'The catalogue is too large for a single local backup.');
 return rows;
}

export function backupPanel(user){
 owner(user);
 return `<p>Download a private JSON copy of the current catalogue, including working and published versions, retired listings, care and search settings, and recorded on-hand stock counts.</p>
 <p>Untracked stock stays unknown. Stock holds, movement notes and history, orders, customer and staff records, and sign-in secrets are not included.</p>
 <p>This is not a full database backup. There is no restore button yet. Keep the download private and do not commit it to GitHub.</p>
 <form method="post" action="/admin/catalogue-backup/download">
 <input type="hidden" name="csrf" value="${h(user.csrf)}">
 <button>Download catalogue backup</button></form>
 <p><a href="/admin/operations-backup">Back up demo orders and operations</a> in a separate file.</p>
 <section aria-labelledby="photo-backup-title">
 <h2 id="photo-backup-title">Product photo backup</h2>
 <p>The catalogue JSON does not include photos. Download a separate ZIP with the stored JPEG copies, draft and published versions, and their accessibility descriptions. Keep both backups private, especially unpublished images.</p>
 <p>This does not include original uploads or restore photos to the store. One download supports up to 32 MiB and 1,000 variants with photos. With no photos, the ZIP contains only the manifest.</p>
 <form method="post" action="/admin/catalogue-backup/photos">
 <input type="hidden" name="csrf" value="${h(user.csrf)}">
 <button>Download product photo backup</button></form></section>
 <section id="backup-check" data-rehearsal-csrf="${h(user.csrf)}" hidden aria-labelledby="backup-check-title">
 <h2 id="backup-check-title">Check a backup file</h2>
 <p>Checking the file here keeps it in your browser. The check compares variant IDs only, not changes to prices or descriptions. It does not import or overwrite anything.</p>
 <label>Catalogue JSON file<input type="file" accept=".json,application/json"></label>
 <button type="button" disabled>Check backup file</button>
 <p role="status"></p><dl></dl>
 <h3>Recovery rehearsal</h3>
 <p>This separate action sends the checked file to your local Hari House server. It rebuilds a temporary copy in memory, then discards it. The store database is never replaced.</p>
 <button type="button" data-rehearse disabled>Run recovery rehearsal</button>
 <p id="backup-rehearsal-status" role="status"></p></section>
 <script type="module" src="/catalogue-backup-check.js"></script>`;
}

export function currentCatalogueSkus(db,user){
 owner(user);
 return selected(db,'SELECT id FROM products ORDER BY id').map(r=>r.id);
}

export function catalogueSnapshot(db,now){
  const listings=selected(db,`SELECT id,type,care,status,version,published_version,retired FROM listings ORDER BY id`);
  const workingVariants=selected(db,`SELECT id,listing_id,name,category,details,price_minor,art,tone,ink,parcel_g,shipping,rowid AS position
    FROM products ORDER BY id`);
  const publishedVariants=selected(db,`SELECT v.id,v.listing_id,v.name,v.category,v.details,v.price_minor,v.art,v.tone,v.ink,v.care,v.position,
    CASE WHEN l.published_version IS NULL THEN p.shipping ELSE pv.shipping END AS shipping,
    CASE WHEN l.published_version IS NULL THEN p.parcel_g ELSE pv.parcel_g END AS parcel_g
    FROM public_variants v JOIN listings l ON l.id=v.listing_id JOIN products p ON p.id=v.id
    LEFT JOIN published_variants pv ON pv.id=v.id ORDER BY v.id`);
  const growingRequirements=selected(db,`SELECT listing_id,draft,published FROM listing_care_profiles ORDER BY listing_id`)
    .map(r=>({listingId:r.listing_id,draft:JSON.parse(r.draft),published:r.published?JSON.parse(r.published):null}));
  const searchSettings=selected(db,`SELECT sku,draft_title,draft_description,draft_noindex,published_title,
    published_description,published_noindex FROM product_search_settings ORDER BY sku`);
  const onHand=selected(db,`SELECT p.id AS sku,
    m.balance-(SELECT coalesce(sum(c.units),0) FROM demo_stock_consumptions c WHERE c.sku=m.sku AND c.stock_revision=m.revision) AS units
    FROM products p LEFT JOIN stock_movements m ON m.sku=p.id AND m.revision=(
      SELECT max(last.revision) FROM stock_movements last WHERE last.sku=p.id
    ) ORDER BY p.id`);
  const generatedAt=new Date(now).toISOString();
  return {format,version,generatedAt,currency:'INR',demo:true,listings,workingVariants,
    publishedVariants,growingRequirements,searchSettings,onHand};
}

export function exportCatalogue(db,user,now){
 owner(user);
 return transaction(db,()=>{
  const snapshot=catalogueSnapshot(db,now);
  const content=JSON.stringify(snapshot,null,2)+'\n';
  if(Buffer.byteLength(content)>maxBytes)throw fail(413,'The catalogue is too large for a single local backup.');
  audit(db,user.name,'catalogue-backup-download','catalogue-backup',version);
  return {filename:'hari-house-catalogue-backup-'+snapshot.generatedAt.slice(0,10)+'.json',content};
 });
}
