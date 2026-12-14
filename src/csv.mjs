import {fail} from './catalogue.mjs';

export const csvCell=value=>{
 const text=String(value);
 return '"'+(/^[\s]*[=+@＝＋＠－-]|^[\t\r\n]/u.test(text)?"'":"")+text.replaceAll('"','""')+'"';
};

export function csvRows(raw,keepBlank=false,labelProductRows=false){
 const rows=[];
 let row=[],cell='',state='plain';
 const invalid=message=>fail(422,(labelProductRows?(rows.length?'Product row '+rows.length+': ':'Header: '):'')+message);
 const field=()=>{row.push(cell);cell='';state='plain';};
 const line=()=>{
  field();
  if(keepBlank||row.length!==1||row[0].trim()!=='')rows.push(row);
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
  else if(state==='closed')throw invalid('A closing quote must be followed by a comma or a line break.');
  else if(c==='"'){
   if(cell)throw invalid('Wrap a field containing quotes in double quotes.');
   state='quoted';
  }else cell+=c;
 }
 if(state==='quoted')throw invalid('Close every quoted CSV field.');
 if(row.length||cell||state==='closed')line();
 return rows;
}
