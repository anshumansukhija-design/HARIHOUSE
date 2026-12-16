import {reportRange,reportMoney} from './reports.mjs';
import {normalizeCoupon} from './coupons.mjs';
import {fail} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';

export const couponReportPath='/admin/reports/coupons';
const pageSize=25;

export function couponReport(db,req,user,now){
 const {query,from,to,msArgs}=reportRange(req,now,user);
 const code=normalizeCoupon((query.get('code')??'').trim())??'';
 const requested=query.get('page')??'1';
 if(!/^[1-9][0-9]{0,8}$/.test(requested))throw fail(422,'Choose a valid results page.');
 const where='FROM demo_coupon_uses WHERE redeemed_at>=? AND redeemed_at<?'+(code?' AND code=?':'');
 const args=code?[...msArgs,code]:msArgs;
 const big=sql=>{const stmt=db.prepare(sql);stmt.setReadBigInts(true);return stmt;};
 const summary=big(`SELECT count(*) AS uses,count(DISTINCT code) AS codes,
  coalesce(sum(discount_minor),0) AS discount ${where}`).get(...args);
 const pages=Math.max(1,Math.ceil(Number(summary.codes)/pageSize)),page=Math.min(Number(requested),pages);
 const rows=big(`SELECT code,count(*) AS uses,sum(discount_minor) AS discount ${where}
  GROUP BY code ORDER BY uses DESC,code LIMIT ? OFFSET ?`).all(...args,pageSize,(page-1)*pageSize);
 const pageLink=n=>h(couponReportPath+'?'+new URLSearchParams({from,to,code,page:String(n)}));
 return `<nav><a href="/admin/coupons">Demo coupons</a> · <a href="/admin/reports/orders">Order report</a></nav>
 <p>Counts use the saved redemption date in India Standard Time. These are original demo discounts, including orders later cancelled or returned. They are not refunds, money spent, or net sales. Previews and reservations do not count.</p>
 <form method="get" action="${couponReportPath}">
 <label>From date (IST)<input required type="date" name="from" value="${h(from)}"></label>
 <label>Through date (IST)<input required type="date" name="to" value="${h(to)}"></label>
 <label>Exact coupon code (optional)<input name="code" maxlength="24" value="${h(code)}"></label>
 <button>Apply filters</button>${code?` <a href="${h(couponReportPath+'?'+new URLSearchParams({from,to}))}">Clear coupon code</a>`:''}</form>
 <h2>Redemption summary</h2>
 <dl><dt>Redemptions</dt><dd>${summary.uses}</dd><dt>Coupon codes used</dt><dd>${summary.codes}</dd>
 <dt>Original discounts</dt><dd>${reportMoney(summary.discount)}</dd></dl>
 ${rows.length?`<h2>By coupon code</h2><p>Page ${page} of ${pages}; summary totals cover all matching pages.</p>
 <ul>${rows.map(r=>`<li><a href="/admin/coupons/${h(r.code)}">${h(r.code)}</a> · ${r.uses}
 redemption${r.uses===1n?'':'s'} · ${reportMoney(r.discount)} original discount</li>`).join('')}</ul>`:'<p>No redemptions match these filters.</p>'}
 ${pages>1?`<nav aria-label="Coupon report pages">${page>1?`<a href="${pageLink(page-1)}">Previous page</a>`:''}
 ${page<pages?`<a href="${pageLink(page+1)}">Next page</a>`:''}</nav>`:''}`;
}
