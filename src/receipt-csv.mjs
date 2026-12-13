import {csvRows} from './csv.mjs';
import {fail} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';

const maxBytes=16*1024;
export function csvReceiptPage(user,counted=false,protectedCount=false){
 const mode=counted?'count':'receipt',header=protectedCount?'sku,counted_units,worksheet_marker':counted?'sku,counted_units':'sku,quantity';
 return `<p><a href="/admin/inventory/batch/${mode}">${counted?'Manual physical stock count':'Manual stock receipt'}</a></p>
 ${counted?'<p><a href="/admin/inventory/batch/count/worksheet">Stocktake worksheets</a></p>':''}
 <p>Upload a UTF-8 CSV with the header <code>${header}</code> and 1–100 rows, up to 16 KiB. Use each published SKU with an opening count once per file. ${counted?'Enter what you physically counted, including zero for an empty count. This is not an incoming stock receipt.':'Quantities are positive whole units.'}</p>
 ${protectedCount?'<p>Use one protected worksheet from this session. Fill counts, keep the markers and delete uncounted rows.</p>':'<p><a href="/admin/inventory/batch/'+mode+'/csv/sample">Download sample CSV</a></p>'}
 ${counted&&!protectedCount?'<p>Manual CSV checks begin at review. <a href="/admin/inventory/batch/count/csv/protected">Upload a protected worksheet</a> to check changes since download.</p>':''}
 <form method="post" enctype="multipart/form-data"><input type="hidden" name="csrf" value="${h(user.csrf)}">
 <input type="hidden" name="action" value="review"><label>${counted?'Physical count CSV':'Receipt CSV'}<input type="file" name="file" accept=".csv,text/csv" required></label>
 <label>${counted?'Count reason':'Receipt reason'}<input name="reason" maxlength="240" required></label>${counted?'':'<label>Shared batch reference (optional)<input name="batch" maxlength="64"></label>'}
 <button>${counted?'Review CSV counts':'Review CSV receipt'}</button></form>`;
}
export async function readReceiptUpload(req){
 const parts=[];let bytes=0;
 for await(const chunk of req){
  bytes+=chunk.length;
  if(bytes>maxBytes+8192)throw fail(413,'CSV form is too large. Use a file of up to 16 KiB.');
  parts.push(chunk);
 }
 let form;
 try{form=await new Response(Buffer.concat(parts),{headers:{'content-type':req.headers['content-type']}}).formData();}
 catch{throw fail(422,'Invalid file upload. Choose the CSV file again.');}
 const file=form.get('file');
 if(form.getAll('file').length!==1||!(file instanceof File)||!file.size)throw fail(422,'Choose one nonempty CSV file.');
 if(file.size>maxBytes)throw fail(413,'The CSV file exceeds 16 KiB.');
 if(form.get('action')!=='review')throw fail(422,'Review the uploaded file before recording stock.');
 const data=new URLSearchParams();
 for(const name of ['csrf','action','reason','batch']){
  const values=form.getAll(name);
  if(values.length>1||values.some(v=>typeof v!=='string'))throw fail(422,'Invalid stock upload form.');
  data.set(name,values[0]??'');
 }
 try{data.set('csv',new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()));}
 catch{throw fail(422,'Save the CSV as UTF-8.');}
 return data;
}
export function parseReceiptCsv(form,counted=false,protectedCount=false){
 const column=counted?'counted_units':'quantity';
 const raw=form.get('csv');
 if(!raw||Buffer.byteLength(raw)>maxBytes)throw fail(422,'Upload a CSV of up to 16 KiB.');
 const lines=raw.replace(/\r\n?/g,'\n').split('\n');
 if(lines.at(-1)==='')lines.pop();
 const seen=new Set();
 const records=lines.map((line,index)=>{
  const prefix='Row '+(index+1)+': ';
  let fields;
  try{fields=csvRows(line,true)[0]??[];}catch(error){throw fail(422,prefix+error.message);}
  if(index===0){
   const header=['sku',column,...(protectedCount?['worksheet_marker']:[])];
   if(fields.length!==header.length||fields.some((v,i)=>v!==header[i]))throw fail(422,prefix+'Use the header '+header.join(',')+'.');
   return null;
  }
  if(index>100)throw fail(422,prefix+(counted?'Maximum 100 count rows.':'Maximum 100 receipt rows.'));
  if(fields.length!==(protectedCount?3:2))throw fail(422,prefix+'Expected a SKU and a quantity.');
  const [sku,units]=fields.map(v=>v.trim());
  if(!/^[a-z][a-z0-9-]{0,39}$/.test(sku))throw fail(422,prefix+'Enter a valid SKU.');
  if(seen.has(sku))throw fail(422,prefix+'Duplicate SKU '+sku+'.');
  if((!(counted&&units==='0')&&!/^[1-9][0-9]{0,9}$/.test(units))||Number(units)>1000000000)throw fail(422,prefix+(counted?'Enter a whole count from 0 to 1,000,000,000.':'Enter a positive whole quantity up to 1,000,000,000.'));
  seen.add(sku);
  return {sku,quantity:Number(units),...(protectedCount?{worksheet:fields[2]}:{})};
 });
 if(records.length<2)throw fail(422,'Include at least one stock row below the header.');
 return records.slice(1);
}
