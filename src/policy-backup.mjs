import {audit,fail,transaction} from './catalogue.mjs';
import {recentOwnerAuth} from './staff-access.mjs';
import {escapeHtml as h} from '../public/html.mjs';

export const policyBackupPath='/admin/policies/backup';
const format='hari-house-demo-policy-backup',version=1,maxHistory=500,maxBytes=4*1024*1024;
const onlyOwner=user=>{
 if(user.role!=='owner')throw fail(403,'Only the owner can download a store policy backup.');
};
const tooLarge=()=>fail(413,'The policy backup exceeds its row or file limit. No partial backup was downloaded.');

export function policyBackupPanel(db,user,hash){
 onlyOwner(user);
 return `<p><a href="/admin/policies">Back to store policies</a></p>
 <p>Download a private JSON copy of all store policy drafts, currently published wording, and recorded publication history. Keep it offline and out of GitHub.</p>
 <p>Limit: ${maxHistory} recorded publications and 4 MiB. This download cannot change or republish policies. To recover wording manually, copy it into the relevant policy draft and review it before publishing.</p>
 ${recentOwnerAuth(db,user,hash)?`<form method="post" action="${policyBackupPath}">
 <input type="hidden" name="csrf" value="${h(user.csrf)}"><button>Download policy backup</button></form>`:
 '<p><a href="/admin/login">Sign in again as owner</a>, then return here within five minutes to download.</p>'}`;
}

export function exportPolicyBackup(db,user,hash,now){
 onlyOwner(user);
 return transaction(db,()=>{
  if(!recentOwnerAuth(db,user,hash))throw fail(403,'Sign in again as owner before downloading.');
  const policies=db.prepare('SELECT slug,version,draft,published,published_at AS publishedAt FROM store_policies ORDER BY slug').all();
  const publications=db.prepare(`SELECT slug,revision,wording,published_at AS publishedAt
   FROM store_policy_publications ORDER BY slug,revision LIMIT ?`).all(maxHistory+1);
  if(publications.length>maxHistory)throw tooLarge();
  const generatedAt=new Date(now).toISOString();
  const content=JSON.stringify({format,version,demo:true,generatedAt,policies,publications},null,2)+'\n';
  const bytes=Buffer.byteLength(content);
  if(bytes>maxBytes)throw tooLarge();
  audit(db,user.name,'policy-backup-download','store-policies',version);
  return {filename:'hari-house-demo-policies-'+generatedAt.slice(0,10)+'.json',content,bytes};
 });
}
