import {escapeHtml as h} from '../public/html.mjs';
import {fail,transaction} from './catalogue.mjs';
import {physicalStock,reservedUnits} from './reservations.mjs';

const lowThreshold=5;
const marker=row=>row?.checks?row.revision+':'+row.checks:String(row?.revision??0);
export function stockLabel(balance){
  if(balance==null)return 'Untracked';
  if(balance===0)return 'Zero recorded';
  return balance<=lowThreshold?'Low stock':'Above low-stock threshold';
}

export function recordMovement(db,user,sku,form){
  if(user.role!=='owner')throw fail(403,'Owner access required.');
  return transaction(db,()=>{
    if(!db.prepare('SELECT 1 FROM products WHERE id=?').get(sku))throw fail(404,'SKU not found.');
    const last=physicalStock(db,sku);
    const revision=last?.revision??0;
    if(marker(last)!==form.get('revision'))throw fail(409,'Stock has changed. Reopen inventory and check the current balance.');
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
    const reason=(form.get('reason')??'').trim();
    const batch=(form.get('batch')??'').trim();
    if(!reason||reason.length>240||/[\x00-\x1f]/.test(reason))throw fail(422,'Enter a reason of up to 240 characters.');
    if(batch&&(kind!=='receipt'||! /^[a-z0-9][a-z0-9 ._-]{0,63}$/i.test(batch)))throw fail(422,'Use a short batch reference on receipts only.');
    db.prepare('INSERT INTO stock_movements(sku,revision,kind,delta,balance,reason,actor,batch) VALUES(?,?,?,?,?,?,?,?)')
      .run(sku,revision+1,kind,delta,balance,reason,user.name,batch||null);
  });
}

export function inventoryOverview(db){
  const rows=db.prepare('SELECT id,name FROM products ORDER BY name,id').all()
    .map(p=>({...p,balance:physicalStock(db,p.id)?.balance}));
  return `<p>Low stock means 1–${lowThreshold} recorded units. Start tracking a SKU with an opening count.</p>
    <ul>${rows.map(r=>`<li><a href="/admin/inventory/${encodeURIComponent(r.id)}">${h(r.name)} (${h(r.id)})</a> · ${stockLabel(r.balance)}${r.balance==null?'':' · '+r.balance+' units'}</li>`).join('')}</ul>`;
}

export function stockDetail(db,user,sku){
  const product=db.prepare('SELECT name FROM products WHERE id=?').get(sku);
  if(!product)throw fail(404,'SKU not found.');
  const history=db.prepare('SELECT * FROM stock_movements WHERE sku=? ORDER BY revision DESC').all(sku);
  const last=physicalStock(db,sku);
  const holds=reservedUnits(db,sku,Date.now());
  const consumed=db.prepare('SELECT order_id,units,at FROM demo_stock_consumptions WHERE sku=? ORDER BY at DESC, order_id').all(sku);
  const actions=last?['receipt','adjustment']:['opening'];
  const labels={opening:'Opening count',receipt:'Receive units',adjustment:'Adjust balance'};
  const forms=actions.map(kind=>`<details><summary>${labels[kind]}</summary><form method="post">
    <input type="hidden" name="csrf" value="${h(user.csrf)}"><input type="hidden" name="revision" value="${marker(last)}">
    <input type="hidden" name="kind" value="${kind}">
    <label>${kind==='adjustment'?'Units to add (+) or remove (−)':'Units'}<input required type="number" step="1" ${kind==='opening'?'min="0"':kind==='receipt'?'min="1"':''} name="units"></label>
    <label>Reason<input required maxlength="240" name="reason"></label>
    ${kind==='receipt'?'<label>Batch reference (optional)<input maxlength="64" name="batch"></label>':''}
    <button>Record ${kind}</button></form></details>`).join('');
  return `<a href="/admin/inventory">All SKU balances</a><h2>${h(product.name)}</h2>
    <p>${stockLabel(last?.balance)}${last?' · '+last.balance+' units':''}</p>
    ${holds?'<p>'+holds+' units currently held for demo checkout.</p>':''}
    ${user.role==='owner'?forms:''}
    <h2>Stock ledger</h2>${history.length?`<ol>${history.map(m=>`<li><strong>#${m.revision} ${h(m.kind)}</strong> · ${m.delta>0?'+':''}${m.delta} → ${m.balance} units<br>${h(m.reason)} · ${h(m.actor)} · ${h(m.at)} UTC${m.batch?' · Batch '+h(m.batch):''}</li>`).join('')}</ol>`:'<p>No movements recorded.</p>'}
    <h2>Demo checkout consumption</h2>${consumed.length?'<ol>'+consumed.map(row=>'<li>'+row.units+' units · Demo order '+h(row.order_id)+' · '+h(row.at)+' UTC</li>').join('')+'</ol>':'<p>No consumption recorded.</p>'}`;
}
