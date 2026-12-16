import {audit,fail,transaction} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';

export const launchGaps=[
 ['catalogue','Real catalogue and stock','Replace sample data with approved product descriptions, images, prices and opening stock.','/admin','Open catalogue'],
 ['payments','Live payments and refunds','No real payment, cash on delivery, refund or reconciliation is implemented in this build.','/admin/integrations/payments','Open payment setup'],
 ['delivery','Live delivery and returns','Only synthetic PIN rules exist. Real service areas, carrier fulfilment and return operations are not verified.','/admin/delivery','Open demo delivery rules'],
 ['identity','Customer sign-in and notifications','Local OTP and SMTP capture are not live customer authentication, email or SMS.','/admin/integrations','Open integrations'],
 ['policies','Store policies and support','Review and approve real delivery, returns and privacy wording and verify the support contact. A published demo page does not confirm approval.','/admin/policies','Review store policies'],
 ['hosting','Hosting and recovery','Verify production hosting, domain, staff access, monitoring, and a tested backup and restore before opening. The local backup rehearsal is not a production restore.','/admin/operations-backup','Open demo operations backup']
];


export const launchPreparationPath='/admin/launch/preparation';
export const launchChecklistPath=launchPreparationPath+'/print';
export const saplingPilotPath=launchPreparationPath+'/sapling-delivery';
const states=[['not-started','Not started'],['collecting','Collecting information'],['review','Ready for owner review']];
const validKeys=launchGaps.map(([key])=>key);
const dateFormat=new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit'});
const hidden=(name,value)=>`<input type="hidden" name="${h(name)}" value="${h(value)}">`;
function owner(user){
 if(user.role!=='owner')throw fail(403,'Only the owner can view or edit launch preparation notes.');
}
export function migrateLaunchPreparation(db){
 db.exec(`CREATE TABLE IF NOT EXISTS launch_preparation_notes (
  requirement TEXT PRIMARY KEY, revision INTEGER NOT NULL CHECK(revision>=1),
  progress TEXT NOT NULL CHECK(progress IN ('not-started','collecting','review')),
  note TEXT NOT NULL CHECK(length(note)<=500), updated_at INTEGER NOT NULL
 ) STRICT;`);
}
export function launchPreparationProgress(db,user){
 owner(user);
 const saved=new Map(db.prepare('SELECT requirement,progress FROM launch_preparation_notes').all().map(row=>[row.requirement,row.progress]));
 const labels=new Map(states);
 return new Map(validKeys.map(key=>[key,labels.get(saved.get(key)??'not-started')]));
}
export function launchChecklistPage(db,user,now){
 const progress=launchPreparationProgress(db,user);
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <title>Launch preparation checklist | Hari House</title><link rel="stylesheet" href="/shop.css"><script type="module" src="/print-order.js"></script></head>
 <body class="planting-print"><main class="wrap">
 <h1>Hari House launch preparation checklist</h1>
 <p class="summary-notice"><strong>Not ready for real orders.</strong> All launch requirements remain outstanding. Preparation status is not approval. Private notes are not included.</p>
 <p>Snapshot: ${h(dateFormat.format(now))} IST</p>
 <nav class="planting-print-controls" aria-label="Checklist actions"><a href="${launchPreparationPath}">Back to launch preparation</a>
 <button type="button" id="summary-print" hidden>Print checklist</button></nav>
 <ol class="planting-print-spots">${launchGaps.map(([key,title,description])=>`<li>
 <h2>${h(title)}</h2><p><strong>Outstanding</strong> · Preparation: ${h(progress.get(key))}</p><p>${h(description)}</p>
 </li>`).join('')}</ol>
 </main></body></html>`;
}
export function saplingPilotPanel(user){
 owner(user);
 return `<nav aria-label="Launch and delivery links"><a href="${launchPreparationPath}#prep-delivery">Back to delivery preparation</a> · <a href="/admin/delivery">Open demo delivery rules</a></nav>
 <p class="summary-notice"><strong>One proposed route only. Not approved for real orders.</strong> A synthetic PIN quote does not prove that a carrier accepts live plants. This checklist does not contact carriers, save evidence, change checkout or book a shipment.</p>
 <ol>
 <li><h2>Choose one sapling and one route</h2><p>Identify the exact SKU and variant, root and growing-medium condition, quantity per parcel, dispatch PIN and destination PIN. Record the intended carrier and service separately. A confirmation for one SKU, route or service does not cover others.</p></li>
 <li><h2>Measure the parcel as it will ship</h2><p>Record the total packed weight including the pot or root wrap, growing medium, moisture and outer box. Measure the outer length, width and height. Confirm how the carrier calculates chargeable weight and what size, packing and handling limits apply to that service. Recheck if packaging or quantity changes.</p></li>
 <li><h2>Obtain written carrier acceptance</h2><p>Confirm that the named service accepts the actual live rooted sapling and its growing medium on this exact route, not just that it serves the PIN. Record the date, reference, promised transit window, handoff restrictions, and rules for delay, damage, failed delivery or return. If written acceptance is missing or unclear, keep the route unavailable.</p></li>
 <li><h2>Rehearse timing and exceptions</h2><p>Agree who inspects the plant at packing and arrival, and decide when heat, delays or non-delivery should stop dispatch. Before serving customers, review the cost and condition of a separately authorized trial shipment. Define what support will do if a plant arrives damaged; do not promise a replacement until that process is ready.</p></li>
 <li><h2>Compare against demo checkout</h2><p>Use synthetic PINs in Demo delivery rules to rehearse an eligible sapling, a blocked sapling, and a mixed basket with a gardening supply. Check the customer-facing result and parcel limits. Do not copy test PINs or prices into real checkout.</p></li>
 <li><h2>Keep the decision separate from the demo</h2><p>In <a href="${launchPreparationPath}#prep-delivery">delivery preparation notes</a>, keep a short reference to evidence stored privately, not customer addresses, passwords or carrier credentials. Collecting evidence or selecting Ready for owner review does not approve the route or remove the launch blocker.</p></li>
 </ol>`;
}
export function launchPreparationPanel(db,user){
 owner(user);
 const saved=new Map(db.prepare('SELECT * FROM launch_preparation_notes').all().map(row=>[row.requirement,row]));
 return `<p><a href="/admin/launch">Back to Launch readiness</a> · <a href="${launchChecklistPath}">Printable launch checklist</a></p>
 <p>Keep private notes on what you’ve collected and what still needs review. These notes do not verify a requirement, change launch blockers, or enable live selling. Don’t enter passwords, API keys, or customer details.</p>
 <ul class="launch-cards">${launchGaps.map(([key,title,desc,path,link])=>{
  const row=saved.get(key);
  return `<li id="prep-${key}"><h2>${h(title)}</h2><p><strong>Launch requirement: Outstanding</strong></p><p>${h(desc)}</p>
   <p><a href="${h(path)}">${h(link)}</a>${key==='delivery'?` · <a href="${saplingPilotPath}">Sapling delivery pilot checklist</a>`:''}</p>
   <form method="post" action="${launchPreparationPath}">${hidden('csrf',user.csrf)}${hidden('requirement',key)}${hidden('revision',row?.revision??0)}
   <label>Preparation progress<select name="progress">${states.map(([id,label])=>`<option value="${id}"${(row?.progress??'not-started')===id?' selected':''}>${h(label)}</option>`).join('')}</select></label>
   <label>Private note (optional)<textarea name="note" maxlength="500" rows="3">${h(row?.note??'')}</textarea></label>
   <button>Save preparation note</button></form>
   ${row?`<p>Last saved ${h(dateFormat.format(row.updated_at))} IST.</p>`:'<p>No saved note.</p>'}</li>`;
 }).join('')}</ul>`;
}
export function saveLaunchPreparation(db,user,form,now){
 owner(user);
 const key=form.get('requirement'),revision=form.get('revision'),progress=form.get('progress');
 const note=(form.get('note')??'').replace(/\r\n?/g,'\n').trim();
 if(!validKeys.includes(key)||!states.some(([id])=>id===progress)||!/^(0|[1-9][0-9]{0,14})$/.test(revision??''))
  throw fail(422,'Choose a listed launch requirement and preparation status.');
 if(note.length>500||/[\x00-\x08\x0b-\x1f\x7f]/.test(note))throw fail(422,'Enter a plain-text note up to 500 characters.');
 return transaction(db,()=>{
  const row=db.prepare('SELECT revision,progress,note FROM launch_preparation_notes WHERE requirement=?').get(key);
  const next=(row?.revision??0)+1;
  if(String(next-1)!==revision)throw fail(409,'This preparation note changed. Reopen the notes before saving.');
  if(row?.progress===progress&&row.note===note)return key;
  db.prepare(`INSERT INTO launch_preparation_notes(requirement,revision,progress,note,updated_at) VALUES(?,?,?,?,?)
   ON CONFLICT(requirement) DO UPDATE SET revision=excluded.revision,progress=excluded.progress,note=excluded.note,updated_at=excluded.updated_at`)
   .run(key,next,progress,note,now);
  audit(db,user.name,'launch-preparation-note',key,next);
  return key;
 });
}
