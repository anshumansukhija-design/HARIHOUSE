import {variantPhotoInfo,saveVariantPhoto,fail} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';

const max=300*1024;
function cleanJpeg(b){
 if(b.length<32||b[0]!==255||b[1]!==216||b.at(-2)!==255||b.at(-1)!==217)return false;
 let at=2,frame=false,scan=false,last=0;
 const kept=[];
 while(at+4<b.length){
  const marker=at;
  if(b[at++]!==255)return false;
  const type=b[at++],len=b.readUInt16BE(at);
  if(len<2||at+len>b.length-2)return false;
  if(type===0xe0){
   if(len!==16||b.toString('ascii',at+2,at+7)!=='JFIF\0'||b[at+14]||b[at+15])return false;
  }else if(type===0xe2){
   // Chromium can emit an ICC profile even for a freshly rendered canvas.
   // Strip it rather than persisting application data in the photo.
   if(len<16||b.toString('ascii',at+2,at+14)!=='ICC_PROFILE\0')return false;
   kept.push(b.subarray(last,marker));
   last=at+len;
  }else if(type===0xc0){
   if(frame||len<8||b[at+2]!==8)return false;
   const height=b.readUInt16BE(at+3),width=b.readUInt16BE(at+5),components=b[at+7];
   if(!height||!width||height>1200||width>1200||![1,3].includes(components)||len!==8+3*components)return false;
   frame=true;
  }else if(type===0xda){
   scan=frame&&len>=6;
   at+=len;
   break;
  }else if(![0xdb,0xc4,0xdd].includes(type))return false;
  at+=len;
 }
 if(!scan||at>=b.length-2)return false;
 for(;at<b.length-2;at++)if(b[at]===255){
  const value=b[++at];
  if(at>=b.length-2||(value!==0&&(value<208||value>215)))return false;
 }
 return kept.length?Buffer.concat([...kept,b.subarray(last)]):b;
}

export async function receivePhoto(db,req,user,sku){
 if(!['owner','staff'].includes(user.role)||req.headers['x-hari-csrf']!==user.csrf)throw fail(403,'Open the signed-in photo editor.');
 if(req.headers['content-type']!=='image/jpeg')throw fail(415,'Use the photo editor to prepare a JPEG.');
 const message='Choose a photo that processes to at most 300 KB.';
 if(Number(req.headers['content-length'])>max)throw fail(413,message);
 const chunks=[];let size=0;
 for await(const chunk of req.iterator({destroyOnReturn:false})){
  size+=chunk.length;
  if(size>max)throw fail(413,message);
  chunks.push(chunk);
 }
 const image=cleanJpeg(Buffer.concat(chunks,size));
 if(!image)throw fail(422,'This photo could not be read as a processed JPEG.');
 let alt;
 try{alt=decodeURIComponent(req.headers['x-hari-photo-alt']??'')}catch{throw fail(422,'Enter a short photo description.')}
 return saveVariantPhoto(db,user,sku,req.headers['x-hari-photo-version'],image,alt);
}

export function photoPanel(db,listing,variant,user,context=''){
 const image=variantPhotoInfo(db,variant.id,true);
 return `<details class="photo-panel" id="photo-${h(variant.id)}"><summary>Product photo for ${h(variant.name)}</summary>
 <p>Photos remain private until the owner publishes the listing. Use a picture you have permission to publish.</p>
 ${image?`<p><a href="/admin/preview/${h(variant.id)}">See draft photo in product preview</a></p>`:''}
 <form method="post" data-photo-editor="/admin/photos/${h(variant.id)}/upload" data-csrf="${h(user.csrf)}" data-version="${listing.version}" hidden>
 <label>Photo file<input name="image" type="file" accept="image/jpeg,image/png,image/webp" required></label>
 <label>Photo description for accessibility<input name="alt" maxlength="120" required value="${h(image?.alt??'')}"></label>
 <p role="status"></p><button type="submit">Save draft photo</button></form>
 ${image?`<form method="post" action="/admin/photos/${h(variant.id)}/remove${h(context)}">
 <input type="hidden" name="csrf" value="${h(user.csrf)}"><input type="hidden" name="version" value="${listing.version}">
 <button>Remove photo from draft</button></form>`:''}
 </details>`;
}

export function photoBytes(db,sku,preview=false){
 const sql=preview?'SELECT draft AS image FROM product_photos WHERE sku=?':
  'SELECT p.published AS image FROM product_photos p JOIN public_variants v ON v.id=p.sku WHERE p.sku=?';
 return db.prepare(sql).get(sku)?.image??null;
}
