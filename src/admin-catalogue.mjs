import {listingState} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';

const pageSize=25;
const filters=[
 ['all','All listings','1'],
 ['draft','Private drafts',"l.status='draft' AND l.retired=0"],
 ['published','Published',"l.status='active' AND l.retired=0"],
 ['pending','Published with draft edits',"l.status='active' AND l.retired=0 AND l.published_version IS NOT NULL"],
 ['retired','Retired',"l.retired=1"]
];
const draftMatch="instr(lower(p.id),lower($q))>0 OR instr(lower(p.name),lower($q))>0";
const publishedMatch="instr(lower(v.name),lower($q))>0";

function catalogueFilter(query){
 const q=(query.get('q')??'').trim().slice(0,100);
 const [state,,condition]=filters.find(([id])=>id===query.get('state'))??filters[0];
 const raw=query.get('page')??'1';
 const page=/^[1-9][0-9]{0,8}$/.test(raw)?Number(raw):1;
 return {q,state,condition,page};
}
const catalogueParams=(q,state,page)=>new URLSearchParams({q,state,page:String(page)});
const ownedCatalogueContext=({q,state,page})=>q||state!=='all'||page>1?
 '?'+new URLSearchParams({catalogue:'1',q,state,page:String(page)}):'';
export function listingCatalogueContext(raw){
 return raw.get('catalogue')==='1'?ownedCatalogueContext(catalogueFilter(raw)):'';
}
export function catalogueReturnHref(context){
 if(!context)return '/admin#catalogue-listings';
 const {q,state,page}=catalogueFilter(new URLSearchParams(context));
 return '/admin?'+catalogueParams(q,state,page)+'#catalogue-listings';
}
export function adminCatalogueListings(db,req){
 const {q,state,condition,page:requested}=catalogueFilter(new URL(req.url,'http://localhost').searchParams);
 const where=`WHERE (${condition}) AND ($q='' OR instr(lower(l.id),lower($q))>0
  OR EXISTS(SELECT 1 FROM products p WHERE p.listing_id=l.id AND (${draftMatch}))
  OR EXISTS(SELECT 1 FROM public_variants v WHERE v.listing_id=l.id AND (${publishedMatch})))`;
 const {total}=db.prepare(`SELECT count(*) AS total FROM listings l ${where}`).get({q});
 const pages=Math.max(1,Math.ceil(total/pageSize));
 const page=Math.min(requested,pages);
 const rows=db.prepare(`SELECT l.id,l.version,l.status,l.retired,l.published_version,p.id AS sku,p.name AS name,
  (SELECT v.name FROM public_variants v WHERE v.id=p.id) AS published_name
  FROM listings l LEFT JOIN products p ON p.id=(
   SELECT option.id FROM products option WHERE option.listing_id=l.id ORDER BY
    CASE WHEN $q='' THEN 0
     WHEN option.id=lower($q) THEN 0
     WHEN instr(lower(option.id),lower($q))>0 OR instr(lower(option.name),lower($q))>0 OR EXISTS(
      SELECT 1 FROM public_variants v WHERE v.id=option.id AND (${publishedMatch})) THEN 1
     ELSE 2 END,option.rowid LIMIT 1)
  ${where} ORDER BY l.rowid DESC LIMIT $limit OFFSET $offset`).all({q,limit:pageSize,offset:(page-1)*pageSize});
 const url=n=>'/admin?'+h(catalogueParams(q,state,n).toString())+'#catalogue-listings';
 const context=ownedCatalogueContext({q,state,page});
 return `<section id="catalogue-listings"><h2>Find a listing</h2>
 <form method="get" action="/admin#catalogue-listings">
 <label>Product name or SKU<input type="search" name="q" value="${h(q)}" maxlength="100"></label>
 <label>Publication status<select name="state">${filters.map(([id,label])=>`<option value="${id}"${id===state?' selected':''}>${h(label)}</option>`).join('')}</select></label>
 <button>Search catalogue</button></form>
 ${q||state!=='all'?'<p><a href="/admin#catalogue-listings">Clear search and filters</a></p>':''}
 <p><strong>${total}</strong> matching listing(s)${rows.length?` · Showing ${(page-1)*pageSize+1}–${(page-1)*pageSize+rows.length}`:''}.</p>
 ${rows.length?`<ul>${rows.map(r=>`<li><a href="/admin/listing/${h(r.id)}${h(context)}">${h(r.name??r.id)}</a>
  ${r.sku?` · SKU ${h(r.sku)}`:''}${r.sku!==r.id?` · Listing ${h(r.id)}`:''} · ${h(listingState(r))}
  ${r.published_name&&r.name!==r.published_name?`<br>Currently published as ${h(r.published_name)}`:''}</li>`).join('')}</ul>`:
 '<p>No listings match this search and status.</p>'}
 ${pages>1?`<nav aria-label="Catalogue pages">${page>1?`<a href="${url(page-1)}">Previous page</a> · `:''}Page ${page} of ${pages}${page<pages?` · <a href="${url(page+1)}">Next page</a>`:''}</nav>`:''}</section>`;
}
