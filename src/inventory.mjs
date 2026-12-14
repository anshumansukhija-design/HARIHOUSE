import {csvCell} from './csv.mjs';
import {escapeHtml as h} from '../public/html.mjs';
import {audit,fail,transaction} from './catalogue.mjs';
import {physicalStock,reservedUnits} from './reservations.mjs';

const defaultThreshold=5, exportLimit=5000;

export function migrateReorderLevels(db){
 db.exec(`CREATE TABLE IF NOT EXISTS sku_reorder_levels(
  sku TEXT PRIMARY KEY REFERENCES products(id),
  units INTEGER CHECK(units BETWEEN 0 AND 1000000000),
  revision INTEGER NOT NULL CHECK(revision>=1)
 ) STRICT`);
}

export function saveReorderLevel(db,user,sku,form){
 if(user.role!=='owner')throw fail(403,'Only the owner can change low-stock thresholds.');
 return transaction(db,()=>{
  if(!db.prepare('SELECT 1 FROM products WHERE id=?').get(sku))throw fail(404,'SKU not found.');
  const previous=db.prepare('SELECT units,revision FROM sku_reorder_levels WHERE sku=?').get(sku);
  const revision=previous?.revision??0;
  if(form.get('threshold_revision')!==String(revision))throw fail(409,'The low-stock threshold changed. Reopen this SKU before saving.');
  const raw=(form.get('threshold')??'').trim();
  if((raw&&!/^\d{1,10}$/.test(raw))||Number(raw)>1000000000)throw fail(422,'Use a whole number between 0 and 1,000,000,000 or leave the field blank.');
  const units=raw===''?null:Number(raw);
  const next=revision+1;
  db.prepare(`INSERT INTO sku_reorder_levels(sku,units,revision) VALUES(?,?,?)
    ON CONFLICT(sku) DO UPDATE SET units=excluded.units,revision=excluded.revision`).run(sku,units,next);
  audit(db,user.name,'inventory-threshold',sku,next,sku);
 });
}
export const stockMarker=row=>row?.checks?row.revision+':'+row.checks:String(row?.revision??0);
export function stockLabel(balance,threshold=defaultThreshold){
  if(balance==null)return 'Untracked';
  if(balance===0)return 'Zero recorded';
  return balance<=threshold?'Low stock':'Above low-stock threshold';
}

export function recordMovement(db,user,sku,form){
  if(user.role!=='owner')throw fail(403,'Owner access required.');
  return transaction(db,()=>writeMovement(db,user,sku,form));
}

export function movementDetails(form,kind){
    const reason=(form.get('reason')??'').trim();
    const batch=(form.get('batch')??'').trim();
    if(!reason||reason.length>240||/[\x00-\x1f]/.test(reason))throw fail(422,'Enter a reason of up to 240 characters.');
    if(batch&&(kind!=='receipt'||! /^[a-z0-9][a-z0-9 ._-]{0,63}$/i.test(batch)))throw fail(422,'Use a short batch reference on receipts only.');
    return {reason,batch};
}

function writeMovement(db,user,sku,form){
    if(!db.prepare('SELECT 1 FROM products WHERE id=?').get(sku))throw fail(404,'SKU not found.');
    const last=physicalStock(db,sku);
    const revision=last?.revision??0;
    if(stockMarker(last)!==form.get('revision'))throw fail(409,'Stock has changed. Reopen inventory and check the current balance.');
    const kind=form.get('kind');
    if(last?!['receipt','adjustment'].includes(kind):kind!=='opening')throw fail(422,'Record an opening count before receipts or adjustments.');
    const raw=form.get('units')??'';
    const delta=Number(raw);
    if(!/^-?\d{1,10}$/.test(raw)||Math.abs(delta)>1000000000||
        (kind==='opening'&&delta<0)||(kind==='receipt'&&delta<=0)||(kind==='adjustment'&&delta===0))
      throw fail(422,'Check the whole-unit movement quantity.');
    const balance=(last?.balance??0)+delta;
    if(balance<0||balance>1000000000)throw fail(422,'Movement would put the balance outside the supported range.');
    if(balance<reservedUnits(db,sku,Date.now()))throw fail(409,'Active demo holds need those units. Release or wait for the holds to expire.');
    const {reason,batch}=movementDetails(form,kind);
    db.prepare('INSERT INTO stock_movements(sku,revision,kind,delta,balance,reason,actor,batch) VALUES(?,?,?,?,?,?,?,?)')
      .run(sku,revision+1,kind,delta,balance,reason,user.name,batch||null);
}

export function recordStockBatch(db,user,rows,details,validate){
  if(user.role!=='owner')throw fail(403,'Owner access required.');
  return transaction(db,()=>{
    validate();
    for(const {sku,quantity,marker} of rows)
      writeMovement(db,user,sku,new URLSearchParams({...details,revision:marker??'0',units:quantity}));
  });
}

function inventoryFilters(req){
  const f=new URL(req?.url??'/admin/inventory','http://localhost').searchParams;
  const view=f.get('view')??'all',q=(f.get('q')??'').trim();
  if(!['all','restock','opening'].includes(view))throw fail(422,'Choose All balances, Needs restock, or Needs opening count.');
  if(q.length>100||/[\x00-\x1f\x7f]/.test(q))throw fail(422,'Enter a name or SKU up to 100 characters.');
  return {view,q};
}

const inventoryBalances=`SELECT p.id,coalesce(v.name,p.name) AS name,
    m.balance-(SELECT coalesce(sum(c.units),0) FROM demo_stock_consumptions c WHERE c.sku=m.sku AND c.stock_revision=m.revision) AS balance,
    coalesce(r.units,?) AS threshold, v.id IS NOT NULL AS published
    FROM products p LEFT JOIN stock_movements m ON m.sku=p.id AND m.revision=(
      SELECT max(latest.revision) FROM stock_movements latest WHERE latest.sku=p.id
    ) LEFT JOIN sku_reorder_levels r ON r.sku=p.id LEFT JOIN public_variants v ON v.id=p.id`;
export function publishedStockCounts(db){
  return db.prepare(`SELECT count(*)-count(balance) AS missing, count(balance) AS tracked,
    count(*) FILTER (WHERE balance=0) AS zero FROM (${inventoryBalances}) WHERE published=1`).get(defaultThreshold);
}

function inventoryRows(db,q){
  const rows=db.prepare(`${inventoryBalances}
    ORDER BY name,p.id`).all(defaultThreshold);
  const term=q.toLowerCase();
  const matches=term?rows.filter(r=>r.name.toLowerCase().includes(term)||r.id.toLowerCase().includes(term)):rows;
  const needsRestock=matches.filter(r=>r.published&&r.balance!==null&&r.balance<=r.threshold)
    .sort((a,b)=>a.balance-b.balance);
  return {matches,needsRestock};
}

export function inventoryOverview(db,req,user){
  const {view,q}=inventoryFilters(req);
  const {matches,needsRestock}=inventoryRows(db,q);
  const needsOpening=matches.filter(r=>r.published&&r.balance===null);
  const matching=view==='restock'?needsRestock:view==='opening'?needsOpening:matches;
  const link=view=>'/admin/inventory?'+new URLSearchParams({view,...(q?{q}:{})});
  const download='/admin/inventory/restock.csv'+(q?'?'+new URLSearchParams({q}):'');
  return `<p>Default low-stock threshold: ${defaultThreshold} units. Start tracking a SKU with an opening count.</p>
    <nav aria-label="Inventory views"><a href="${h(link('all'))}" ${view==='all'?'aria-current="page"':''}>All balances</a> ·
    <a href="${h(link('restock'))}" ${view==='restock'?'aria-current="page"':''}>Needs restock (${needsRestock.length})</a> ·
    <a href="${h(link('opening'))}" ${view==='opening'?'aria-current="page"':''}>Needs opening count (${needsOpening.length})</a></nav>
    <form method="get" action="/admin/inventory">
    <input type="hidden" name="view" value="${view}">
    <label>Search by name or SKU<input type="search" name="q" value="${h(q)}" maxlength="100"></label>
    <button>Search inventory</button>${q?`<a href="/admin/inventory?view=${view}">Clear search</a>`:''}</form>
    ${view==='restock'?'<p>Published variants at or below their threshold. Uses recorded on-hand stock after demo orders, excluding temporary cart holds.</p>':''}
    ${view==='opening'?'<p>Published variants without a recorded count. A recorded zero is tracked and does not appear here. Open a SKU to review its stock; only the owner can record a count.</p>':''}
    ${user?.role==='owner'?'<p><a href="/admin/inventory/batch/receipt">Receive a batch of stock</a> · <a href="/admin/inventory/batch/count">Review counted stock</a> · <a href="/admin/inventory/receipts/history">Incoming stock receipt history</a></p>':''}
    ${view==='opening'&&user?.role==='owner'&&needsOpening.length?'<p><a href="/admin/inventory/batch/opening">Enter a batch of opening counts</a> · <a href="/admin/inventory/batch/opening/csv">Upload opening stock CSV</a></p>':''}
    ${view==='restock'&&user?.role==='owner'&&matching.length?matching.length>exportLimit?
      '<p>Narrow your search to download up to 5,000 rows.</p>':`<p><a href="${h(download)}">Download restock CSV</a></p>`:''}
    ${matching.length?`<ul>${matching.map(r=>`<li><a href="/admin/inventory/${encodeURIComponent(r.id)}">${h(r.name)} (${h(r.id)})</a>
     · ${stockLabel(r.balance,r.threshold)}${r.balance==null?'':' · '+r.balance+' units'} · Threshold ${r.threshold}${r.published?'':' · Not published'}</li>`).join('')}</ul>`:
     view==='opening'&&!q?'<p>All published variants have a recorded count, or there are no published variants.</p>':
     '<p>No SKUs match this view.</p>'}`;
}

export function restockDownload(db,req,user,now){
  if(user.role!=='owner')throw fail(403,'Only the owner can download the restock list.');
  const {q}=inventoryFilters(req);
  const {needsRestock}=inventoryRows(db,q);
  if(needsRestock.length>exportLimit)throw fail(422,'Narrow your search to download up to 5,000 rows.');
  const header='SKU,Product,Recorded on-hand units,Low-stock threshold';
  const lines=needsRestock.map(r=>[csvCell(r.id),csvCell(r.name),r.balance,r.threshold].join(','));
  return {filename:'hari-house-demo-restock-'+new Date(now).toISOString().slice(0,10)+'.csv',csv:[header,...lines,''].join('\r\n')};
}

export function stockDetail(db,user,sku){
  const product=db.prepare('SELECT name FROM products WHERE id=?').get(sku);
  if(!product)throw fail(404,'SKU not found.');
  const thresholdRow=db.prepare('SELECT units,revision FROM sku_reorder_levels WHERE sku=?').get(sku);
  const threshold=thresholdRow?.units??defaultThreshold;
  const history=db.prepare('SELECT * FROM stock_movements WHERE sku=? ORDER BY revision DESC').all(sku);
  const last=physicalStock(db,sku);
  const holds=reservedUnits(db,sku,Date.now());
  const consumed=db.prepare('SELECT order_id,units,at FROM demo_stock_consumptions WHERE sku=? ORDER BY at DESC, order_id').all(sku);
  const actions=last?['receipt','adjustment']:['opening'];
  const labels={opening:'Opening count',receipt:'Receive units',adjustment:'Adjust balance'};
  const forms=actions.map(kind=>`<details><summary>${labels[kind]}</summary><form method="post">
    <input type="hidden" name="csrf" value="${h(user.csrf)}"><input type="hidden" name="revision" value="${stockMarker(last)}">
    <input type="hidden" name="kind" value="${kind}">
    <label>${kind==='adjustment'?'Units to add (+) or remove (−)':'Units'}<input required type="number" step="1" ${kind==='opening'?'min="0"':kind==='receipt'?'min="1"':''} name="units"></label>
    <label>Reason<input required maxlength="240" name="reason"></label>
    ${kind==='receipt'?'<label>Batch reference (optional)<input maxlength="64" name="batch"></label>':''}
    <button>Record ${kind}</button></form></details>`).join('');
  return `<a href="/admin/inventory">All SKU balances</a><h2>${h(product.name)}</h2>
    <p>${stockLabel(last?.balance,threshold)}${last?' · '+last.balance+' units':''}</p>
    ${holds?'<p>'+holds+' units currently held for demo checkout.</p>':''}
    <p>Low-stock threshold: ${threshold} units (${thresholdRow?.units==null?'default':'custom'}).</p>
    ${user.role==='owner'?`<details><summary>Set low-stock threshold</summary><form method="post" action="/admin/inventory/${h(sku)}/threshold">
      <input type="hidden" name="csrf" value="${h(user.csrf)}">
      <input type="hidden" name="threshold_revision" value="${thresholdRow?.revision??0}">
      <label>Low-stock threshold (units)<input type="number" min="0" max="1000000000" step="1" name="threshold" value="${thresholdRow?.units??''}"></label>
      <p>Leave blank to use the default. Set 0 to show this SKU only when there is no stock.</p>
      <button>Save threshold</button></form></details>`+forms:''}
    <h2>Stock ledger</h2>${history.length?`<ol>${history.map(m=>`<li><strong>#${m.revision} ${h(m.kind)}</strong> · ${m.delta>0?'+':''}${m.delta} → ${m.balance} units<br>${h(m.reason)} · ${h(m.actor)} · ${h(m.at)} UTC${m.batch?' · Batch '+h(m.batch):''}</li>`).join('')}</ol>`:'<p>No movements recorded.</p>'}
    <h2>Demo checkout consumption</h2>${consumed.length?'<ol>'+consumed.map(row=>'<li>'+row.units+' units · Demo order '+h(row.order_id)+' · '+h(row.at)+' UTC</li>').join('')+'</ol>':'<p>No consumption recorded.</p>'}`;
}
