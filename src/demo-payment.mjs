import {audit,fail,transaction} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';

export function migrateDemoPayment(db){
 db.exec(`CREATE TABLE IF NOT EXISTS demo_payment_settings(
  id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, cod INTEGER NOT NULL CHECK(cod IN (0,1))
 ) STRICT;
 INSERT OR IGNORE INTO demo_payment_settings VALUES(1,1,0);
 CREATE TABLE IF NOT EXISTS demo_order_cod(order_id TEXT PRIMARY KEY REFERENCES orders(id)) STRICT;`);
}

const settings=db=>db.prepare('SELECT revision,cod FROM demo_payment_settings WHERE id=1').get();
export const demoCodEnabled=db=>settings(db).cod===1;
export function paymentChoice(value){
 if(value===undefined||value==='none')return 'none';
 if(value==='cod-demo')return value;
 throw fail(422,'Choose a supported demo payment option.');
}
export const paymentFields=choice=>choice==='cod-demo'?{paymentDemo:choice}:{};
export const orderPaymentChoice=(db,id)=>db.prepare('SELECT 1 FROM demo_order_cod WHERE order_id=?').get(id)?'cod-demo':'none';
export function saveOrderPaymentChoice(db,id,choice){
 if(choice==='cod-demo')db.prepare('INSERT INTO demo_order_cod VALUES(?)').run(id);
}

export function saveDemoPaymentSettings(db,user,form){
 if(user.role!=='owner')throw fail(403,'Only the owner can change demo payment settings.');
 return transaction(db,()=>{
  const row=settings(db);
  if(form.get('revision')!==String(row.revision))throw fail(409,'Demo payment settings changed. Reopen this page.');
  const cod=form.get('cod');
  if(cod!==null&&cod!=='on')throw fail(422,'Choose a valid demo payment setting.');
  db.prepare('UPDATE demo_payment_settings SET revision=revision+1,cod=? WHERE id=1').run(cod==='on'?1:0);
  audit(db,user.name,'demo-payment-settings','demo-cod',row.revision+1);
 });
}

export function demoPaymentPanel(db,user){
 const row=settings(db);
 return `<p><strong>Cash-on-delivery simulation: ${row.cod?'On':'Off'}.</strong> This setting does not take payments, collect cash, dispatch packages, or verify a phone number.</p>
 <p>Demo shoppers can test the payment choice only with a synthetic delivery quote. Checkout OTP is controlled separately.</p>
 ${user.role==='owner'?`<form method="post" action="/admin/demo-payment/save">
 <input type="hidden" name="csrf" value="${h(user.csrf)}"><input type="hidden" name="revision" value="${row.revision}">
 <label><span><input type="checkbox" name="cod" ${row.cod?'checked':''}> Offer cash-on-delivery simulation at demo checkout</span></label>
 <button>Save demo payment setting</button></form>`:''}`;
}

const filterLabels={'none':'No payment (demo)','cod-demo':'Cash-on-delivery simulation'};
export const orderPaymentModeSql="CASE WHEN pay.order_id IS NULL THEN 'none' ELSE 'cod-demo' END";
export const orderPaymentLabel=mode=>filterLabels[mode]??filterLabels.none;
export function readOrderPaymentFilter(query){
 const value=query.get('payment')??'';
 if(value&&!Object.hasOwn(filterLabels,value))throw fail(422,'Choose a valid demo payment filter.');
 return value;
}
export function orderPaymentFilter(selected){
 return `<label><span id="demo-payment-filter-label">Demo payment choice</span><select name="payment" aria-labelledby="demo-payment-filter-label">
 <option value="">All demo payment choices</option>${Object.entries(filterLabels).map(([key,label])=>
   `<option value="${key}"${key===selected?' selected':''}>${label}</option>`).join('')}</select></label>`;
}
