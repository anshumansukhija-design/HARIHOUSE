import {orderPaymentChoice,paymentFields} from './demo-payment.mjs';
import {fail} from './catalogue.mjs';
import {guestOrderId} from './orders.mjs';
import {escapeHtml as h} from '../public/html.mjs';
import {summaryMarkup} from '../public/order-summary.mjs';

function readSummary(db,id,profile){
 const owned=profile!==undefined;
 const order=db.prepare(`SELECT o.id,o.created_at,o.subtotal_minor,p.state,p.version,d.shipping_minor,coalesce(c.discount_minor,0) AS discount_minor
  FROM orders o JOIN demo_order_states p ON p.order_id=o.id LEFT JOIN demo_order_delivery d ON d.order_id=o.id
  LEFT JOIN demo_coupon_uses c ON c.order_id=o.id
  ${owned?'JOIN demo_account_orders a ON a.order_id=o.id':''}
  WHERE o.id=? ${owned?'AND a.profile_id=?':''}`).get(id,...(owned?[profile]:[]));
 if(!order)throw fail(404,'Demo order not found.');
 const itemCancellation=db.prepare("SELECT sku,units FROM demo_item_requests WHERE order_id=? AND status='approved'").get(id);
 const {subtotal_minor:subtotalMinor,shipping_minor:shippingMinor,discount_minor:discountMinor}=order;
 const items=db.prepare(`SELECT product_id AS sku,name,quantity,unit_minor AS unitMinor
  FROM order_items WHERE order_id=? ORDER BY product_id`).all(id);
 return {...(itemCancellation?{itemCancellation}:{}),reference:'DEMO-'+order.id.slice(0,8).toUpperCase(),placedAt:order.created_at,...(owned?{state:order.state,version:order.version}:{}),...(order.state==='cancelled'?{cancelled:true}:{}),subtotalMinor,shippingMinor,discountMinor,
  totalMinor:shippingMinor===null?null:subtotalMinor+shippingMinor-discountMinor,...paymentFields(orderPaymentChoice(db,id)),items};
}

export function accountOrderSummary(db,id,profile){
 if(typeof profile!=='string'||!profile)throw fail(404,'Demo order not found.');
 return readSummary(db,id,profile);
}

export function guestOrderSummary(db,token,now){
 return readSummary(db,guestOrderId(db,token,now));
}

export function adminOrderSummary(db,id){
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <title>Demo order summary | Hari House</title><link rel="stylesheet" href="/shop.css"><script type="module" src="/print-order.js"></script></head>
 <body class="order-summary"><main class="wrap admin">
 <nav class="order-summary-controls" aria-label="Order summary controls"><a href="/admin/orders/${h(id)}">Back to order</a>
 <button id="summary-print" type="button" class="pill" hidden>Print or save as PDF</button></nav>
 <article>${summaryMarkup(readSummary(db,id))}</article></main></body></html>`;
}
