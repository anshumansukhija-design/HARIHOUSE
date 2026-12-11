import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {createCatalogueDrafts,fail,shippingClasses,types} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';

const columns=['sku','type','name','pack','price','shipping','weight','note','care'];
const header=columns.join(',');
const sample='sample-seeds,seeds,Sample seed packet,1 packet,8900,standard,,,';
const maxRows=25,maxBytes=4096,lifetime=10*60*1000,secret=randomBytes(32);

function owner(user){if(user.role!=='owner')throw fail(403,'Only the owner can import draft products.');}
function source(input){
 if(typeof input!=='string'||Buffer.byteLength(input)>maxBytes)throw fail(422,'Use a CSV of up to 4 KB.');
 return input.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').replace(/^(?:[ \t]*\n)+/,'');
}
function parse(raw){
 const rows=[];
 let row=[],cell='',state='plain';
 const field=()=>{row.push(cell);cell='';state='plain';};
 const line=()=>{
  field();
  if(row.length!==1||row[0].trim()!=='')rows.push(row);
  row=[];
 };
 for(let i=0;i<raw.length;i++){
  const c=raw[i];
  if(state==='quoted'){
   if(c==='"'){
    if(raw[i+1]==='"'){cell+='"';i++;}
    else state='closed';
   }else cell+=c;
  }else if(c===',')field();
  else if(c==='\n')line();
  else if(state==='closed')throw fail(422,'A closing quote must be followed by a comma or a line break.');
  else if(c==='"'){
   if(cell)throw fail(422,'Wrap a field containing quotes in double quotes.');
   state='quoted';
  }else cell+=c;
 }
 if(state==='quoted')throw fail(422,'Close every quoted CSV field.');
 if(row.length||cell||state==='closed')line();
 const headings=rows.shift();
 if(!headings||headings.length!==columns.length||headings.some((item,i)=>item.trim()!==columns[i]))
  throw fail(422,'Use the exact column headings shown in the bulk import screen.');
 if(!rows.length||rows.length>maxRows)throw fail(422,'Use 1 to '+maxRows+' product rows per batch.');
 return rows.map((values,i)=>{
  if(values.length!==columns.length)throw fail(422,'Product row '+(i+1)+' must contain all nine columns, even when optional values are blank.');
  if(values.some(v=>v.includes('\n')))throw fail(422,'Product row '+(i+1)+' contains a line break inside a field. Use single-line product text.');
  return new URLSearchParams(columns.map((column,j)=>[column,values[j].trim()]));
 });
}
function sign(user,raw,expires){
 return createHmac('sha256',secret).update(JSON.stringify([user.name,user.csrf,expires,raw])).digest('hex');
}
function verify(user,raw,form,now){
 const expiry=form.get('expiry'),signature=form.get('signature');
 if(!/^\d{1,16}$/.test(expiry??'')||!/^[a-f0-9]{64}$/.test(signature??'')||
    !Number.isSafeInteger(Number(expiry))||Number(expiry)<=now||Number(expiry)>now+lifetime||
    !timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(sign(user,raw,Number(expiry)),'hex')))
  throw fail(409,'Preview this exact CSV again before creating drafts.');
}

const csrf=user=>`<input type="hidden" name="csrf" value="${h(user.csrf)}">`;
export function importPanel(user){
 owner(user);
 return `<p>Create private drafts for new products. This tool never overwrites or publishes a listing.</p>
 <p>Use up to ${maxRows} rows and 4 KB per batch. The first row must contain these column headings in order. Keep the optional columns even when blank.</p>
 <pre>${header}\n${sample}</pre>
 <p><strong>Type:</strong> ${h(Object.keys(types).join(', '))}. <strong>Shipping:</strong> ${h(shippingClasses.join(', '))}.</p>
 <p><strong>Price:</strong> whole paise, so 8900 means ₹89. <strong>Weight:</strong> whole grams, optional. Note and care are optional. Do not paste private customer or supplier details.</p>
 <form method="post" action="/admin/bulk-products/preview">${csrf(user)}
 <label id="draft-csv-file-label" hidden>Choose a small CSV file<input id="draft-csv-file" type="file" accept=".csv,text/csv"></label>
 <p id="draft-csv-status" role="status"></p>
 <label>Product CSV<textarea id="draft-csv-text" name="csv" rows="8" maxlength="${maxBytes}" required></textarea></label>
 <button>Preview draft products</button></form><script type="module" src="/bulk-products.js"></script>`;
}
export function bulkPreview(db,user,form,now){
 owner(user);
 const raw=source(form.get('csv'));
 const rows=createCatalogueDrafts(db,user,parse(raw),{preview:true});
 const expiry=now+lifetime;
 return `<p>${rows.length} private draft(s) will be created. Nothing has been saved or published.</p>
 <ul>${rows.map(r=>`<li><strong>${h(r.name)}</strong> · ${h(r.sku)} · ${h(r.pack)} · ${r.price} paise</li>`).join('')}</ul>
 <form method="post" action="/admin/bulk-products/create">${csrf(user)}
 <textarea class="bulk-confirm-csv" name="csv" hidden>${h(raw)}</textarea>
 <input type="hidden" name="signature" value="${sign(user,raw,expiry)}">
 <input type="hidden" name="expiry" value="${expiry}">
 <button>Create private drafts</button></form>
 <p><a href="/admin/bulk-products">Start again without creating drafts</a></p>`;
}
export function bulkCreate(db,user,form,now){
 owner(user);
 const raw=source(form.get('csv'));
 verify(user,raw,form,now);
 const rows=createCatalogueDrafts(db,user,parse(raw));
 return `<p>Created ${rows.length} private draft(s). Nothing was published.</p>
 <ul>${rows.map(r=>`<li><a href="/admin/listing/${h(r.sku)}">${h(r.name)}</a></li>`).join('')}</ul>
 <p><a href="/admin/bulk-products">Import another CSV</a> · <a href="/admin/publish-drafts">Review drafts for publication</a></p>`;
}
