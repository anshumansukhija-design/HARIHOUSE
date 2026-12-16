import {makeReview,readReview} from './stock-review.mjs';
import {audit,digest,fail,publishedDeliveryVariantFromSql,publishedParcelWeightSql,shippingClasses,transaction} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';

const sampleRule={prefix:'000000',label:'Illustrative local area',feeMinor:4900,classes:['standard','fragile'],maxG:null};
const scope=/^0[0-9]{1,5}$/;
const syntheticPin=/^0[0-9]{5}$/;

export function migrateDelivery(db){
  db.exec(`
    CREATE TABLE IF NOT EXISTS delivery_rules (
      id INTEGER PRIMARY KEY CHECK(id=1),
      version INTEGER NOT NULL,
      published_version INTEGER NOT NULL,
      draft TEXT NOT NULL,
      published TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS demo_hold_delivery (
      request_key TEXT PRIMARY KEY REFERENCES demo_holds(request_key),
      quote_json TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS demo_order_delivery (
      order_id TEXT PRIMARY KEY REFERENCES orders(id),
      shipping_minor INTEGER NOT NULL CHECK(shipping_minor>=0),
      rules_version INTEGER NOT NULL,
      synthetic_pin TEXT NOT NULL
    ) STRICT;
  `);
  db.prepare('INSERT OR IGNORE INTO delivery_rules VALUES(1,1,1,?,?)')
    .run(JSON.stringify([sampleRule]),JSON.stringify([sampleRule]));
  db.exec(`CREATE TABLE IF NOT EXISTS delivery_test_baskets (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    pin TEXT NOT NULL CHECK(pin GLOB '0[0-9][0-9][0-9][0-9][0-9]'),
    items TEXT NOT NULL CHECK(json_valid(items))
  ) STRICT;`);
  db.exec(`CREATE TABLE IF NOT EXISTS delivery_basket_expectations (
    basket_id INTEGER PRIMARY KEY REFERENCES delivery_test_baskets(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL CHECK(revision>0),
    eligible INTEGER CHECK(eligible IN (0,1)),
    fee_minor INTEGER CHECK(fee_minor BETWEEN 0 AND 1000000),
    CHECK((eligible IS NULL)=(fee_minor IS NULL))
  ) STRICT;`);
  db.exec(`CREATE TABLE IF NOT EXISTS delivery_rule_history (
    revision INTEGER PRIMARY KEY, rules TEXT NOT NULL, baseline INTEGER NOT NULL CHECK(baseline IN (0,1))
  ) STRICT;
  INSERT INTO delivery_rule_history(revision,rules,baseline)
    SELECT published_version,published,1 FROM delivery_rules WHERE id=1 AND NOT EXISTS(SELECT 1 FROM delivery_rule_history);`);

}

export function deliveryState(db){
  const row=db.prepare('SELECT version,published_version,draft,published FROM delivery_rules WHERE id=1').get();
  return {version:row.version,publishedVersion:row.published_version,draft:JSON.parse(row.draft),published:JSON.parse(row.published)};
}

function editedRules(s,form,action){
  const prefix=form.get('prefix')??'';
  if(!scope.test(prefix))throw fail(422,'Use a two- to six-digit synthetic prefix beginning with 0.');
  const previous=s.draft.some(r=>r.prefix===prefix);
  if(action==='delivery-delete'&&!previous)throw fail(404,'Draft delivery rule not found.');
  const next=s.draft.filter(r=>r.prefix!==prefix);
  if(action==='delivery-save'){
    const label=(form.get('label')??'').trim();
    const rawFee=form.get('fee')??'';
    const rawMax=form.get('max')??'';
    const rawClasses=form.getAll('class');
    if(!label||label.length>60||/[\x00-\x1f]/.test(label)||!/^\d{1,7}$/.test(rawFee)||Number(rawFee)>1000000||
      (rawMax!==''&&(!/^\d{1,7}$/.test(rawMax)||Number(rawMax)<1||Number(rawMax)>1000000))||
      rawClasses.length!==new Set(rawClasses).size||rawClasses.some(c=>!shippingClasses.includes(c)))
      throw fail(422,'Check the rule name, fee in paise, weight limit and allowed classes.');
    next.push({prefix,label,feeMinor:Number(rawFee),classes:shippingClasses.filter(c=>rawClasses.includes(c)),maxG:rawMax===''?null:Number(rawMax)});
  }
  if(next.length>100)throw fail(422,'Use no more than 100 synthetic PIN rules.');
  next.sort((a,b)=>a.prefix.localeCompare(b.prefix));
  return next;
}

export function updateDelivery(db,user,form,action,now){
  if(user.role!=='owner')throw fail(403,'Only the owner can edit or publish delivery rules.');
  return transaction(db,()=>{
    const s=deliveryState(db);
    if(form.get('version')!==String(s.version))throw fail(409,'Delivery rules changed. Reopen Demo delivery rules and review the current draft.');
    const version=s.version+1;
    if(action==='delivery-publish'){
      let reviewed;
      try{reviewed=readReview(user,'delivery-publication',form.get('review'),now);}
      catch(error){if(error.status!==409)throw error;throw fail(409,'Open Demo delivery rules and review the changes again.');}
      if(reviewed.version!==s.version||form.get('confirm')!=='on')throw fail(409,'Review the current delivery changes and confirm publication.');
      if(JSON.stringify(s.draft)===JSON.stringify(s.published))throw fail(422,'No pending changes to publish.');
      const checks=publicationBasketChecks(db,s);
      if(reviewed.basketStamp!==checks.stamp)
       throw fail(409,'Saved delivery checks changed since review. Reopen Review changes before publishing.');
      if(checks.failed.length&&form.get('acknowledge_mismatches')!=='on')
       throw fail(409,'Review the mismatched delivery tests and explicitly confirm before publishing.');
      if(checks.failed.length)audit(db,user.name,'delivery-expectations-acknowledged','demo-delivery',version);
      db.prepare('INSERT INTO delivery_rule_history(revision,rules,baseline) SELECT ?,draft,0 FROM delivery_rules WHERE id=1').run(version);
      db.prepare('UPDATE delivery_rules SET version=?,published_version=?,published=draft WHERE id=1').run(version,version);
    }else{
      const next=editedRules(s,form,action);
      db.prepare('UPDATE delivery_rules SET version=?,draft=? WHERE id=1').run(version,JSON.stringify(next));
    }
    audit(db,user.name,action,'demo-delivery',version);
  });
}

export function deliveryLines(db,items){
  const get=db.prepare(`SELECT v.id,v.name,v.price_minor,
    CASE WHEN l.published_version IS NULL THEN p.shipping ELSE pv.shipping END AS shipping,
    ${publishedParcelWeightSql} AS parcel_g
    ${publishedDeliveryVariantFromSql} WHERE v.id=?`);
  return items.map(i=>{
    const r=get.get(i.id);
    return {id:i.id,quantity:i.quantity,name:r?.name??i.id,unitMinor:r?.price_minor??null,shipping:r?.shipping??null,weightG:r?.parcel_g??null};
  });
}

export function quoteDelivery(db,pin,lines,{draft=false}={}){
  const st=deliveryState(db);
  const rules=draft?st.draft:st.published;
  return evaluateDelivery(pin,lines,rules,draft?'draft':'published',draft?st.version:st.publishedVersion);
}

function evaluateDelivery(pin,lines,rules,mode,rulesVersion,showMatch=mode!=='published'){
  if(typeof pin!=='string'||!syntheticPin.test(pin))throw fail(422,'Enter a six-digit test PIN beginning with 0, such as 000000. Do not enter your real PIN.');
  const rule=rules.filter(r=>pin.startsWith(r.prefix)).sort((a,b)=>b.prefix.length-a.prefix.length)[0];
  let grams=0;
  let subtotalMinor=0;
  const results=lines.map(l=>{
    let reason=null;
    if(l.unitMinor===null)reason='This SKU is not publicly available.';
    else if(!rule)reason='No synthetic delivery rule matches this PIN.';
    else if(!l.shipping)reason='Published shipping details need review.';
    else if(!rule.classes.includes(l.shipping))reason='This shipping class is not offered at the test PIN.';
    else if(rule.maxG!==null&&l.weightG===null)reason='Parcel weight is required for this route.';
    else if(rule.maxG!==null&&grams+l.weightG*l.quantity>rule.maxG)reason='This would exceed the basket parcel-weight limit.';
    if(!reason){
      subtotalMinor+=l.unitMinor*l.quantity;
      grams+=(l.weightG??0)*l.quantity;
    }
    return {id:l.id,name:l.name,quantity:l.quantity,eligible:!reason,reason};
  });
  const shippingMinor=results.some(l=>l.eligible)?rule.feeMinor:0;
  return {demo:true,pin,mode,rulesVersion,
    ...(showMatch?{matchedPrefix:rule?.prefix??null,matchedLabel:rule?.label??null}:{}),
    lines:results,allEligible:results.every(l=>l.eligible),subtotalMinor,shippingMinor,totalMinor:subtotalMinor+shippingMinor};
}

const hidden=(name,v)=>`<input type="hidden" name="${name}" value="${h(v)}">`;
const rupee=n=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(n/100);
export function quoteSummary(q,title=q.mode==='draft'?'Draft test result':'Published demo quote'){
 return `<section aria-live="polite"><h2>${h(title)}</h2>
  <p><strong>${q.allEligible?'Deliverable in demo':'Basket unavailable for demo delivery'}</strong></p>
  <p>${q.matchedPrefix?'Matched '+h(q.matchedPrefix)+' · '+h(q.matchedLabel):q.matchedPrefix===null?'No matching prefix for '+h(q.pin):'Test PIN '+h(q.pin)}</p>
  <ul>${q.lines.map(l=>`<li><strong>${h(l.name)}</strong> × ${l.quantity}: ${h(l.reason??'Eligible')}</li>`).join('')}</ul>
  <p>Eligible subtotal ${rupee(q.subtotalMinor)} · ${q.allEligible?'Demo delivery fee':'Fee for eligible lines only'} ${rupee(q.shippingMinor)} · Estimated total ${rupee(q.totalMinor)}</p>
  ${q.allEligible?'':'<p>Restricted lines remain in the basket until the shopper chooses what to remove.</p>'}</section>`;
}
function ruleForm(r,fields,extra='',lockPrefix=Boolean(r.prefix)){
 return `<form method="post" action="${extra?'/admin/delivery-compare':'/admin/delivery-save'}">${fields}
 <label>Synthetic PIN or prefix<input name="prefix" inputmode="numeric" required minlength="2" maxlength="6" pattern="0[0-9]{1,5}" value="${h(r.prefix)}" ${lockPrefix?'readonly':''}></label>
 <label>Rule label<input name="label" required maxlength="60" value="${h(r.label)}"></label>
 <label>Flat fee (paise)<input name="fee" type="number" required min="0" max="1000000" value="${h(r.feeMinor)}"></label>
 <label>Maximum basket parcel grams (optional)<input name="max" type="number" min="1" max="1000000" value="${h(r.maxG??'')}"></label>
 <fieldset><legend>Allowed shipping classes</legend>${shippingClasses.map(c=>`<label><input type="checkbox" name="class" value="${c}" ${r.classes.includes(c)?'checked':''}> ${c}</label>`).join('')}</fieldset>
 ${extra}<button formaction="/admin/delivery-save">Save draft rule</button>
 ${!extra?'<button formaction="/admin/delivery-preview-setup">Preview rule with a basket</button>':''}</form>`;
}

export function deliveryPanel(db,user,result,basketForm=new URLSearchParams()){
 const s=deliveryState(db), owner=user.role==='owner';
 const fields=hidden('csrf',user.csrf)+hidden('version',s.version);
 const form=r=>ruleForm(r,fields);
 return `<p>Synthetic delivery only. Never enter a real postal PIN. More specific prefixes take priority.</p>
 <p>Working version ${s.version} · Published version ${s.publishedVersion}</p>
 <details><summary>View published rules</summary>
 <ul>${s.published.map(r=>`<li>${h(r.prefix)} · ${h(r.label)} · ${rupee(r.feeMinor)} · Classes: ${h(r.classes.join(', ')||'None')} · Weight limit: ${r.maxG===null?'none':r.maxG+' g'}</li>`).join('')||'<li>No published rules</li>'}</ul></details>
 ${result?quoteSummary(result):''}
 <h2>Draft rules</h2>${s.draft.length?s.draft.map(r=>`<details><summary>${h(r.prefix)} · ${h(r.label)} · ${rupee(r.feeMinor)}</summary>
 ${owner?form(r)+`<form method="post" action="/admin/delivery-delete">${fields}${hidden('prefix',r.prefix)}<button>Remove from draft</button></form>`:`<p>Classes: ${h(r.classes.join(', ')||'None')}. Weight maximum: ${r.maxG??'Not set'}</p>`}</details>`).join(''):'<p>No draft rules. Publishing an empty list disables demo delivery.</p>'}
 ${owner?`<details><summary>Add rule</summary>${form({prefix:'',label:'',feeMinor:0,classes:[],maxG:null})}</details>
 <p><a href="/admin/delivery-review">Review changes</a> · <a href="/admin/delivery-history">Published rule history</a> · <a href="${deliveryBasketsPath}">Saved test baskets</a></p>`:''}
 <h2 id="draft-basket">Try a draft quote</h2><form method="post" action="/admin/delivery-test">${fields}
 <label>Test PIN<input name="pin" required inputmode="numeric" pattern="0[0-9]{5}" maxlength="6" value="${h(basketForm.get('pin')??'000000')}"></label>
 ${basketPicker(db,basketForm,'/admin/delivery-search#draft-basket')}
 <button>Test draft quote</button></form>`;
}

export function deliveryPreview(db,user,form,compare){
 if(user.role!=='owner')throw fail(403,'Only the owner can preview a proposed rule.');
 const s=deliveryState(db);
 if(form.get('version')!==String(s.version))throw fail(409,'Delivery rules changed. Reopen the editor before previewing.');
 const rules=editedRules(s,form,'delivery-save');
 const proposed=rules.find(r=>r.prefix===form.get('prefix'));
 const pin=form.get('pin')??'';
 let comparison='';
 if(compare){
  const lines=deliveryLines(db,testBasket(form));
  comparison=quoteSummary(evaluateDelivery(pin,lines,s.published,'published',s.publishedVersion),'Current published quote')+
   quoteSummary(evaluateDelivery(pin,lines,rules,'proposed',s.version),'Proposed draft quote');
 }
 const basket=`<fieldset><legend>Compare a synthetic basket</legend>
 <label>Test PIN<input name="pin" inputmode="numeric" maxlength="6" pattern="0[0-9]{5}" value="${h(pin)}"></label>
 ${basketPicker(db,form,'/admin/delivery-preview-setup')}
 </fieldset><button formaction="/admin/delivery-compare">Compare quotes</button>`;
 return `<p><a href="/admin/delivery">Back to demo delivery rules</a></p>
 <p>Compare published rules with the working draft including your edit. Enter a six-digit synthetic PIN starting with 0 and quantities for up to 12 SKUs. Saving and publishing are separate actions.</p>`+
 comparison+ruleForm(proposed,hidden('csrf',user.csrf)+hidden('version',s.version),basket,s.draft.some(r=>r.prefix===proposed.prefix));
}

export function basketPicker(db,form,action){
 const term=(form.get('search')??'').trim();
 if(term.length>100||/[\x00-\x1f\x7f]/.test(term))throw fail(422,'Search with up to 100 characters.');
 const selected=testBasket(form,true);
 const names=db.prepare('SELECT name FROM public_variants WHERE id=?');
 const chosen=new Set(selected.map(p=>p.id));
 const limit=20;
 const matches=db.prepare(`SELECT id,name FROM public_variants WHERE instr(id,lower(?))>0 OR instr(lower(name),lower(?))>0
  ORDER BY (id=lower(?)) DESC,name,id LIMIT ?`).all(term,term,term,limit+1+selected.length)
  .filter(p=>!chosen.has(p.id));
 const quantity=(id,name,n)=>`<label>${h(name)} · ${h(id)}<input type="number" name="q-${h(id)}" min="0" max="99" value="${n}"></label>`;
 return `<fieldset><legend>Selected SKUs (${selected.length} of 12)</legend>
 ${selected.length?selected.map(p=>quantity(p.id,names.get(p.id)?.name??'Unavailable SKU',p.quantity)).join(''):'<p>No items selected.</p>'}</fieldset>
 <label>Search by SKU or product name<input type="search" name="search" maxlength="100" value="${h(term)}"></label>
 <button formaction="${action}" formnovalidate>Search published SKUs</button>
 <fieldset><legend>Matching SKUs</legend>${matches.slice(0,limit).map(p=>quantity(p.id,p.name,0)).join('')}
 ${matches.length>limit?'<p>Showing 20 matches. Narrow the search or enter an exact SKU.</p>':''}
 ${matches.length?'':'<p>No additional matches. Clear or change the search and search again.</p>'}</fieldset>`;
}

export function testBasket(form,allowEmpty=false){
 const items=[],seen=new Set();
 for(const [key,value] of form){
  if(!key.startsWith('q-'))continue;
  const id=key.slice(2);
  if(seen.has(id)||!/^[a-z][a-z0-9-]{0,39}$/.test(id)||!/^([0-9]{1,2})?$/.test(value))
   throw fail(422,'Enter each SKU once with a whole quantity from 0 to 99.');
  seen.add(id);
  if(Number(value)>0)items.push({id,quantity:Number(value)});
 }
 if((!allowEmpty&&!items.length)||items.length>12)throw fail(422,'Choose up to 12 different SKUs and quantities from 1 to 99.');
 return items.sort((a,b)=>a.id.localeCompare(b.id));
}

export const deliveryBasketsPath='/admin/delivery-baskets';
const maxSavedBaskets=100,maxComparedBaskets=15;
function basketOwner(user){
 if(user.role!=='owner')throw fail(403,'Only the owner can manage saved delivery test baskets.');
}
function testBasketId(raw){
 if(!/^[1-9][0-9]{0,15}$/.test(raw??'')||!Number.isSafeInteger(Number(raw)))throw fail(422,'Choose a saved test basket.');
 return Number(raw);
}
export function saveDeliveryTestBasket(db,user,form){
 basketOwner(user);
 const name=(form.get('basket_name')??'').trim(),pin=form.get('pin')??'';
 if(!name||name.length>80||/[\x00-\x1f\x7f]/.test(name))throw fail(422,'Give the synthetic basket a name of up to 80 characters.');
 if(!syntheticPin.test(pin))throw fail(422,'Enter a six-digit test PIN beginning with 0. Do not enter your real PIN.');
 const items=testBasket(form);
 return transaction(db,()=>{
  if(deliveryLines(db,items).some(v=>v.unitMinor===null))throw fail(409,'Remove unavailable SKUs before saving this basket.');
  if(db.prepare('SELECT 1 FROM delivery_test_baskets WHERE name=?').get(name))throw fail(409,'That test basket name is already in use. Choose a different name.');
  if(db.prepare('SELECT count(*) AS total FROM delivery_test_baskets').get().total>=maxSavedBaskets)
   throw fail(409,'Remove an unused test basket before saving another.');
  const {lastInsertRowid:id}=db.prepare('INSERT INTO delivery_test_baskets(name,pin,items) VALUES(?,?,?)').run(name,pin,JSON.stringify(items));
  audit(db,user.name,'delivery-test-basket-save',String(id),0);
  return id;
 });
}
export function deleteDeliveryTestBasket(db,user,form){
 basketOwner(user);
 if(form.get('confirm')!=='on')throw fail(422,'Confirm removal of this test basket.');
 const id=testBasketId(form.get('basket'));
 transaction(db,()=>{
  if(!db.prepare('DELETE FROM delivery_test_baskets WHERE id=?').run(id).changes)throw fail(404,'This saved test basket no longer exists.');
  audit(db,user.name,'delivery-test-basket-remove',String(id),0);
 });
}
const basketOverviewSql=`SELECT b.id,b.name,b.pin,b.items,coalesce(e.revision,0) AS expectation_version,
 e.eligible AS expected_eligible,e.fee_minor AS expected_fee
 FROM delivery_test_baskets b LEFT JOIN delivery_basket_expectations e ON e.basket_id=b.id`;
const eligibleLabel=eligible=>eligible?'All items deliverable':'At least one item unavailable';
export function saveDeliveryBasketExpectation(db,user,form){
 basketOwner(user);
 const id=testBasketId(form.get('basket')),revision=form.get('expectation_version')??'';
 if(!/^(0|[1-9][0-9]{0,14})$/.test(revision))throw fail(422,'Reopen the saved test basket.');
 const action=form.get('action');
 let eligible=null,fee=null;
 if(action==='save'){
  const raw=form.get('expected_eligible');
  const amount=/^([0-9]{1,5})(?:\.([0-9]{1,2}))?$/.exec((form.get('expected_fee')??'').trim());
  if(!['yes','no'].includes(raw)||!amount)throw fail(422,'Choose the expected eligibility and enter a delivery fee in rupees, such as 49.50.');
  eligible=raw==='yes'?1:0;
  fee=Number(amount[1])*100+Number((amount[2]??'').padEnd(2,'0'));
  if(fee>1000000)throw fail(422,'Enter an expected delivery fee from ₹0 to ₹10,000.');
 }else if(action!=='clear')throw fail(422,'Choose Save or Clear expectation.');
 transaction(db,()=>{
  const row=db.prepare(basketOverviewSql+' WHERE b.id=?').get(id);
  if(!row)throw fail(404,'This saved test basket no longer exists.');
  if(row.expectation_version!==Number(revision))throw fail(409,'The expectation changed. Reopen saved baskets before editing it.');
  db.prepare(`INSERT INTO delivery_basket_expectations(basket_id,revision,eligible,fee_minor) VALUES(?,?,?,?)
   ON CONFLICT(basket_id) DO UPDATE SET revision=excluded.revision,eligible=excluded.eligible,fee_minor=excluded.fee_minor`)
   .run(id,row.expectation_version+1,eligible,fee);
  audit(db,user.name,'delivery-test-expectation-'+action,String(id),row.expectation_version+1);
 });
}
function publicationBasketChecks(db,state){
 const rows=db.prepare(basketOverviewSql+' WHERE e.eligible IS NOT NULL ORDER BY b.id').all();
 const assessed=rows.map(row=>{
  const lines=deliveryLines(db,JSON.parse(row.items));
  const quote=evaluateDelivery(row.pin,lines,state.draft,'draft',state.version);
  return {row,quote,expected:checkBasketExpectation(row,quote)};
 });
 const stamp=digest(JSON.stringify(assessed.map(({row,quote})=>[
  row.id,row.expectation_version,quote.allEligible,quote.shippingMinor,quote.lines.map(({id,eligible,reason})=>[id,eligible,reason])
 ])));
 return {stamp,checked:assessed.length,failed:assessed.filter(r=>r.expected.mismatch)};
}
function publicationBasketSummary({checked,failed}){
 const status=!checked?'No saved test baskets have an expected result yet.':
  failed.length?`${failed.length} of ${checked} saved expectations do not match this draft.`:
  `All ${checked} saved expectations match this draft.`;
 return `<section><h2>Saved delivery checks</h2><p><strong>${status}</strong> These are synthetic tests, not live delivery verification.</p>
  ${failed.length?`<ul>${failed.map(({row,expected})=>`<li><a href="/admin/delivery-review?basket=${row.id}#saved-basket">${h(row.name)}</a> · ${h(expected.line)}</li>`).join('')}</ul>`:''}
  <p><a href="${deliveryBasketsPath}">Manage saved test baskets</a></p></section>`;
}
function expectationEditor(row,user){
 const exists=row.expected_eligible!==null;
 return `<details><summary>Edit expected result${exists?` · ${eligibleLabel(row.expected_eligible)}, ${rupee(row.expected_fee)} fee`:' (optional)'}</summary>
 <form method="post" action="${deliveryBasketsPath}/expectation">${hidden('csrf',user.csrf)}${hidden('basket',row.id)}${hidden('expectation_version',row.expectation_version)}
 <label>Expected eligibility<select name="expected_eligible" required><option value="">Choose an outcome</option>
 <option value="yes"${row.expected_eligible===1?' selected':''}>All items deliverable</option>
 <option value="no"${row.expected_eligible===0?' selected':''}>At least one item unavailable</option></select></label>
 <label>Expected delivery fee (₹)<input name="expected_fee" inputmode="decimal" type="text" maxlength="8" required
  value="${exists?(row.expected_fee/100).toFixed(2):''}"></label>
 <p>Use the fee charged for the eligible items only. Enter zero if no fee should be charged.</p>
 <button name="action" value="save">Save expectation</button>
 ${exists?'<button name="action" value="clear" formnovalidate>Clear expectation</button>':''}</form></details>`;
}
function checkBasketExpectation(row,quote){
 if(row.expected_eligible===null)return null;
 return {
  mismatch:Boolean(row.expected_eligible)!==quote.allEligible||row.expected_fee!==quote.shippingMinor,
  line:`Expected: ${eligibleLabel(row.expected_eligible)}, fee ${rupee(row.expected_fee)}. Draft: ${eligibleLabel(quote.allEligible)}, fee ${rupee(quote.shippingMinor)}.`
 };
}
export function deliveryBasketsPanel(db,user){
 basketOwner(user);
 const rows=db.prepare(basketOverviewSql+' ORDER BY b.name,b.id').all();
 return `<p><a href="/admin/delivery-review#saved-basket">Back to Compare quotes</a></p>
 <p>Saved test baskets contain synthetic PINs, SKUs and quantities, not addresses, customer details or prices. Opening a basket compares it with the current rules and catalogue. It does not reserve stock or publish anything.</p>
 ${rows.length?`<form id="compare-saved-baskets" method="post" action="${deliveryBasketsPath}/compare">${hidden('csrf',user.csrf)}
  <p>Select up to ${maxComparedBaskets} test baskets to compare in one report.</p><button>Compare selected baskets</button></form>
 <ul>${rows.map(r=>`<li><label><input type="checkbox" form="compare-saved-baskets" name="basket" value="${r.id}"> <strong>${h(r.name)}</strong></label> · PIN ${h(r.pin)} · ${JSON.parse(r.items).length} SKU(s) ·
  <a href="/admin/delivery-review?basket=${r.id}#saved-basket" aria-label="Compare ${h(r.name)}">Open and compare</a>
  ${expectationEditor(r,user)}
  <details><summary>Remove this saved basket</summary><form method="post" action="${deliveryBasketsPath}/remove">${hidden('csrf',user.csrf)}${hidden('basket',r.id)}
   <label><input type="checkbox" name="confirm" required> Remove ${h(r.name)}</label><button>Remove saved basket</button>
  </form></details></li>`).join('')}</ul>`:'<p>No test baskets saved yet. Set up a basket in Compare quotes to save it for later.</p>'}`;
}
export function listSavedDeliveryTestBaskets(db,user){
 basketOwner(user);
 return db.prepare('SELECT id,name FROM delivery_test_baskets ORDER BY name,id').all();
}
export function loadDeliveryTestBasket(db,user,raw){
 basketOwner(user);
 const row=db.prepare('SELECT name,pin,items FROM delivery_test_baskets WHERE id=?').get(testBasketId(raw));
 if(!row)throw fail(404,'This saved test basket no longer exists.');
 const form=new URLSearchParams({version:String(deliveryState(db).version),pin:row.pin});
 for(const line of JSON.parse(row.items))form.set('q-'+line.id,String(line.quantity));
 return {form,name:row.name};
}

function compareSavedRules(db,state,pin,items){
 const lines=deliveryLines(db,items);
 return [
  evaluateDelivery(pin,lines,state.published,'published',state.publishedVersion,true),
  evaluateDelivery(pin,lines,state.draft,'draft',state.version)
 ];
}
const renderRuleQuotes=([published,draft])=>quoteSummary(published,'Published quote')+quoteSummary(draft,'Saved draft quote');
function deliveryQuoteDifferences(published,draft){
 const areas=[];
 if(published.matchedPrefix!==draft.matchedPrefix||published.matchedLabel!==draft.matchedLabel)areas.push('Matched rule');
 if(published.lines.some((line,i)=>line.eligible!==draft.lines[i].eligible))areas.push('Item eligibility');
 if(published.lines.some((line,i)=>line.reason!==draft.lines[i].reason))areas.push('Item restrictions');
 if(published.shippingMinor!==draft.shippingMinor)areas.push('Delivery fee');
 if(published.totalMinor!==draft.totalMinor)areas.push('Estimated total');
 return areas;
}
export function compareDeliveryTestBaskets(db,user,form){
 basketOwner(user);
 const choices=form.getAll('basket');
 if(!choices.length||choices.length>maxComparedBaskets||new Set(choices).size!==choices.length)
  throw fail(422,'Choose 1 to '+maxComparedBaskets+' different saved test baskets.');
 const lookup=db.prepare(basketOverviewSql+' WHERE b.id=?');
 const rows=choices.map(raw=>{
  const row=lookup.get(testBasketId(raw));
  if(!row)throw fail(409,'A selected test basket was removed. Select the baskets again.');
  return row;
 });
 const state=deliveryState(db);
 const results=rows.map(row=>{
  const quotes=compareSavedRules(db,state,row.pin,JSON.parse(row.items));
  return {row,quotes,areas:deliveryQuoteDifferences(...quotes),expected:checkBasketExpectation(row,quotes[1])};
 }).sort((a,b)=>Number(!!b.expected?.mismatch)-Number(!!a.expected?.mismatch)||Number(b.areas.length>0)-Number(a.areas.length>0)||a.row.name.localeCompare(b.row.name)||a.row.id-b.row.id);
 const changed=results.filter(r=>r.areas.length).length;
 const checked=results.filter(r=>r.expected).length,failed=results.filter(r=>r.expected?.mismatch).length;
 return `<p><a href="${deliveryBasketsPath}">Back to Saved test baskets</a></p>
 <p>Compared published revision ${state.publishedVersion} with saved draft revision ${state.version}. This comparison does not publish rules or reserve stock.</p>
 <p><strong>${changed} of ${results.length} basket(s) have quote differences.</strong></p>
 <p><strong>${failed} of ${checked} configured expectation(s) do not match the saved draft.</strong> ${results.length-checked} selected without an expectation. Mismatches appear first, then other quote changes.</p>
 ${results.map(({row,quotes,areas,expected})=>`<details${(areas.length||expected?.mismatch)?' open':''}><summary><strong>${h(row.name)}</strong> · PIN ${h(row.pin)} · ${areas.length?'Changed: '+areas.join(', '):'No quote differences'}${expected?.mismatch?' · Expectation mismatch':''}</summary>
  ${expected?`<p><strong>${expected.mismatch?'Expectation mismatch':'Expectation met'}</strong>. ${expected.line}</p>`:'<p>No expectation set for this basket.</p>'}
  ${renderRuleQuotes(quotes)}
  <p><a href="/admin/delivery-review?basket=${row.id}#saved-basket">Open this basket in the quote tester</a></p></details>`).join('')}`;
}

const ruleTerms=r=>`${h(r.label)} · Flat fee ${rupee(r.feeMinor)} · Allowed classes: ${h(r.classes.join(', ')||'None')} · Parcel limit: ${r.maxG===null?'None':r.maxG+' g'}`;

export function deliveryPublicationReview(db,user,now,form=null,compare=false,savedName=null){
 if(user.role!=='owner')throw fail(403,'Only the owner can review delivery rule publication.');
 const state=deliveryState(db);
 if(form&&form.get('version')!==String(state.version))throw fail(409,'Delivery rules changed. Reopen Review changes to compare the current revisions.');
 const basket=form??new URLSearchParams(),pin=basket.get('pin')??'000000';
 let quotes='';
 if(compare)quotes=renderRuleQuotes(compareSavedRules(db,state,pin,testBasket(basket)));
 const tester=`<section id="saved-basket"><h2>Compare published and saved draft quotes</h2>
 <p>Test the same basket against published revision ${state.publishedVersion} and the entire saved draft revision ${state.version}. Removing a prefix can leave a broader rule in effect.</p>
 <p><a href="${deliveryBasketsPath}">Open a saved test basket</a></p>
 ${savedName!==null?`<p>Loaded saved basket: <strong>${h(savedName)}</strong>. Unsaved changes to this form do not change the saved basket.</p>`:''}
 ${quotes}<form method="post" action="/admin/delivery-review-compare#saved-basket">${hidden('csrf',user.csrf)}${hidden('version',state.version)}
 <label>Test PIN<input name="pin" inputmode="numeric" required pattern="0[0-9]{5}" maxlength="6" value="${h(pin)}"></label>
 ${basketPicker(db,basket,'/admin/delivery-review-search#saved-basket')}
 <button>Compare basket quotes</button>
 <label>Name for a reusable test basket<input name="basket_name" maxlength="80" value="${h((basket.get('basket_name')??'').slice(0,80))}"></label>
 <p>Use a synthetic name only. Saving under a new name creates a separate basket.</p>
 <button formaction="${deliveryBasketsPath}/save">Save this test basket</button></form></section>`;
 const published=new Map(state.published.map(rule=>[rule.prefix,rule]));
 const draft=new Map(state.draft.map(rule=>[rule.prefix,rule]));
 const rows=[];

 for(const prefix of [...new Set([...published.keys(),...draft.keys()])].sort()){
  const old=published.get(prefix),next=draft.get(prefix);
  if(JSON.stringify(old)===JSON.stringify(next))continue;
  rows.push(`<li><h3>${old?(next?'Edited':'Removed'):'Added'} · ${h(prefix)}</h3>
   ${old?`<p><strong>Published</strong> · ${ruleTerms(old)}</p>`:''}
   ${next?`<p><strong>Saved draft</strong> · ${ruleTerms(next)}</p>`:''}</li>`);
 }
 const back='<p><a href="/admin/delivery">Back to demo delivery rules</a></p>';
 if(!rows.length)return back+'<p>No changes to publish. Save a draft rule edit to review it here.</p>'+tester;
 const checks=publicationBasketChecks(db,state);
 return back+`<p>Published revision ${state.publishedVersion} compared with saved draft revision ${state.version}. Prefixes with more digits take priority.</p>
 ${draft.size?'':'<p><strong>Publishing this empty ruleset disables demo delivery for every test PIN.</strong></p>'}
 <ul>${rows.join('')}</ul>${publicationBasketSummary(checks)}${tester}
 <form method="post" action="/admin/delivery-publish">${hidden('csrf',user.csrf)}${hidden('version',state.version)}
 ${hidden('review',makeReview(user,'delivery-publication',{version:state.version,basketStamp:checks.stamp},now))}
 <label class="policy-confirm"><input type="checkbox" name="confirm" required> I reviewed these delivery changes.</label>
 ${checks.failed.length?'<label class="policy-confirm"><input type="checkbox" name="acknowledge_mismatches" required> I reviewed the mismatches and want to publish these demo rules anyway.</label>':''}
 <button>Publish reviewed demo rules</button></form>`;
}

const historyPath='/admin/delivery-history';
function historyOwner(user){
 if(user.role!=='owner')throw fail(403,'Only the owner can inspect or restore delivery history.');
}
export function deliveryHistory(db,user,req,now){
 historyOwner(user);
 const params=new URL(req.url,'http://localhost').searchParams;
 const revision=params.get('revision'),before=params.get('before');
 for(const v of [revision,before])if(v!==null&&(!/^[1-9][0-9]{0,15}$/.test(v)||!Number.isSafeInteger(Number(v))))
  throw fail(422,'Choose a valid saved revision.');
 if(revision===null){
  const rows=db.prepare('SELECT revision,baseline FROM delivery_rule_history WHERE (? IS NULL OR revision<?) ORDER BY revision DESC LIMIT 21').all(before,before);
  return `<p><a href="/admin/delivery">Back to demo delivery rules</a></p>
  <p>History starts with the rules published when recording began. Later entries are saved at publication.</p>
  <ul>${rows.slice(0,20).map(r=>`<li><a href="${historyPath}?revision=${r.revision}">Revision ${r.revision}</a>${r.baseline?' · Starting baseline':''}</li>`).join('')}</ul>
  ${rows.length>20?`<a href="${historyPath}?before=${rows[19].revision}">Older revisions</a>`:''}
  ${before?`<a href="${historyPath}">Newest revisions</a>`:''}`;
 }
 const row=db.prepare('SELECT rules FROM delivery_rule_history WHERE revision=?').get(Number(revision));
 if(!row)throw fail(404,'Saved delivery revision not found.');
 const state=deliveryState(db),rules=JSON.parse(row.rules);
 return `<p><a href="${historyPath}">Back to published rule history</a></p><h2>Revision ${revision}</h2>
 ${rules.length?`<ul>${rules.map(r=>`<li>Prefix ${h(r.prefix)} · ${ruleTerms(r)}</li>`).join('')}</ul>`:'<p>Empty ruleset. Publishing these rules would disable demo delivery.</p>'}
 ${row.rules===JSON.stringify(state.draft)?'<p>The draft already matches this revision.</p>':`
 <p>${JSON.stringify(state.draft)!==JSON.stringify(state.published)?'<strong>Copying this revision replaces your pending delivery edits.</strong>':''}
 Checkout keeps its published rules until you separately review and publish the saved draft.</p>
 <form method="post" action="/admin/delivery-restore">${hidden('csrf',user.csrf)}
 ${hidden('review',makeReview(user,'delivery-history-restore',{revision:Number(revision),version:state.version},now))}
 <label class="policy-confirm"><input type="checkbox" name="confirm" required> Replace the saved draft with revision ${revision}</label>
 <button>Copy revision to draft</button></form>`}`;
}

export function restoreDeliveryDraft(db,user,form,now){
 historyOwner(user);
 if(form.get('confirm')!=='on')throw fail(422,'Confirm replacement of the saved delivery draft.');
 let proof;
 try{proof=readReview(user,'delivery-history-restore',form.get('review'),now);}
 catch(error){if(error.status!==409)throw error;throw fail(409,'Reopen the saved revision and review the current draft before copying.');}
 return transaction(db,()=>{
  const row=db.prepare('SELECT rules FROM delivery_rule_history WHERE revision=?').get(proof.revision);
  if(!row||!db.prepare('UPDATE delivery_rules SET draft=?,version=version+1 WHERE id=1 AND version=? AND draft<>?')
    .run(row.rules,proof.version,row.rules).changes)throw fail(409,'The draft changed. Reopen the saved revision before copying.');
  audit(db,user.name,'delivery-restore','delivery revision '+proof.revision,proof.version+1);
 });
}
