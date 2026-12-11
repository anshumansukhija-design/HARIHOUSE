export const csvCell=value=>{
 const text=String(value);
 return '"'+(/^[\s]*[=+@＝＋＠－-]|^[\t\r\n]/u.test(text)?"'":"")+text.replaceAll('"','""')+'"';
};
