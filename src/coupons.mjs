import {audit,fail,transaction} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';
import {basketPicker,deliveryBasketsPath,deliveryLines,listSavedDeliveryTestBaskets,loadDeliveryTestBasket,quoteDelivery,quoteSummary,testBasket} from './delivery.mjs';

const codePattern=/^[A-Z0-9][A-Z0-9-]{2,23}$/;
const skuPattern=/^[a-z][a-z0-9-]{0,39}$/;
export function normalizeCoupon(raw){
 if(raw===undefined||raw==='')return null;
 if(typeof raw!=='string'||raw.length>32)throw fail(422,'Enter a valid coupon code.');
 const value=raw.trim().toUpperCase();
 if(!value)return null;
 if(!codePattern.test(value))throw fail(422,'Enter a coupon code using 3–24 letters, numbers or hyphens.');
 return value;
}

export function migrateCoupons(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS demo_coupons(
  code TEXT PRIMARY KEY,
  revision INTEGER NOT NULL CHECK(revision>=1),
  label TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('fixed','percent')),
  value INTEGER NOT NULL CHECK(value>=1),
  min_minor INTEGER NOT NULL CHECK(min_minor>=0),
  starts_ms INTEGER,
  ends_ms INTEGER,
  usage_limit INTEGER,
  included_skus TEXT NOT NULL,
  excluded_skus TEXT NOT NULL,
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1))
 ) STRICT;
 CREATE TABLE IF NOT EXISTS demo_coupon_uses(
  order_id TEXT PRIMARY KEY REFERENCES orders(id),
  code TEXT NOT NULL REFERENCES demo_coupons(code),
  discount_minor INTEGER NOT NULL CHECK(discount_minor>0),
  redeemed_at INTEGER NOT NULL
 ) STRICT;
 CREATE INDEX IF NOT EXISTS demo_coupon_uses_code ON demo_coupon_uses(code);
 CREATE TABLE IF NOT EXISTS demo_coupon_allocations(
  order_id TEXT NOT NULL REFERENCES demo_coupon_uses(order_id),
  sku TEXT NOT NULL,
  discount_minor INTEGER NOT NULL CHECK(discount_minor>0),
  PRIMARY KEY(order_id,sku),
  FOREIGN KEY(order_id,sku) REFERENCES order_items(order_id,product_id)
 ) STRICT;
 `);
}

function countUses(db,code){
 return db.prepare('SELECT count(*) AS n FROM demo_coupon_uses WHERE code=?').get(code).n;
}
function int(raw,max,label,min=0){
 if(!/^\d{1,10}$/.test(raw??'')||Number(raw)<min||Number(raw)>max)throw fail(422,'Check '+label+'.');
 return Number(raw);
}
function datetime(value){
 if(!value)return null;
 if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value))throw fail(422,'Enter a UTC date and time.');
 const ms=Date.parse(value+':00Z');
 if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,16)!==value)throw fail(422,'Enter a valid UTC date and time.');
 return ms;
}
function skuList(db,field){
 const raw=(field??'').trim();
 if(!raw)return [];
 if(raw.length>1500)throw fail(422,'Use at most 25 existing SKUs per list.');
 const items=raw.split(',').map(x=>x.trim());
 if(items.length>25||new Set(items).size!==items.length||items.some(s=>!skuPattern.test(s)||!db.prepare('SELECT 1 FROM products WHERE id=?').get(s)))
  throw fail(422,'Use comma-separated existing SKUs, each only once.');
 return items.sort();
}

function couponEditContext(db,user,form){
 if(user.role!=='owner')throw fail(403,'Only the owner can edit demo coupons.');
 const code=normalizeCoupon(form.get('code')??'');
 if(!code)throw fail(422,'Enter a coupon code.');
 const previous=db.prepare('SELECT * FROM demo_coupons WHERE code=?').get(code);
 if(form.get('revision')!==String(previous?.revision??0))throw fail(409,'This coupon changed or already exists. Reopen the editor.');
 return {code,previous,uses:countUses(db,code)};
}
function couponDraft(form,db,{code,previous,uses}){
 const label=(form.get('label')??'').trim();
 if(!label||label.length>90||/[\x00-\x1f]/.test(label))throw fail(422,'Enter an internal coupon label up to 90 characters.');
 const kind=form.get('kind');
 if(!['fixed','percent'].includes(kind))throw fail(422,'Choose fixed amount or percentage.');
 const value=int(form.get('value'),kind==='percent'?100:100000000,'the discount',1);
 const min=int(form.get('min'),100000000,'minimum eligible spend');
 const start=datetime(form.get('starts')),end=datetime(form.get('ends'));
 if(start!==null&&end!==null&&end<=start)throw fail(422,'The end time must be after the start time.');
 const limit=form.get('limit')?int(form.get('limit'),1000000,'maximum redemptions',1):null;
 if(limit!==null&&limit<uses)throw fail(422,'Limit cannot be below completed redemptions.');
 const include=skuList(db,form.get('include')),exclude=skuList(db,form.get('exclude'));
 if(include.some(s=>exclude.includes(s)))throw fail(422,'A SKU cannot be in both lists.');
 const revision=(previous?.revision??0)+1;
 return {code,revision,label,kind,value,min_minor:min,starts_ms:start,ends_ms:end,usage_limit:limit,
  included_skus:JSON.stringify(include),excluded_skus:JSON.stringify(exclude),enabled:Number(form.get('enabled')==='on')};
}

export function saveCoupon(db,user,form){
 if(user.role!=='owner')throw fail(403,'Only the owner can edit demo coupons.');
 return transaction(db,()=>{
  const r=couponDraft(form,db,couponEditContext(db,user,form));
  db.prepare(`INSERT INTO demo_coupons VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(code) DO UPDATE SET
    revision=excluded.revision,label=excluded.label,kind=excluded.kind,value=excluded.value,min_minor=excluded.min_minor,
    starts_ms=excluded.starts_ms,ends_ms=excluded.ends_ms,usage_limit=excluded.usage_limit,included_skus=excluded.included_skus,
    excluded_skus=excluded.excluded_skus,enabled=excluded.enabled`).run(r.code,r.revision,r.label,r.kind,r.value,r.min_minor,r.starts_ms,r.ends_ms,r.usage_limit,r.included_skus,r.excluded_skus,r.enabled);
  audit(db,user.name,'demo-coupon-save',r.code,r.revision);
  return r.code;
 });
}

function proposal(r,lines,now,uses){
 if(!r||!r.enabled||(r.starts_ms!==null&&now<r.starts_ms)||(r.ends_ms!==null&&now>=r.ends_ms)||
  (r.usage_limit!==null&&uses>=r.usage_limit))throw fail(422,'This demo coupon is unavailable or expired.');
 const include=JSON.parse(r.included_skus),exclude=JSON.parse(r.excluded_skus);
 const scoped=lines.filter(l=>(!include.length||include.includes(l.id))&&!exclude.includes(l.id)&&l.unitMinor>0);
 const eligible=scoped.reduce((sum,l)=>sum+l.unitMinor*l.quantity,0);
 if(!eligible||eligible<r.min_minor)throw fail(422,'This basket does not meet the coupon’s eligible-product minimum.');
 const discountMinor=r.kind==='fixed'?Math.min(r.value,eligible):Math.floor(eligible*r.value/100);
 if(!discountMinor)throw fail(422,'This coupon does not produce a discount for the eligible items.');
 const shares=scoped.map(l=>{
  const scaled=BigInt(l.unitMinor*l.quantity)*BigInt(discountMinor);
  return {sku:l.id,discountMinor:Number(scaled/BigInt(eligible)),remainder:scaled%BigInt(eligible)};
 }).sort((a,b)=>b.remainder===a.remainder?a.sku.localeCompare(b.sku):b.remainder>a.remainder?1:-1);
 const remaining=discountMinor-shares.reduce((sum,l)=>sum+l.discountMinor,0);
 for(let i=0;i<remaining;i++)shares[i].discountMinor++;
 const allocations=shares.filter(l=>l.discountMinor>0).map(({sku,discountMinor})=>({sku,discountMinor}));
 return {code:r.code,revision:r.revision,discountMinor,allocations};
}
export function quoteDemoCheckout(db,pin,items,rawCoupon,now){
 const lines=deliveryLines(db,items);
 const quote=quoteDelivery(db,pin,lines);
 const code=normalizeCoupon(rawCoupon);
 if(!code||!quote.allEligible)return quote;
 const saved=db.prepare('SELECT * FROM demo_coupons WHERE code=?').get(code);
 const coupon=proposal(saved,lines,now,saved?.usage_limit!=null?countUses(db,code):0);
 return {...quote,coupon,totalMinor:quote.totalMinor-coupon.discountMinor};
}

export function saveCouponUse(db,id,quote,now){
 if(!quote?.coupon)return;
 db.prepare('INSERT INTO demo_coupon_uses VALUES(?,?,?,?)').run(id,quote.coupon.code,quote.coupon.discountMinor,now);
 const add=db.prepare('INSERT INTO demo_coupon_allocations VALUES(?,?,?)');
 for(const l of quote.coupon.allocations)add.run(id,l.sku,l.discountMinor);
}
export function savedCouponUse(db,id){
 return db.prepare('SELECT code,discount_minor AS discountMinor FROM demo_coupon_uses WHERE order_id=?').get(id)??null;
}

export const couponPreviewPath='/admin/coupons/preview';
const previewMoney=n=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(n/100);
export function openCouponPreview(db,user,query,now){
 const id=query.get('basket');
 if(id===null)return couponPreviewPanel(db,user,query,now);
 const {form,name}=loadDeliveryTestBasket(db,user,id);
 form.set('code',query.get('code')??'');
 return couponPreviewPanel(db,user,form,now,false,{name,id});
}
export function couponPreviewPanel(db,user,form,now,run=false,loaded=null){
 if(user.role!=='owner')throw fail(403,'Only the owner can preview demo coupons.');
 const pin=(form.get('pin')??'000000').slice(0,6),raw=(form.get('code')??'').slice(0,32);
 const baskets=listSavedDeliveryTestBaskets(db,user);
 const savedPicker=`<section><h2>Start with a saved test basket</h2>
 ${baskets.length?`<form method="get" action="${couponPreviewPath}">
 <input type="hidden" name="code" value="${h(raw)}">
 <label>Saved delivery test basket<select name="basket" required>
 <option value="">Choose a basket</option>${baskets.map(b=>`<option value="${b.id}"${String(b.id)===loaded?.id?' selected':''}>${h(b.name)}</option>`).join('')}
 </select></label><button>Load saved basket</button></form>
 <p>Loading replaces the basket and PIN in this preview. Changes here don’t edit the saved basket.</p>`:'<p>No delivery test baskets saved yet.</p>'}
 <p><a href="${deliveryBasketsPath}">Manage saved delivery test baskets</a></p>
 ${loaded?`<p role="status">Loaded <strong>${h(loaded.name)}</strong>. Preview the coupon when ready.</p>`:''}</section>`;
 let result='';
 if(run){
  try{
   const items=testBasket(form);
   const base=quoteDemoCheckout(db,form.get('pin'),items,undefined,now);
   result=quoteSummary(base,'Basket before coupon');
   if(!base.allEligible)result+='<p><strong>Coupon not evaluated.</strong> Resolve the demo delivery restrictions first.</p>';
   else{
    const code=normalizeCoupon(form.get('code'));
    if(!code)throw fail(422,'Enter a demo coupon code.');
    const trial=quoteDemoCheckout(db,pin,items,code,now);
    const discount=trial.coupon;
    result+=`<section aria-live="polite"><h2>Coupon preview</h2>
    <p><strong>${h(discount.code)}</strong> is eligible for this demo basket.</p>
    <p>Discount on eligible items: <strong>${previewMoney(discount.discountMinor)}</strong>. Demo delivery fee remains ${previewMoney(trial.shippingMinor)}.</p>
    <p>Total with coupon: <strong>${previewMoney(trial.totalMinor)}</strong></p>
    <ul>${discount.allocations.map(line=>`<li>SKU ${h(line.sku)}: ${previewMoney(line.discountMinor)} discount</li>`).join('')}</ul></section>`;
   }
  }catch(error){
   if(error.status!==422)throw error;
   result+=`<p role="status"><strong>Coupon not applied.</strong> ${h(error.message)}</p>`;
  }
 }
 return `<p><a href="/admin/coupons">Back to Demo coupons</a></p>
 <p>Use saved coupon settings, published prices and published demo delivery rules. This preview doesn’t check available stock, reserve items, place an order, or count as a redemption.</p>
 ${savedPicker}
 ${result}<form method="post" action="${couponPreviewPath}/quote">
 <input type="hidden" name="csrf" value="${h(user.csrf)}">
 <label>Demo coupon code<input name="code" maxlength="24" value="${h(raw)}" required></label>
 <label>Synthetic test PIN<input name="pin" inputmode="numeric" required maxlength="6" pattern="0[0-9]{5}" value="${h(pin)}"></label>
 ${basketPicker(db,form,couponPreviewPath+'/search')}
 <button>Preview coupon on basket</button></form>`;
}

export const couponComparisonPath='/admin/coupons/compare';
export function compareCouponDraft(db,user,form,now){
 const context=couponEditContext(db,user,form);
 const draft=couponDraft(form,db,context);
 const basket=form.get('basket')??'';
 const saved=loadDeliveryTestBasket(db,user,basket);
 const lines=deliveryLines(db,testBasket(saved.form));
 const base=quoteDelivery(db,saved.form.get('pin'),lines);
 const result=(title,settings)=>{
  let outcome;
  if(!settings)outcome='No saved coupon with this code.';
  else if(!base.allEligible)outcome='Not evaluated: this basket has demo delivery restrictions.';
  else{
   try{
    const discount=proposal(settings,lines,now,context.uses).discountMinor;
    return `<section><h3>${title}</h3><p>Discount: <strong>${previewMoney(discount)}</strong></p>
    <p>Total: <strong>${previewMoney(base.totalMinor-discount)}</strong></p></section>`;
   }catch(error){
    if(error.status!==422)throw error;
    outcome=error.message;
   }
  }
  return `<section><h3>${title}</h3><p>${h(outcome)}</p>${base.allEligible?`<p>Total without coupon: <strong>${previewMoney(base.totalMinor)}</strong></p>`:''}</section>`;
 };
 const comparison=`<section id="coupon-comparison"><h2>Saved versus proposed coupon</h2>
 <p>Nothing was saved. Both results use <strong>${h(saved.name)}</strong>, the same published prices, and the same demo delivery rules.</p>
 ${quoteSummary(base,'Basket before coupon')}
 <div class="comparison-columns">${result('Saved settings',context.previous)}${result('Proposed settings',draft)}</div></section>`;
 return couponsPanel(db,user,context.previous?.code??null,{draft,basket,comparison});
}

const couponStatuses={active:'Active',scheduled:'Scheduled',expired:'Expired',exhausted:'Limit reached',disabled:'Disabled'};
const couponPageSize=25;
export function browseCoupons(db,query,now){
 const q=(query.get('q')??'').trim(),status=query.get('status')??'',pageText=query.get('page')??'1';
 if(q.length>90||/[\x00-\x1f\x7f]/.test(q))throw fail(422,'Search using up to 90 characters.');
 if(status&&!Object.hasOwn(couponStatuses,status))throw fail(422,'Choose a coupon status.');
 if(!/^[1-9][0-9]{0,8}$/.test(pageText))throw fail(422,'Choose a valid results page.');
 const classified=`WITH coupon_rows AS (
  SELECT c.code,c.label,c.usage_limit,
  (SELECT count(*) FROM demo_coupon_uses u WHERE u.code=c.code) AS uses,
  c.enabled,c.starts_ms,c.ends_ms FROM demo_coupons c
  WHERE instr(lower(c.code),lower(?))>0 OR instr(lower(c.label),lower(?))>0
 ), classified AS (
  SELECT *,CASE
   WHEN enabled=0 THEN 'disabled'
   WHEN ends_ms IS NOT NULL AND ends_ms<=? THEN 'expired'
   WHEN usage_limit IS NOT NULL AND uses>=usage_limit THEN 'exhausted'
   WHEN starts_ms IS NOT NULL AND starts_ms>? THEN 'scheduled'
   ELSE 'active' END AS status FROM coupon_rows
 )`;
 const args=[q,q,now,now,status,status];
 const where=" FROM classified WHERE (?='' OR status=?)";
 const count=db.prepare(classified+' SELECT count(*) AS n'+where).get(...args).n;
 const pages=Math.max(1,Math.ceil(count/couponPageSize)),page=Math.min(Number(pageText),pages);
 const rows=db.prepare(classified+' SELECT code,label,uses,usage_limit,status'+where+' ORDER BY code LIMIT ? OFFSET ?')
  .all(...args,couponPageSize,(page-1)*couponPageSize);
 const pageHref=n=>{
  const params=new URLSearchParams();
  if(q)params.set('q',q);
  if(status)params.set('status',status);
  if(n!==1)params.set('page',n);
  return '/admin/coupons'+(params.size?'?'+params:'');
 };
 return `<section aria-labelledby="coupon-results-title">
 <h2 id="coupon-results-title">Find demo coupons</h2>
 <form method="get" action="/admin/coupons">
 <label>Search by code or label<input type="search" name="q" value="${h(q)}" maxlength="90"></label>
 <label>Coupon status<select name="status"><option value="">All statuses</option>
 ${Object.entries(couponStatuses).map(([key,label])=>`<option value="${key}"${key===status?' selected':''}>${label}</option>`).join('')}
 </select></label><button>Filter coupons</button> ${q||status?'<a href="/admin/coupons">Clear filters</a>':''}
 </form>
 <p>Active means enabled, within its redemption dates, and below its cap. Basket rules still apply.</p>
 <p>${count} matching coupon(s)${count?` · Page ${page} of ${pages}`:''}</p>
 ${rows.length?`<ul>${rows.map(c=>`<li><a href="/admin/coupons/${h(c.code)}">${h(c.code)} · ${h(c.label)}</a> ·
 <strong>${couponStatuses[c.status]}</strong> · ${c.uses}${c.usage_limit===null?'':' of '+c.usage_limit} redeemed</li>`).join('')}</ul>`
 :'<p>No coupons match these filters.</p>'}
 ${pages>1?`<nav aria-label="Coupon results pages">${page>1?`<a href="${h(pageHref(page-1))}">Previous page</a>`:''}
 ${page<pages?`<a href="${h(pageHref(page+1))}">Next page</a>`:''}</nav>`:''}</section>`;
}
export function couponsPanel(db,user,code=null,review=null,results=''){
 const r=code&&db.prepare('SELECT * FROM demo_coupons WHERE code=?').get(code);
 if(code&&!r)throw fail(404,'Demo coupon not found.');
 const owner=user.role==='owner';
 if(!owner&&r)return `<a href="/admin/coupons">Back to coupons</a><p>${h(r.code)} · ${h(r.label)} · ${r.enabled?'Enabled':'Off'} · ${countUses(db,r.code)} redemptions</p>`;
 const edit=review?.draft??r;
 const baskets=owner?listSavedDeliveryTestBaskets(db,user):[];
 const input=(name,label,value,extra='')=>`<label>${label}<input name="${name}" value="${h(value??'')}" ${extra}></label>`;
 const asTime=ms=>ms==null?'':new Date(ms).toISOString().slice(0,16);
 return `<p>Demo only. One code per order. Discounts apply to eligible items, not delivery. Times are UTC.</p>
  ${owner?'<p><a href="/admin/reports/coupons">Coupon redemption report</a></p>':''}
 ${results||'<p><a href="/admin/coupons">Back to all demo coupons</a></p>'}
 ${owner?`<p><a href="${couponPreviewPath}${r?'?code='+encodeURIComponent(r.code):''}">Preview a coupon on a demo basket</a></p><h2>${r?'Edit demo coupon':'Create demo coupon'}</h2>${r?`<p>${countUses(db,r.code)} completed redemptions · <a href="/admin/coupons">Create another</a></p>`:''}
 ${review?.comparison??''}
 <form method="post" action="/admin/coupons/save">
 <input type="hidden" name="csrf" value="${h(user.csrf)}"><input type="hidden" name="revision" value="${review?review.draft.revision-1:r?.revision??0}">
 ${input('code','Coupon code',edit?.code,r?'readonly':'required maxlength="24"')}
 ${input('label','Internal label',edit?.label,'required maxlength="90"')}
 <label>Discount type<select name="kind"><option value="fixed">Fixed amount in paise</option><option value="percent" ${edit?.kind==='percent'?'selected':''}>Whole percent</option></select></label>
 ${input('value','Discount value',edit?.value,'type="number" required min="1" step="1"')}
 ${input('min','Minimum eligible item subtotal (paise)',edit?.min_minor??0,'type="number" required min="0" step="1"')}
 ${input('starts','Starts at (UTC, optional)',asTime(edit?.starts_ms),'type="datetime-local"')}
 ${input('ends','Ends at (UTC, optional)',asTime(edit?.ends_ms),'type="datetime-local"')}
 ${input('limit','Maximum total redemptions (optional)',edit?.usage_limit,'type="number" min="1" step="1"')}
 ${input('include','Include only these SKUs (comma-separated, optional)',edit?JSON.parse(edit.included_skus).join(', '):'')}
 ${input('exclude','Exclude SKUs (comma-separated, optional)',edit?JSON.parse(edit.excluded_skus).join(', '):'')}
 <label><input type="checkbox" name="enabled" ${edit?.enabled?'checked':''}> Enable demo coupon</label>
 <button>Save demo coupon</button>
 <fieldset><legend>Compare before saving</legend>
 <p>Try these edits on a saved delivery test basket. This won’t save the coupon or use a redemption.</p>
 ${baskets.length?`<label>Saved delivery test basket<select name="basket">
 <option value="">Choose a basket</option>${baskets.map(b=>`<option value="${b.id}"${String(b.id)===review?.basket?' selected':''}>${h(b.name)}</option>`).join('')}
 </select></label><button formaction="${couponComparisonPath}#coupon-comparison">Compare saved and proposed settings</button>`:'<p>No test baskets saved yet.</p>'}
 <p><a href="${deliveryBasketsPath}">Manage saved delivery test baskets</a></p></fieldset></form>`:''}`;
}
