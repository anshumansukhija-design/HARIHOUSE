const rupees=minor=>'₹'+(minor/100n).toLocaleString('en-IN')+'.'+String(minor%100n).padStart(2,'0');

// The first units cancelled take any indivisible paise, one per unit.
function itemShare(line,units){
 const discountPerUnit=line.discount/line.quantity;
 const extra=line.discount%line.quantity;
 return units*(line.unit_minor-discountPerUnit)-(units<extra?units:extra);
}

export function cancellationEstimatePanel(db,id,state){
 const request=db.prepare('SELECT sku,units,status FROM demo_item_requests WHERE order_id=?').get(id);
 const item=request?.status==='pending'||request?.status==='approved';
 if(!item&&state!=='placed'&&state!=='cancelled')return '';
 const statement=db.prepare(`SELECT i.product_id,i.quantity,i.unit_minor,coalesce(a.discount_minor,0) AS discount,
   o.subtotal_minor,coalesce(c.discount_minor,0) AS order_discount
  FROM order_items i JOIN orders o ON o.id=i.order_id
  LEFT JOIN demo_coupon_uses c ON c.order_id=i.order_id
  LEFT JOIN demo_coupon_allocations a ON a.order_id=i.order_id AND a.sku=i.product_id
  WHERE i.order_id=?`);
 statement.setReadBigInts(true);
 const lines=statement.all(id);
 const heading='<section><h2>Demo refund estimate</h2><p>Items only. Shipping is excluded. No refund is issued.</p>';
 let gross=0n,discount=0n;
 for(const line of lines){
  gross+=line.quantity*line.unit_minor;
  discount+=line.discount;
 }
 const line=item&&lines.find(l=>l.product_id===request.sku);
 if(!lines.length||gross!==lines[0].subtotal_minor||discount!==lines[0].order_discount||
  lines.some(l=>l.discount>l.quantity*l.unit_minor)||(item&&(!line||BigInt(request.units)>line.quantity))){
  return heading+'<p>Estimate unavailable. Saved item prices and coupon allocations must reconcile with the original order.</p></section>';
 }
 const total=gross-discount,share=item?itemShare(line,BigInt(request.units)):0n;
 const approved=request?.status==='approved';
 const itemLabel=approved?'Approved item cancellation':'Requested item cancellation';
 const wholeLabel=approved?'Remaining order after item approval':'Whole order';
 return heading+`<dl>${item?`<dt>${itemLabel}</dt><dd>${rupees(share)}</dd>`:''}
  ${state==='placed'||state==='cancelled'?`<dt>${wholeLabel}</dt><dd>${rupees(approved?total-share:total)}</dd>`:''}</dl>
  ${request?.status==='pending'?'<p>The whole-order estimate includes the requested units while the item decision is pending.</p>':''}
  ${discount&&item?'<p>Each SKU’s saved coupon share is divided across its original units. The first cancelled units receive any extra paise.</p>':''}</section>`;
}
