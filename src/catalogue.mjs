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
    if(version===1)return;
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
export function save(db,user,id,form,action) {
  return transaction(db,()=>{
    const listing=id && db.prepare('SELECT * FROM listings WHERE id=?').get(id);
    if(id&&!listing)throw fail(404,'Listing not found.');
    if((action==='publish'||action==='unpublish')&&user.role!=='owner')throw fail(403,'Owner access required.');
    if(listing && String(listing.version)!==form.get('version'))throw fail(409,'Another edit was saved. Reopen this listing before trying again.');
    const version=listing?listing.version+1:1;
    if(action==='publish'||action==='unpublish'){
      const active=action==='publish';
      if((listing.status==='active')===active)throw fail(409,'Listing status already changed.');
      db.prepare('UPDATE listings SET status=?, version=? WHERE id=?').run(active?'active':'draft',version,id);
    } else {
      if(listing?.status==='active')throw fail(409,'Unpublish before editing.');
      const sku=field(form.get('sku'),'SKU',40);
      if(!/^[a-z][a-z0-9-]*$/.test(sku)||sku in Object.prototype)throw fail(422,'Use a lowercase SKU starting with a letter.');
      const existing=db.prepare('SELECT listing_id FROM products WHERE id=?').get(sku);
      if(action==='edit' ? !existing||existing.listing_id!==id : !!existing)throw fail(409,'SKU conflict.');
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
      if(!listing){
        id=sku;
        db.prepare("INSERT INTO listings(id,type,care,status) VALUES(?,?,?,'draft')").run(id,type,care);
      }else{
        db.prepare('UPDATE listings SET type=?,care=?,version=? WHERE id=?').run(type,care,version,id);
        db.prepare('UPDATE products SET category=? WHERE listing_id=?').run(types[type],id);
      }
      if(action==='edit'){
        db.prepare('UPDATE products SET name=?,details=?,price_minor=?,parcel_g=?,shipping=? WHERE id=?')
          .run(name,details,price,weight,shipping,sku);
      }else{
        db.prepare("INSERT INTO products(id,name,category,price_minor,details,art,tone,ink,listing_id,parcel_g,shipping) VALUES(?,?,?,?,?,'seed','#e5edda','#4d7c50',?,?,?)")
          .run(sku,name,types[type],price,details,id,weight,shipping);
      }
    }
    audit(db,user.name,action,id,version,['create','edit','variant'].includes(action)?form.get('sku'):null);
    return id;
  });
}
