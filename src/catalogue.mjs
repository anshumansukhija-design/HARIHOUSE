import {packagingPresetForCopy} from './packaging-presets.mjs';
import {publishSkuCancellationRules,assignDraftCancellationRule,skuCancellationRule} from './product-cancellation.mjs';
import {lightOptions,publishedSpaces,validPlantingSpace} from '../public/catalogue-browse.mjs';
import {randomBytes, createHash} from 'node:crypto';

export const types = {sapling:'Saplings', seeds:'Seeds', pots:'Pots', supplies:'Supplies', soil:'Soil', tools:'Tools', kit:'Kits'};
export const shippingClasses = ['standard','fragile','live-plant','bulky'];
export const fail = (status,message) => Object.assign(new Error(message),{status});
export const digest = value => createHash('sha256').update(value).digest('hex');
export const token = () => randomBytes(32).toString('hex');

export function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result=work();
    db.exec('COMMIT');
    return result;
  } catch(error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function migrate(db,seedLegacyProducts) {
  transaction(db,()=>{
    const version=db.prepare('PRAGMA user_version').get().user_version;
    if([1,2,3].includes(version))return;
    if(version!==0)throw Error('Unsupported catalogue schema');
    seedLegacyProducts();
    db.exec(`
      CREATE TABLE listings(id TEXT PRIMARY KEY, type TEXT NOT NULL, care TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL CHECK(status IN ('draft','active')), version INTEGER NOT NULL DEFAULT 1) STRICT;
      ALTER TABLE products ADD COLUMN listing_id TEXT REFERENCES listings(id);
      ALTER TABLE products ADD COLUMN parcel_g INTEGER CHECK(parcel_g>0);
      ALTER TABLE products ADD COLUMN shipping TEXT NOT NULL DEFAULT 'standard';
      CREATE INDEX products_listing ON products(listing_id);
      INSERT INTO listings(id,type,status) SELECT id,CASE category WHEN 'Seeds' THEN 'seeds'
        WHEN 'Pots' THEN 'pots' WHEN 'Tools' THEN 'tools' WHEN 'Soil' THEN 'soil' ELSE 'supplies' END,'active' FROM products;
      UPDATE products SET listing_id=id;
      CREATE TABLE operators(name TEXT PRIMARY KEY, role TEXT NOT NULL CHECK(role IN ('owner','staff'))) STRICT;
      CREATE TABLE tickets(hash TEXT PRIMARY KEY, actor TEXT NOT NULL REFERENCES operators(name), expires INTEGER NOT NULL) STRICT;
      CREATE TABLE sessions(hash TEXT PRIMARY KEY, actor TEXT NOT NULL REFERENCES operators(name), csrf TEXT NOT NULL, expires INTEGER NOT NULL) STRICT;
      CREATE TABLE audit(id INTEGER PRIMARY KEY, actor TEXT NOT NULL REFERENCES operators(name), action TEXT NOT NULL,
        target TEXT NOT NULL, sku TEXT, version INTEGER NOT NULL, at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP) STRICT;
      PRAGMA user_version=1;
    `);
  });
  transaction(db,()=>{
    if(db.prepare('PRAGMA user_version').get().user_version>=2)return;
    db.exec(`
      ALTER TABLE listings ADD COLUMN published_version INTEGER;
      ALTER TABLE listings ADD COLUMN retired INTEGER NOT NULL DEFAULT 0 CHECK(retired IN (0,1));
      UPDATE listings SET retired=1 WHERE status='draft' AND EXISTS(
        SELECT 1 FROM audit WHERE target=listings.id AND action='unpublish');
      CREATE TABLE published_variants(
        id TEXT PRIMARY KEY REFERENCES products(id), listing_id TEXT NOT NULL REFERENCES listings(id),
        name TEXT NOT NULL, category TEXT NOT NULL, details TEXT NOT NULL, price_minor INTEGER NOT NULL,
        art TEXT NOT NULL, tone TEXT NOT NULL, ink TEXT NOT NULL, care TEXT NOT NULL, position INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX published_listing ON published_variants(listing_id);
      CREATE VIEW public_variants AS
        SELECT p.id,p.listing_id,p.name,p.category,p.details,p.price_minor,p.art,p.tone,p.ink,l.care,p.rowid AS position
        FROM products p JOIN listings l ON l.id=p.listing_id
        WHERE l.status='active' AND l.published_version IS NULL
        UNION ALL SELECT id,listing_id,name,category,details,price_minor,art,tone,ink,care,position FROM published_variants;
      PRAGMA user_version=2;
    `);
  });
  transaction(db,()=>{
    if(db.prepare('PRAGMA user_version').get().user_version===3)return;
    db.exec(`
      CREATE TABLE stock_movements(
        sku TEXT NOT NULL REFERENCES products(id),
        revision INTEGER NOT NULL CHECK(revision>0),
        kind TEXT NOT NULL CHECK(kind IN ('opening','receipt','adjustment')),
        delta INTEGER NOT NULL,
        balance INTEGER NOT NULL CHECK(balance BETWEEN 0 AND 1000000000),
        reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 240),
        actor TEXT NOT NULL REFERENCES operators(name),
        batch TEXT, at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(sku,revision)
      ) STRICT;
      PRAGMA user_version=3;
    `);
  });
  transaction(db,()=>{
    const cols=db.prepare('PRAGMA table_info(published_variants)').all();
    if(!cols.some(c=>c.name==='shipping')){
      db.exec(`ALTER TABLE published_variants ADD COLUMN shipping TEXT;
        DROP VIEW public_variants;
        CREATE VIEW public_variants AS
          SELECT p.id,p.listing_id,p.name,p.category,p.details,p.price_minor,p.art,p.tone,p.ink,l.care,p.rowid AS position
          FROM products p JOIN listings l ON l.id=p.listing_id WHERE l.status='active' AND l.published_version IS NULL
          UNION ALL SELECT id,listing_id,name,category,details,price_minor,art,tone,ink,care,position FROM published_variants;`);
    }
    if(!cols.some(c=>c.name==='parcel_g'))db.exec('ALTER TABLE published_variants ADD COLUMN parcel_g INTEGER');
    db.exec(`CREATE TABLE IF NOT EXISTS care_templates(
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>=1),
      profile TEXT NOT NULL CHECK(json_valid(profile)), archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1))
    ) STRICT`);
    db.exec(`CREATE TABLE IF NOT EXISTS listing_care_profiles(
      listing_id TEXT PRIMARY KEY REFERENCES listings(id),
      draft TEXT NOT NULL CHECK(json_valid(draft)),
      published TEXT CHECK(published IS NULL OR json_valid(published))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS product_search_settings(
      sku TEXT PRIMARY KEY REFERENCES products(id),
      draft_title TEXT NOT NULL,
      draft_description TEXT NOT NULL,
      draft_noindex INTEGER NOT NULL CHECK(draft_noindex IN (0,1)),
      published_title TEXT,
      published_description TEXT,
      published_noindex INTEGER CHECK(published_noindex IN (0,1))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS product_photos(
      sku TEXT PRIMARY KEY REFERENCES products(id),
      draft BLOB, draft_alt TEXT,
      published BLOB, published_alt TEXT
    ) STRICT;`);
  });
}

export function audit(db,actor,action,target,version,sku=null) {
  db.prepare('INSERT INTO audit(actor,action,target,version,sku) VALUES(?,?,?,?,?)').run(actor,action,target,version,sku);
}

function field(value,label,max,optional=false) {
  const text=(value??'').trim();
  if((!optional&&!text)||text.length>max||/[\x00-\x1f]/.test(text))throw fail(422,'Check '+label+'.');
  return text;
}
function integer(value,label,max,min=0) {
  if(!/^\d+$/.test(value)||Number(value)>max||Number(value)<min)throw fail(422,'Check '+label+'.');
  return Number(value);
}
function validatePublication(db,listing) {
  const rows=db.prepare('SELECT * FROM products WHERE listing_id=?').all(listing.id);
  if(!rows.length || !Object.hasOwn(types,listing.type))throw fail(422,'Check the listing type and variants.');
  field(listing.care,'care notes',400,true);
  for(const row of rows){
    field(row.name,'variant name',100);
    const [pack,...notes]=row.details.split(' · ');
    field(pack,'unit or pack',100);
    field(notes.join(' · '),'use or material',200,true);
    integer(row.price_minor,'price in paise',100000000);
    if(row.parcel_g!==null)integer(row.parcel_g,'parcel weight',1000000,1);
    if(!shippingClasses.includes(row.shipping)||row.category!==types[listing.type])throw fail(422,'Check variant classification.');
  }
  return rows;
}


function freezeListing(db,listing){
  if(listing?.status==='active' && listing.published_version===null){
    // Freeze the whole public listing before touching any shared or variant fields.
    db.prepare(`INSERT INTO published_variants(id,listing_id,name,category,details,price_minor,art,tone,ink,care,position,shipping,parcel_g)
      SELECT v.*,p.shipping,p.parcel_g FROM public_variants v JOIN products p ON p.id=v.id WHERE v.listing_id=?`).run(listing.id);
    db.prepare('UPDATE listings SET published_version=version WHERE id=?').run(listing.id);
  }
}

export const publishedParcelWeightSql='CASE WHEN l.published_version IS NULL THEN p.parcel_g ELSE pv.parcel_g END';
export const publishedDeliveryVariantFromSql=`FROM public_variants v JOIN listings l ON l.id=v.listing_id
  JOIN products p ON p.id=v.id LEFT JOIN published_variants pv ON pv.id=v.id`;

export const maxParcelWeightBatch=15;
export const missingParcelWeightSql=`(${publishedParcelWeightSql}) IS NULL AND p.parcel_g IS NULL`;
export function reviewParcelWeightBatch(db,user,rows,{save=false}={}){
 if(user.role!=='owner')throw fail(403,'Only the owner can enter parcel weights in batches.');
 if(rows.length<1||rows.length>maxParcelWeightBatch||new Set(rows.map(r=>r.sku)).size!==rows.length)
  throw fail(422,'Enter weights for 1 to '+maxParcelWeightBatch+' different SKUs.');
 const lookup=db.prepare(`SELECT l.id,l.version,l.status,l.published_version,v.name
   ${publishedDeliveryVariantFromSql} WHERE v.id=? AND ${missingParcelWeightSql}`);
 const work=()=>{
  const resolved=rows.map(({sku,grams,version})=>{
   if(!/^[a-z][a-z0-9-]{0,39}$/.test(sku)||!Number.isSafeInteger(version)||version<1||
       !Number.isInteger(grams)||grams<1||grams>1000000)throw fail(422,'Check the SKU and enter a whole weight from 1 to 1,000,000 grams.');
   const listing=lookup.get(sku);
   if(!listing||listing.version!==version)throw fail(409,'A selected SKU changed, is no longer published, or already has a weight. No weights were saved.');
   return {sku,grams,version,listing};
  });
  if(save){
   const listings=new Map(resolved.map(r=>[r.listing.id,r.listing]));
   for(const listing of listings.values())freezeListing(db,listing);
   const updateWeight=db.prepare('UPDATE products SET parcel_g=? WHERE id=?');
   const updateVersion=db.prepare('UPDATE listings SET version=? WHERE id=?');
   for(const r of resolved){
    updateWeight.run(r.grams,r.sku);
    audit(db,user.name,'batch-parcel-weight',r.listing.id,r.version+1,r.sku);
   }
   for(const listing of listings.values())updateVersion.run(listing.version+1,listing.id);
  }
  return resolved;
 };
 return save?transaction(db,work):work();
}

export function careProfile(db,id,preview=false){
  const row=db.prepare('SELECT draft,published FROM listing_care_profiles WHERE listing_id=?').get(id);
  const profile=preview?row?.draft:row?.published;
  return profile?JSON.parse(profile):null;
}

export function productSeo(db,sku,preview=false){
  const r=db.prepare('SELECT * FROM product_search_settings WHERE sku=?').get(sku);
  return preview?{title:r?.draft_title,description:r?.draft_description,noindex:r?.draft_noindex===1}:
    {title:r?.published_title,description:r?.published_description,noindex:r?.published_noindex===1};
}

export function variantPhotoInfo(db,sku,preview=false){
  const column=preview?'draft':'published';
  return db.prepare(`SELECT ${column}_alt AS alt FROM product_photos WHERE sku=? AND ${column} IS NOT NULL`).get(sku);
}

export function saveVariantPhoto(db,user,sku,expected,image,altText){
  if(!['owner','staff'].includes(user.role))throw fail(403,'Staff access required.');
  return transaction(db,()=>{
    const listing=db.prepare('SELECT l.* FROM listings l JOIN products p ON p.listing_id=l.id WHERE p.id=?').get(sku);
    if(!listing)throw fail(404,'Variant not found.');
    if(String(listing.version)!==expected)throw fail(409,'Listing changed. Reopen the editor.');
    const alt=image?field(altText,'photo description',120):null;
    freezeListing(db,listing);
    db.prepare(`INSERT INTO product_photos(sku,draft,draft_alt) VALUES(?,?,?)
      ON CONFLICT(sku) DO UPDATE SET draft=excluded.draft,draft_alt=excluded.draft_alt`).run(sku,image,alt);
    db.prepare('UPDATE listings SET version=version+1 WHERE id=?').run(listing.id);
    audit(db,user.name,image?'photo-draft-save':'photo-draft-remove',listing.id,listing.version+1,sku);
    return listing.id;
  });
}

export function listingState(listing){
  if(listing.status==='draft')return listing.retired?'Retired · private':'Draft · private';
  if(listing.published_version!==null)return 'Public v'+listing.published_version+' · unpublished changes v'+listing.version;
  return 'Public v'+listing.version;
}
function variantFields(form){
  const sku=field(form.get('sku'),'SKU',40);
  if(!/^[a-z][a-z0-9-]*$/.test(sku)||sku in Object.prototype)throw fail(422,'Use a lowercase SKU starting with a letter.');
  const type=form.get('type');
  if(!Object.hasOwn(types,type))throw fail(422,'Choose a product type.');
  const care=field(form.get('care'),'care notes',400,true);
  const name=field(form.get('name'),'variant name',100);
  const pack=field(form.get('pack'),'unit or pack',100);
  const note=field(form.get('note'),'use or material',200,true);
  if(pack.includes(' · '))throw fail(422,'Use a single pack description.');
  const details=note?pack+' · '+note:pack;
  const price=integer(form.get('price'),'price in paise',100000000);
  const weight=form.get('weight')?integer(form.get('weight'),'parcel weight',1000000,1):null;
  const shipping=form.get('shipping');
  if(!shippingClasses.includes(shipping))throw fail(422,'Choose a shipping class.');
  return {sku,type,care,name,pack,note,details,price,weight,shipping};
}
function addVariant(db,id,v){
  db.prepare("INSERT INTO products(id,name,category,price_minor,details,art,tone,ink,listing_id,parcel_g,shipping) VALUES(?,?,?,?,?,'seed','#e5edda','#4d7c50',?,?,?)")
    .run(v.sku,v.name,types[v.type],v.price,v.details,id,v.weight,v.shipping);
}
function addDraft(db,v){
  db.prepare("INSERT INTO listings(id,type,care,status) VALUES(?,?,?,'draft')").run(v.sku,v.type,v.care);
  addVariant(db,v.sku,v);
}

export function draftCopySource(db,sku){
 const source=db.prepare(`SELECT p.id,p.listing_id,p.name,p.details,p.price_minor,p.shipping,p.parcel_g,
  l.type,l.care,l.version FROM products p JOIN listings l ON l.id=p.listing_id WHERE p.id=?`).get(sku);
 if(!source)throw fail(404,'Source product not found.');
 return {...source,profile:careProfile(db,source.listing_id,true),cancellationRule:skuCancellationRule(db,sku,true)};
}

export function copyProductDraft(db,user,sourceSku,form){
 if(!['owner','staff'].includes(user.role))throw fail(403,'Staff access required to copy a listing.');
 return transaction(db,()=>{
  const source=draftCopySource(db,sourceSku);
  if(form.get('version')!==String(source.version))throw fail(409,'The source draft changed. Reopen the copy page and review the latest details.');
  if(form.get('rule_version')!==(source.cancellationRule?String(source.cancellationRule.revision):''))
   throw fail(409,'The assigned cancellation rule changed. Reopen the copy page before continuing.');
  const [pack,...note]=source.details.split(' · ');
  const draft=variantFields(new URLSearchParams({
   sku:form.get('sku')??'',name:form.get('name')??'',type:source.type,care:source.care,pack,note:note.join(' · '),
   price:String(source.price_minor),weight:source.parcel_g??'',shipping:source.shipping,
  }));
  if(db.prepare('SELECT 1 FROM products WHERE id=?').get(draft.sku)||db.prepare('SELECT 1 FROM listings WHERE id=?').get(draft.sku))
   throw fail(409,'That SKU already exists. Choose a new SKU.');
  addDraft(db,draft);
  if(source.profile)db.prepare('INSERT INTO listing_care_profiles(listing_id,draft) VALUES(?,?)').run(draft.sku,JSON.stringify(source.profile));
  if(source.cancellationRule)assignDraftCancellationRule(db,draft.sku,String(source.cancellationRule.rule_id));
  audit(db,user.name,'copy-product-draft',draft.sku,1,sourceSku);
  return draft.sku;
 });
}

export function createCatalogueDrafts(db,user,forms,{preview=false}={}){
  if(user.role!=='owner')throw fail(403,'Only the owner can import draft products.');
  return transaction(db,()=>{
    const seen=new Set(),product=db.prepare('SELECT 1 FROM products WHERE id=?'),listing=db.prepare('SELECT 1 FROM listings WHERE id=?');
    const rows=forms.map((form,index)=>{
      try{
        const row=variantFields(form);
        if(seen.has(row.sku))throw fail(422,'A SKU occurs more than once in the file.');
        if(product.get(row.sku)||listing.get(row.sku))throw fail(409,'That SKU or listing already exists.');
        seen.add(row.sku);
        return row;
      }catch(error){
        if(!error.status)throw error;
        throw fail(error.status,'Product row '+(index+1)+': '+error.message);
      }
    });
    if(!preview)for(const row of rows){
      addDraft(db,row);
      audit(db,user.name,'bulk-create',row.sku,1,row.sku);
    }
    return rows;
  });
}

function setListingPublication(db,id,version,active){
  publishSkuCancellationRules(db,id,active);
  db.prepare('DELETE FROM published_variants WHERE listing_id=?').run(id);
  db.prepare('UPDATE listing_care_profiles SET published=CASE WHEN ? THEN draft ELSE NULL END WHERE listing_id=?').run(active?1:0,id);
  db.prepare(`UPDATE product_search_settings SET
    published_title=CASE WHEN ? THEN draft_title END,
    published_description=CASE WHEN ? THEN draft_description END,
    published_noindex=CASE WHEN ? THEN draft_noindex END
    WHERE sku IN (SELECT id FROM products WHERE listing_id=?)`).run(active?1:0,active?1:0,active?1:0,id);
  db.prepare(`UPDATE product_photos SET published=CASE WHEN ? THEN draft END,
    published_alt=CASE WHEN ? THEN draft_alt END WHERE sku IN (SELECT id FROM products WHERE listing_id=?)`)
    .run(active?1:0,active?1:0,id);
  db.prepare('UPDATE listings SET status=?, version=?, published_version=NULL, retired=? WHERE id=?').run(active?'active':'draft',version,active?0:1,id);
}

export const maxPublishBatch=100;
export const maxUpdatePublishBatch=20;
function updatePublicationSnapshot(db,row,variants){
 const prior=new Map(db.prepare('SELECT * FROM public_variants WHERE listing_id=?').all(row.id).map(v=>[v.id,v]));
 const previousWeights=new Map(db.prepare('SELECT id,shipping,parcel_g FROM published_variants WHERE listing_id=?').all(row.id).map(v=>[v.id,v]));
 const photos=db.prepare(`SELECT draft IS NOT published OR draft_alt IS NOT published_alt AS changed FROM product_photos WHERE sku=?`);
 const search=db.prepare(`SELECT coalesce(draft_title,'') IS NOT coalesce(published_title,'') OR
   coalesce(draft_description,'') IS NOT coalesce(published_description,'') OR
   coalesce(draft_noindex,0) IS NOT coalesce(published_noindex,0) AS changed FROM product_search_settings WHERE sku=?`);
 const profile=db.prepare('SELECT draft IS NOT published AS changed FROM listing_care_profiles WHERE listing_id=?').get(row.id);
 const defaultRule=db.prepare('SELECT max(revision) AS revision FROM cancellation_condition_versions').get().revision;
 const compared=variants.map(v=>{
  const previous=prior.get(v.id),beforeRule=skuCancellationRule(db,v.id),afterRule=skuCancellationRule(db,v.id,true);
  if(previous)Object.assign(previous,previousWeights.get(v.id));
  return {draft:v,previous,beforeRule,afterRule,photoChanged:!!photos.get(v.id)?.changed,searchChanged:!!search.get(v.id)?.changed};
 });
 const ruleKey=r=>r?[r.rule_id,r.revision]:['default',defaultRule];
 const stamp=digest(JSON.stringify(compared.map(v=>[v.draft.id,ruleKey(v.beforeRule),ruleKey(v.afterRule)])));
 return {compared,stamp,profileChanged:!!profile?.changed,careChanged:[...prior.values()].some(v=>v.care!==row.care)};
}
export function publishDraftBatch(db,user,choices,{preview=false,updates=false}={}){
  if(user.role!=='owner')throw fail(403,'Only the owner can publish draft listings.');
  const limit=updates?maxUpdatePublishBatch:maxPublishBatch;
  if(!Array.isArray(choices)||!choices.length||choices.length>limit)throw fail(422,'Select 1 to '+limit+' draft listings.');
  return transaction(db,()=>{
    const seen=new Set();
    const listing=db.prepare('SELECT * FROM listings WHERE id=?');
    const rows=choices.map(({id,version,stamp})=>{
      if(typeof id!=='string'||!/^[a-z][a-z0-9-]{0,39}$/.test(id)||seen.has(id))
        throw fail(422,'Select each valid draft at most once.');
      seen.add(id);
      const row=listing.get(id);
      const eligible=row&&!row.retired&&(updates?row.status==='active'&&row.published_version!==null:row.status==='draft');
      if(!eligible||(!preview&&row.version!==version))
        throw fail(409,'A selected draft changed or is no longer eligible. Review the batch again.');
      let variants;
      try{variants=validatePublication(db,row)}
      catch(error){
        if(!error.status)throw error;
        throw fail(error.status,'Listing '+id+': '+error.message);
      }
      const snapshot=updates?updatePublicationSnapshot(db,row,variants):null;
      if(!preview&&updates&&snapshot.stamp!==stamp)
        throw fail(409,'A cancellation condition changed during review. Nothing was published. Review the batch again.');
      return {id:row.id,version:row.version,variants,...snapshot};
    });
    if(!preview)for(const row of rows){
      setListingPublication(db,row.id,row.version+1,true);
      audit(db,user.name,'publish',row.id,row.version+1);
    }
    return rows;
  });
}

function readCareProfile(form){
  const light=form.get('light')??'';
  if(!Object.hasOwn(lightOptions,light))throw fail(422,'Choose a listed light requirement.');
  const chosen=form.getAll('growing_space');
  if(chosen.some(code=>!validPlantingSpace(code))||new Set(chosen).size!==chosen.length)
    throw fail(422,'Choose only listed planting spaces.');
  return {light,water:field(form.get('water'),'watering',180,true),
    placement:field(form.get('placement'),'where to grow it',180,true),
    space:field(form.get('space'),'space when mature',180,true),...(chosen.length?{spaces:publishedSpaces(chosen)}:{})};
}

export function careTemplates(db,includeArchived=false){
 return db.prepare('SELECT id,name,version,profile,archived FROM care_templates WHERE archived=0 OR ?=1 ORDER BY archived,name,id').all(includeArchived?1:0)
  .map(row=>({...row,profile:JSON.parse(row.profile)}));
}
export function careTemplate(db,raw){
 if(!/^[1-9][0-9]{0,8}$/.test(raw??''))throw fail(404,'Care template not found.');
 const row=db.prepare('SELECT * FROM care_templates WHERE id=?').get(Number(raw));
 if(!row)throw fail(404,'Care template not found.');
 return {...row,profile:JSON.parse(row.profile)};
}
function selectedCareTemplate(db,value){
 const match=/^([1-9][0-9]{0,8}):([1-9][0-9]{0,8})$/.exec(value??'');
 if(!match)throw fail(422,'Choose a saved care template.');
 const row=careTemplate(db,match[1]);
 if(row.archived||row.version!==Number(match[2]))throw fail(409,'This template changed. Reopen the listing before applying it.');
 return row;
}
export const maxCareBatch=15;
export const careBatchEligibilitySql=`l.retired=0 AND l.type IN ('seeds','sapling')
 AND NOT EXISTS(SELECT 1 FROM listing_care_profiles c WHERE c.listing_id=l.id)`;
function writeGrowingDraft(db,listing,profile,version){
 freezeListing(db,listing);
 db.prepare(`INSERT INTO listing_care_profiles(listing_id,draft) VALUES(?,?)
  ON CONFLICT(listing_id) DO UPDATE SET draft=excluded.draft`).run(listing.id,JSON.stringify(profile));
 db.prepare('UPDATE listings SET version=? WHERE id=?').run(version,listing.id);
}
export function reviewCareBatch(db,user,selection,choices,{save=false}={}){
 if(user.role!=='owner')throw fail(403,'Only the owner can apply care templates in batches.');
 if(!choices.length||choices.length>maxCareBatch||new Set(choices.map(r=>r.id)).size!==choices.length)
  throw fail(422,'Choose 1 to '+maxCareBatch+' different listings.');
 const work=()=>{
  const template=selectedCareTemplate(db,selection);
  const lookup=db.prepare(`SELECT l.*,coalesce((SELECT p.name FROM products p WHERE p.listing_id=l.id ORDER BY p.rowid LIMIT 1),l.id) AS name
    FROM listings l WHERE l.id=? AND ${careBatchEligibilitySql}`);
  const listings=choices.map(({id,version})=>{
   if(!/^[a-z][a-z0-9-]{0,39}$/.test(id)||!Number.isSafeInteger(version)||version<1)throw fail(422,'Select a valid listing.');
   const row=lookup.get(id);
   if(!row||row.version!==version)throw fail(409,'A selected listing changed or already has saved growing requirements. No drafts were changed.');
   return row;
  });
  if(save)for(const listing of listings){
   writeGrowingDraft(db,listing,template.profile,listing.version+1);
   audit(db,user.name,'batch-care-template',listing.id,listing.version+1);
  }
  return {template,listings};
 };
 return save?transaction(db,work):work();
}
export function editCareTemplate(db,user,raw,form,action){
 if(user.role!=='owner')throw fail(403,'Only the owner can manage shared care templates.');
 return transaction(db,()=>{
  if(action==='create'||action==='save'){
   const name=field(form.get('name'),'template name',80),profile=readCareProfile(form);
   if(!profile.light&&!profile.water&&!profile.placement&&!profile.space&&!profile.spaces?.length)
    throw fail(422,'Add at least one growing requirement to the template.');
   if(action==='create'){
    if(db.prepare('SELECT count(*) n FROM care_templates WHERE archived=0').get().n>=100)throw fail(409,'Archive an unused template before adding another.');
    const id=Number(db.prepare('INSERT INTO care_templates(name,version,profile) VALUES(?,1,?)').run(name,JSON.stringify(profile)).lastInsertRowid);
    audit(db,user.name,'care-template-create',String(id),1);
    return id;
   }
   const row=careTemplate(db,raw);
   if(String(row.version)!==form.get('version')||row.archived)throw fail(409,'The template changed or was archived. Reopen it before saving.');
   db.prepare('UPDATE care_templates SET name=?,profile=?,version=version+1 WHERE id=?').run(name,JSON.stringify(profile),row.id);
   audit(db,user.name,'care-template-save',String(row.id),row.version+1);
   return row.id;
  }
  const row=careTemplate(db,raw),archived=action==='archive'?1:0;
  if(!['archive','restore'].includes(action)||String(row.version)!==form.get('version')||row.archived===archived)
   throw fail(409,'The template changed. Refresh before trying again.');
  if(!archived&&db.prepare('SELECT count(*) n FROM care_templates WHERE archived=0').get().n>=100)
   throw fail(409,'Archive an unused template before restoring another.');
  db.prepare('UPDATE care_templates SET archived=?,version=version+1 WHERE id=?').run(archived,row.id);
  audit(db,user.name,'care-template-'+action,String(row.id),row.version+1);
  return row.id;
 });
}

export function save(db,user,id,form,action) {
  return transaction(db,()=>{
    const listing=id && db.prepare('SELECT * FROM listings WHERE id=?').get(id);
    if((id||['care-profile','apply-care-template','apply-packaging-preset','product-seo'].includes(action))&&!listing)throw fail(404,'Listing not found.');
    if((action==='publish'||action==='unpublish')&&user.role!=='owner')throw fail(403,'Owner access required.');
    if(listing && String(listing.version)!==form.get('version'))throw fail(409,'Another edit was saved. Reopen this listing before trying again.');
    const version=listing?listing.version+1:1;
    if(action==='publish'||action==='unpublish'){
      const active=action==='publish';
      if((listing.status==='active')===active && !(active && listing.published_version!==null))throw fail(409,'Listing status already changed.');
      if(active)validatePublication(db,listing);
      setListingPublication(db,id,version,active);
    } else if(action==='apply-packaging-preset'){
      const sku=field(form.get('sku'),'SKU',40);
      if(!db.prepare('SELECT 1 FROM products WHERE id=? AND listing_id=?').get(sku,id))throw fail(404,'Variant not found in this listing.');
      if(form.get('checked')!=='on')throw fail(422,'Confirm that the shipping class and packed weight fit this variant.');
      const preset=packagingPresetForCopy(db,form.get('preset'));
      freezeListing(db,listing);
      db.prepare('UPDATE products SET parcel_g=?,shipping=? WHERE id=?').run(preset.weight,preset.shipping,sku);
      db.prepare('UPDATE listings SET version=? WHERE id=?').run(version,id);
    } else if(action==='product-seo'){
      const sku=field(form.get('sku'),'SKU',40);
      if(!db.prepare('SELECT 1 FROM products WHERE id=? AND listing_id=?').get(sku,id))throw fail(404,'Variant not found in this listing.');
      const title=field(form.get('seo_title'),'search title',70,true);
      const description=field(form.get('seo_description'),'search description',160,true);
      const noindex=form.get('seo_noindex');
      if(noindex!==null&&noindex!=='on')throw fail(422,'Choose a valid search indexing setting.');
      freezeListing(db,listing);
      db.prepare(`INSERT INTO product_search_settings(sku,draft_title,draft_description,draft_noindex) VALUES(?,?,?,?)
        ON CONFLICT(sku) DO UPDATE SET draft_title=excluded.draft_title,
        draft_description=excluded.draft_description,draft_noindex=excluded.draft_noindex`).run(sku,title,description,noindex==='on'?1:0);
      db.prepare('UPDATE listings SET version=? WHERE id=?').run(version,id);
    } else if(action==='care-profile'||action==='apply-care-template'){
      const draft=action==='apply-care-template'?selectedCareTemplate(db,form.get('template')).profile:readCareProfile(form);
      if(action==='apply-care-template'&&careProfile(db,id,true)&&form.get('replace')!=='on')
        throw fail(422,'Confirm that you want to replace the saved growing requirements draft.');
      writeGrowingDraft(db,listing,draft,version);
    } else {
      freezeListing(db,listing);
      const v=variantFields(form);
      const existing=db.prepare('SELECT listing_id FROM products WHERE id=?').get(v.sku);
      if(action==='edit' ? !existing||existing.listing_id!==id : !!existing)throw fail(409,'SKU conflict.');
      if(!listing){
        id=v.sku;
        addDraft(db,v);
      }else{
        db.prepare('UPDATE listings SET type=?,care=?,version=? WHERE id=?').run(v.type,v.care,version,id);
        db.prepare('UPDATE products SET category=? WHERE listing_id=?').run(types[v.type],id);
        if(action==='edit'){
          db.prepare('UPDATE products SET name=?,details=?,price_minor=?,parcel_g=?,shipping=? WHERE id=?')
            .run(v.name,v.details,v.price,v.weight,v.shipping,v.sku);
        }else addVariant(db,id,v);
      }
      assignDraftCancellationRule(db,v.sku,form.get('cancellation_rule'));
    }
    audit(db,user.name,action,id,version,['create','edit','variant','product-seo','apply-packaging-preset'].includes(action)?form.get('sku'):null);
    return id;
  });
}
