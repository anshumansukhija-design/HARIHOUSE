import {audit,fail,transaction} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';
import {cancellationSettingsPath,cancellationConditionsText,deadlineForCancellation} from './cancellation-conditions.mjs';

const maxRules=100;
export function migrateProductCancellation(db){
 db.exec(`
  CREATE TABLE IF NOT EXISTS product_cancellation_rules(
   id INTEGER PRIMARY KEY, version INTEGER NOT NULL, title TEXT NOT NULL,
   window_minutes INTEGER NOT NULL CHECK(window_minutes BETWEEN 0 AND 10080), notes TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS product_cancellation_versions(
   rule_id INTEGER NOT NULL REFERENCES product_cancellation_rules(id), revision INTEGER NOT NULL,
   title TEXT NOT NULL, window_minutes INTEGER NOT NULL CHECK(window_minutes BETWEEN 0 AND 10080), notes TEXT NOT NULL,
   PRIMARY KEY(rule_id,revision)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS sku_cancellation_rules(
   sku TEXT PRIMARY KEY REFERENCES products(id), draft_rule INTEGER REFERENCES product_cancellation_rules(id), published_rule INTEGER REFERENCES product_cancellation_rules(id)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS ordered_cancellation_rules(
   order_id TEXT NOT NULL, sku TEXT NOT NULL, rule_id INTEGER NOT NULL, revision INTEGER NOT NULL,
   PRIMARY KEY(order_id,sku),
   FOREIGN KEY(order_id,sku) REFERENCES order_items(order_id,product_id),
   FOREIGN KEY(rule_id,revision) REFERENCES product_cancellation_versions(rule_id,revision)
  ) STRICT;
 `);
}
const owner=user=>{if(user.role!=='owner')throw fail(403,'Only the owner can manage cancellation rules.');};
const version=(db,id)=>db.prepare('SELECT * FROM product_cancellation_versions WHERE rule_id=? ORDER BY revision DESC LIMIT 1').get(id);
const fields=['title','window_minutes','notes'];
const differs=(a,b)=>!b||fields.some(k=>a[k]!==b[k]);
const validId=value=>/^[1-9][0-9]{0,8}$/.test(value??'');
const idFor=(db,raw)=>{
 if(!validId(raw))throw fail(404,'Cancellation rule not found.');
 const row=db.prepare('SELECT * FROM product_cancellation_rules WHERE id=?').get(Number(raw));
 if(!row)throw fail(404,'Cancellation rule not found.');
 return row;
};
const readFields=form=>{
 const title=(form.get('title')??'').trim();
 const raw=form.get('window_minutes')??'';
 const notes=(form.get('notes')??'').replace(/\r\n?/g,'\n').trim();
 if(!title||title.length>80||/[\x00-\x1f\x7f]/.test(title))throw fail(422,'Enter a rule name up to 80 characters.');
 if(!/^[0-9]{1,5}$/.test(raw)||Number(raw)>10080)throw fail(422,'Enter a window from 0 to 10,080 minutes.');
 if(notes.length>1200||Buffer.byteLength(notes)>3600||/[\x00-\x08\x0b-\x1f\x7f]/.test(notes))
  throw fail(422,'Enter plain-text instructions up to 1,200 characters.');
 return [title,Number(raw),notes];
};
export function editCancellationRule(db,user,raw,action,form){
 owner(user);
 return transaction(db,()=>{
  if(action==='new'){
   if(db.prepare('SELECT count(*) n FROM product_cancellation_rules').get().n>=maxRules)throw fail(409,'Edit an existing rule; the demo limit is 100.');
   const result=db.prepare('INSERT INTO product_cancellation_rules(version,title,window_minutes,notes) VALUES(1,?,?,?)').run(...readFields(form));
   audit(db,user.name,'product-cancellation-rule-create',String(result.lastInsertRowid),1);
   return result.lastInsertRowid;
  }
  const draft=idFor(db,raw);
  if(form.get('version')!==String(draft.version))throw fail(409,'This draft changed. Reopen it before editing or publishing.');
  if(action==='save')db.prepare('UPDATE product_cancellation_rules SET title=?,window_minutes=?,notes=?,version=version+1 WHERE id=?').run(...readFields(form),draft.id);
  else if(action==='publish'){
   const published=version(db,draft.id);
   if(form.get('reviewed')!=='on'||!differs(draft,published))throw fail(422,'Review a changed draft before publishing.');
   db.prepare('INSERT INTO product_cancellation_versions VALUES(?,?,?,?,?)')
    .run(draft.id,(published?.revision??0)+1,draft.title,draft.window_minutes,draft.notes);
   db.prepare('UPDATE product_cancellation_rules SET version=version+1 WHERE id=?').run(draft.id);
  }else throw fail(404,'Action not found.');
  audit(db,user.name,'product-cancellation-rule-'+action,String(draft.id),draft.version+1);
  return draft.id;
 });
}
function editFields(rule={}){
 return `<label>Rule name<input name="title" required maxlength="80" value="${h(rule.title??'')}"></label>
 <label>Request window in minutes (0 means until packing starts)<input name="window_minutes" type="number" min="0" max="10080" required value="${rule.window_minutes??0}"></label>
 <label>Extra instructions (optional)<textarea name="notes" maxlength="1200" rows="4">${h(rule.notes??'')}</textarea></label>`;
}
export function cancellationRulePanel(db,user,raw=null){
 const path=cancellationSettingsPath+'/rules';
 owner(user);
 const csrf=`<input type="hidden" name="csrf" value="${h(user.csrf)}">`;
 if(raw===null){
  const rows=db.prepare('SELECT id,title FROM product_cancellation_rules ORDER BY title,id').all();
  return `<p><a href="${cancellationSettingsPath}">Store default cancellation conditions</a></p>
 <p>Create a rule once, then select it in a product’s draft. Publishing a rule revision applies it to future orders for products using that rule.</p>
 ${rows.length?`<ul>${rows.map(row=>`<li><a href="${path}/${row.id}">${h(row.title)}</a> · ${version(db,row.id)?'Published':'Draft only'}</li>`).join('')}</ul>`:'<p>No product rules yet.</p>'}
 <h2>New product rule</h2><form action="${path}/new" method="post">${csrf}${editFields()}<button>Create rule draft</button></form>`;
 }
 const draft=idFor(db,raw),published=version(db,draft.id);
 const hidden=csrf+`<input type="hidden" name="version" value="${draft.version}">`;
 return `<p><a href="${path}">All product rules</a></p><div class="cancellation-grid">
 <section><h2>Edit draft</h2><form action="${path}/${draft.id}/save" method="post">${hidden}${editFields(draft)}<button>Save rule draft</button></form>
 <h3>Saved draft preview</h3><p><strong>${h(draft.title)}</strong></p>${cancellationConditionsText(draft,true)}
 ${differs(draft,published)?`<form action="${path}/${draft.id}/publish" method="post">${hidden}
 <label class="policy-confirm"><input type="checkbox" name="reviewed" required> I reviewed this rule for future orders.</label><button>Publish product rule</button></form>`:''}
 </section><section><h2>Published rule</h2>${published?`<p><strong>${h(published.title)}</strong> · Version ${published.revision}</p>${cancellationConditionsText(published,true)}`:'<p>Not published. This rule cannot be assigned yet.</p>'}</section></div>`;
}
export function cancellationRuleSelector(db,sku){
 const selection=sku&&db.prepare('SELECT draft_rule,published_rule FROM sku_cancellation_rules WHERE sku=?').get(sku);
 const rows=db.prepare(`SELECT v.rule_id,v.title FROM product_cancellation_versions v WHERE v.revision=(
 SELECT MAX(revision) FROM product_cancellation_versions WHERE rule_id=v.rule_id) ORDER BY v.title,v.rule_id`).all();
 const publicName=selection?.published_rule?version(db,selection.published_rule)?.title:null;
 return `<label>Cancellation rule<select name="cancellation_rule"><option value="">Store default</option>
 ${rows.map(r=>`<option value="${r.rule_id}"${r.rule_id===selection?.draft_rule?' selected':''}>${h(r.title)}</option>`).join('')}</select></label>
 ${sku?`<p>Published rule: ${h(publicName??'Store default')}. Changes take effect when the listing is published.</p>`:''}`;
}
export function assignDraftCancellationRule(db,sku,value){
 if(value===null)return;
 let id=null;
 if(value!==''){
  if(!validId(value)||!version(db,Number(value)))throw fail(422,'Select a published cancellation rule.');
  id=Number(value);
 }
 db.prepare(`INSERT INTO sku_cancellation_rules(sku,draft_rule) VALUES(?,?)
  ON CONFLICT(sku) DO UPDATE SET draft_rule=excluded.draft_rule`).run(sku,id);
}
export function publishSkuCancellationRules(db,listing,active){
 db.prepare(`UPDATE sku_cancellation_rules SET published_rule=CASE WHEN ? THEN draft_rule END
  WHERE sku IN (SELECT id FROM products WHERE listing_id=?)`).run(active?1:0,listing);
}
export function skuCancellationRule(db,sku,preview=false){
 const field=preview?'draft_rule':'published_rule';
 const row=db.prepare('SELECT '+field+' AS rule FROM sku_cancellation_rules WHERE sku=?').get(sku);
 return row?.rule?version(db,row.rule):null;
}
export function captureOrderCancellationRules(db,id){
 db.prepare('INSERT INTO ordered_default_conditions SELECT ?,max(revision) FROM cancellation_condition_versions').run(id);
 db.prepare(`INSERT INTO ordered_cancellation_rules(order_id,sku,rule_id,revision)
  SELECT i.order_id,i.product_id,s.published_rule,(SELECT MAX(v.revision) FROM product_cancellation_versions v WHERE v.rule_id=s.published_rule)
  FROM order_items i JOIN sku_cancellation_rules s ON s.sku=i.product_id WHERE i.order_id=? AND s.published_rule IS NOT NULL`).run(id);
}
function orderCancellationLines(db,id){
 return db.prepare(`SELECT i.product_id AS sku,i.name,i.quantity,o.created_at,v.rule_id,v.title,v.revision,v.window_minutes,v.notes
  FROM order_items i JOIN orders o ON o.id=i.order_id
  LEFT JOIN ordered_cancellation_rules r ON r.order_id=i.order_id AND r.sku=i.product_id
  LEFT JOIN product_cancellation_versions v ON v.rule_id=r.rule_id AND v.revision=r.revision
  WHERE i.order_id=? AND NOT EXISTS(SELECT 1 FROM demo_item_requests a WHERE a.order_id=i.order_id AND a.sku=i.product_id AND a.status='approved' AND a.units=i.quantity) ORDER BY i.product_id`).all(id);
}
export function effectiveCancellationConditions(db,id,fallback){
 const lines=orderCancellationLines(db,id);
 const rules=lines.filter(line=>line.rule_id!==null);
 const hasDefault=!lines.length||lines.some(line=>line.rule_id===null);
 const windows=[...rules.map(r=>r.window_minutes),...(hasDefault&&fallback?[fallback.window_minutes]:[])].filter(Boolean);
 return {lines,rules,hasDefault,window_minutes:windows.length?Math.min(...windows):0};
}
const cutoffDate=new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'});
export function displayOrderCancellationRules(effective,fallback){
 const {lines,rules,hasDefault}=effective;
 const breakdown=lines.map(line=>{
  const policy=line.rule_id===null?fallback:line;
  const deadline=deadlineForCancellation(line,policy);
  const cutoff=deadline===null?'Before packing starts':cutoffDate.format(deadline)+' IST, or earlier if packing starts';
  return `<li><strong>${h(line.name)}</strong> · SKU ${h(line.sku)} · ${line.quantity} ordered<br>
  ${h(policy.title??'Store default')} (version ${policy.revision}) · ${h(cutoff)}</li>`;
 }).join('');
 return `<h4>Cancellation window by ordered item</h4><ul>${breakdown}</ul>
 <p>For whole-order cancellation the earliest item cutoff applies, and packing closes the request window.</p>
 ${hasDefault?'<p>For items using the store default, a whole-order request uses the version published when the request is submitted. An individual item request uses the version recorded at checkout.</p>':''}
 ${hasDefault&&fallback?`${rules.length?'<h4>Store default for other items</h4>':''}${cancellationConditionsText(fallback)}`:''}
 ${rules.map(r=>`<section><h4>${h(r.name)} · ${h(r.title)} (version ${r.revision})</h4>
 ${cancellationConditionsText(r,true)}</section>`).join('')}`;
}
