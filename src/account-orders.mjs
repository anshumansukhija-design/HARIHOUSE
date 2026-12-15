import {itemPanel,itemPending,requestItem} from './item-cancellation.mjs';
import {accountSupport,openAccountSupportCase} from './support.mjs';
import {orderSupportPage} from './account-support.mjs';
import {effectiveCancellationConditions,displayOrderCancellationRules} from './product-cancellation.mjs';
import {currentCancellationConditions,requestCancellationConditions,cancellationWindowOpen,deadlineForCancellation} from './cancellation-conditions.mjs';
import {fail} from './catalogue.mjs';
import {requireShopper,requireShopperWrite} from './shopper-data.mjs';
import {accountOrderSummary} from './order-summary.mjs';
import {demoParcelDetails,recordedOrderProgress,labels,requestStatus,requestAccountCancellation} from './orders.mjs';
import {escapeHtml as h} from '../public/html.mjs';
import {summaryMarkup} from '../public/order-summary.mjs';

const ordersPath='/account/orders';
const idPattern='[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const idOnly=new RegExp('^'+idPattern+'$');
const detailPath=new RegExp('^'+ordersPath+'/('+idPattern+')(/print)?$');
const supportPath=new RegExp('^'+ordersPath+'/('+idPattern+')/support$');
const cancelPath=new RegExp('^'+ordersPath+'/('+idPattern+')/(request-cancellation|item-cancellation)$');
const limit=20;
const shortReference=/^[0-9A-F]{8}$/;
const orderFilters={active:'In progress',delivered:'Delivered',cancelled:'Cancelled'};
const filterStates={active:['placed','packing','packed','dispatched'],delivered:['delivered'],cancelled:['cancelled']};
const date=new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'});
const inr=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'});
const notFound='<h1>Order not found</h1><p>This order is not available in your account.</p><a href="/account/orders">Back to My Orders</a>';
const formatDate=value=>date.format(new Date(value.replace(' ','T')+'Z'))+' IST';

function progressPanel(db,id,placedAt){
 const events=recordedOrderProgress(db,id,placedAt);
 return `<section aria-labelledby="demo-progress-title"><h2 id="demo-progress-title">Demo order progress</h2>
 <p>Recorded updates only. No real shipment is tracked.</p>
 <ol>${events.map(({label,at})=>`<li><strong>${h(label)}</strong> · <time datetime="${h(at.replace(' ','T')+'Z')}">${h(formatDate(at))}</time></li>`).join('')}</ol></section>`;
}

function orderCursor(db,profile,after){
 if(!after||!idOnly.test(after))return null;
 return db.prepare('SELECT o.id,o.created_at FROM demo_account_orders a JOIN orders o ON o.id=a.order_id WHERE a.profile_id=? AND o.id=?').get(profile,after);
}

function historyQuery(filter,after,reference){
 const query=new URLSearchParams();
 if(filter)query.set('status',filter);
 if(reference)query.set('reference',reference);
 if(after)query.set('after',after);
 return query.size?'?'+query:'';
}

function list(db,profile,after,filter,reference){
 const states=filter?filterStates[filter]:[];
 const cursor=orderCursor(db,profile,after);
 if(after!==null&&!cursor)return null;
 return db.prepare(`SELECT o.id,o.created_at,p.state,
  o.subtotal_minor+d.shipping_minor-coalesce(c.discount_minor,0) AS total_minor
  FROM demo_account_orders a JOIN orders o ON o.id=a.order_id JOIN demo_order_states p ON p.order_id=o.id
  LEFT JOIN demo_order_delivery d ON d.order_id=o.id LEFT JOIN demo_coupon_uses c ON c.order_id=o.id
  WHERE a.profile_id=? ${states.length?'AND p.state IN ('+states.map(()=>'?').join(',')+')':''} ${cursor?'AND (o.created_at,o.id)<(?,?)':''}
  ${reference?'AND substr(o.id,1,8)=?':''}
  ORDER BY o.created_at DESC,o.id DESC LIMIT ?`).all(profile,...states,...(cursor?[cursor.created_at,cursor.id]:[]),...(reference?[reference.toLowerCase()]:[]),limit+1);
}

const cancellationMessages={
 pending:'Request pending. Hari House has not cancelled this order yet.',
 approved:'Cancellation approved. This demo order will not be packed.',
 declined:'Cancellation declined. This order will continue through fulfilment.',
 packing:'Request closed because packing started. This order will continue through fulfilment.',
};

function cancellationPanel(db,order,id,csrf,status,now){
 const saved=status?requestCancellationConditions(db,id):null;
 const conditions=saved??(!status?currentCancellationConditions(db):null);
 const effective=effectiveCancellationConditions(db,id,conditions);
 const dated={created_at:order.placedAt};
 const deadline=conditions?deadlineForCancellation(dated,effective):null;
 let content;
 if(status)content=`<p><strong>${h(cancellationMessages[status])}</strong></p>`;
 else if(itemPending(db,id))content='<p>Your item request is awaiting review.</p>';
 else if(order.state==='placed'&&!cancellationWindowOpen(dated,effective,now))content='<p>The cancellation request window has ended.</p>';
 else if(order.state==='placed')content=`<p>Review the conditions above before sending a whole-order request.</p>
 <form action="${ordersPath}/${id}/request-cancellation" method="post"><input type="hidden" name="csrf" value="${h(csrf)}"><input type="hidden" name="conditions_revision" value="${conditions.revision}"><input type="hidden" name="order_version" value="${order.version}"><button class="pill" type="submit">Request cancellation</button></form>`;
 else if(order.state==='cancelled')content='<p>This demo order is already cancelled.</p>';
 else content='<p>This order has reached packing or a later stage. Cancellation requests are closed.</p>';
 return `<section class="order-cancellation" aria-labelledby="cancellation-title"><h2 id="cancellation-title">Cancellation</h2>
 <h3>Cancellation conditions${conditions&&effective.hasDefault?' · Version '+conditions.revision:''}</h3>
 ${conditions?displayOrderCancellationRules(effective,conditions):'<p>Conditions were not saved with this earlier request.</p>'}
 ${deadline!==null?`<p>Request deadline: ${h(date.format(deadline))} IST, or earlier if packing starts.</p>`:''}
 ${content}</section>`;
}

async function orderForm(req,limit=2048){
 if((req.headers['content-type']??'').split(';',1)[0]!=='application/x-www-form-urlencoded')
  throw fail(415,'Use the form on your order page.');
 let size=0;const chunks=[];
 for await(const chunk of req){
  size+=chunk.length;
  if(size>limit)throw fail(413,'The form is too large.');
  chunks.push(chunk);
 }
 return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

export async function accountOrders(db,req,res,path,headers,now,enabled){
 const reply=(status,title,body,printable=false)=>res.writeHead(status,{
  ...headers,'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'same-origin',
 }).end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <title>${title} | Hari House</title><link rel="stylesheet" href="/shop.css">${printable?'<script type="module" src="/print-order.js"></script>':''}</head>
 <body class="order-summary"><main class="wrap admin">${body}</main></body></html>`);
 const cancel=cancelPath.exec(path);
 const support=supportPath.exec(path);
 const method=cancel?'POST':'GET';
 if(req.method!==method&&!(support&&req.method==='POST')){
  res.setHeader('Allow',support?'GET, POST':method);
  return reply(405,'My Orders','<h1>My Orders</h1><p>Open My Orders to view your orders.</p>');
 }
 try{
  const shopper=requireShopper(db,req,now,enabled);
  const params=new URL(req.url,'http://localhost').searchParams;
  const after=params.get('after'),filter=params.get('status')??'';
  const reference=(params.get('reference')??'').trim().toUpperCase();
  // Only known filters and cursors owned by this shopper can enter a return link.
  const context=()=>historyQuery(Object.hasOwn(orderFilters,filter)?filter:'',orderCursor(db,shopper.id,after)?after:null,shortReference.test(reference)?reference:'');
  if(support){
   const [,id]=support,query=context(),view=(status=200,problem='',draft)=>reply(status,'Order support',
    orderSupportPage(id,shopper.csrf,accountSupport(db,shopper.id,id),{problem,draft,query}));
   if(req.method==='GET')return view();
   const form=await orderForm(req,8192),tokens=form.getAll('csrf'),fresh=requireShopper(db,req,now,enabled);
   requireShopperWrite(req,fresh,tokens.length===1?tokens[0]:null);
   const quantity=form.get('quantity')??'';
   const draft={sku:form.get('sku'),reason:form.get('reason'),quantity:/^[1-9][0-9]?$/.test(quantity)?Number(quantity):null,
    message:form.get('message'),requestKey:form.get('requestKey')};
   try{
    const {data}=openAccountSupportCase(db,fresh.id,id,draft);
    return res.writeHead(303,{...headers,'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow',
     Location:ordersPath+'/'+id+'/support'+query+'#case-'+data.id}).end();
   }catch(error){
    if([409,422,429].includes(error.status))return view(error.status,error.message,draft);
    throw error;
   }
  }
  if(cancel){
   const [,id]=cancel;
   const form=await orderForm(req),tokens=form.getAll('csrf');
   const fresh=requireShopper(db,req,now,enabled);
   requireShopperWrite(req,fresh,tokens.length===1?tokens[0]:null);
   if(cancel[2]==='item-cancellation')requestItem(db,fresh.id,id,form,now());
   else requestAccountCancellation(db,fresh.id,id,form.get('conditions_revision'),now(),form.get('order_version'));
   return res.writeHead(303,{...headers,'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow',Location:ordersPath+'/'+id}).end();
  }
  if(path===ordersPath){
   if(filter&&!Object.hasOwn(orderFilters,filter))return reply(422,'My Orders',
    '<h1>My Orders</h1><p>Choose a valid order status.</p><a href="/account/orders">Back to My Orders</a>');
   if(reference&&!shortReference.test(reference))return reply(422,'My Orders',
    '<h1>My Orders</h1><p>Enter the eight-character reference shown on your order, such as A1B2C3D4.</p><a href="/account/orders">Back to My Orders</a>');
   const url=(cursor=null)=>ordersPath+historyQuery(filter,cursor,reference);
   const rows=list(db,shopper.id,after,filter,reference);
   if(!rows)return reply(404,'My Orders',notFound);
   const visible=rows.slice(0,limit);
   return reply(200,'My Orders',`<a href="/account">Back to account</a><h1>My Orders</h1>
   <p>Only demo orders placed while signed in to this account appear here. No payment is taken and nothing ships.</p>
   <form method="get" action="${ordersPath}">
   <label>Order reference <input name="reference" type="search" value="${h(reference)}" maxlength="32" autocomplete="off" spellcheck="false" aria-describedby="order-reference-hint"></label>
   <small id="order-reference-hint">Use the eight characters shown on your order.</small>
   <label>Order status <select name="status"><option value="">All orders</option>
   ${Object.entries(orderFilters).map(([value,label])=>`<option value="${value}"${filter===value?' selected':''}>${label}</option>`).join('')}</select></label> <button>Find orders</button>
   ${filter||reference?` <a href="${ordersPath}">Clear filters</a>`:''}</form>
   ${visible.length?`<ul class="summary-lines">${visible.map(row=>`<li><div><strong><a href="${ordersPath}/${h(row.id)}${h(historyQuery(filter,after,reference))}">Demo order ${h(row.id.slice(0,8).toUpperCase())}</a></strong>
    <span>${h(formatDate(row.created_at))} · ${h(labels[row.state])}</span></div>
    <strong>${row.total_minor===null?'Total unavailable':inr.format(row.total_minor/100)}</strong></li>`).join('')}</ul>`:
    after!==null?'<p>No more orders.</p>':reference?'<p>No demo orders match this search.</p>':filter?'<p>No demo orders match this status.</p>':'<p>You have no demo orders yet. <a href="/#cart">Open your account cart</a>.</p>'}
   <nav class="order-summary-controls" aria-label="Order history pages">${after!==null?`<a href="${h(url())}">Newest orders</a>`: ''}
   ${rows.length>limit?`<a href="${h(url(visible.at(-1).id))}">Older orders</a>`:''}</nav>`);
  }
  const match=detailPath.exec(path);
  if(!match)return reply(404,'Order not found',notFound);
  const [,id,print]=match;
  const order=accountOrderSummary(db,id,shopper.id);
  const query=h(context());
  const controls=print?`<a href="${ordersPath}/${id}${query}">Back to order</a><button id="summary-print" type="button" class="pill" hidden>Print or save as PDF</button>`:
   `<a href="${ordersPath}${query}">Back to My Orders</a><a href="${ordersPath}/${id}/print${query}">Open printable summary</a><a href="${ordersPath}/${id}/support${query}">Get help with this order</a>`;
  return reply(200,'Demo order summary',`<nav class="order-summary-controls" aria-label="Order controls">${controls}</nav>
  <article>${summaryMarkup(order)}<p><strong>Order status:</strong> ${h(labels[order.state])}</p>${print?'':progressPanel(db,id,order.placedAt)+demoParcelDetails(db,id)}</article>${print?'':cancellationPanel(db,order,id,shopper.csrf,requestStatus(db,id),now())}${print?'':itemPanel(db,id,shopper.csrf,now())}`,Boolean(print));
 }catch(error){
  if(error.status===401)return reply(401,'Sign in to My Orders','<h1>Sign in to view your orders</h1><p>Orders are linked to your account, not this device.</p><a href="/account">Go to account sign-in</a>');
  if(error.status===404)return reply(404,'Order not found',notFound);
  if(support&&[403,413,415].includes(error.status))return reply(error.status,'Order support',`<h1>Order support</h1>
   <p role="alert">${h(error.message)}</p><a href="${ordersPath}/${support[1]}/support">Back to order support</a>`);
  if(cancel&&[403,409,413,415,422].includes(error.status))return reply(error.status,'Cancellation request',`<h1>Cancellation request</h1>
   <p role="alert">${h(error.message)}</p><a href="${ordersPath}/${cancel[1]}">Back to order and conditions</a>`);
  throw error;
 }
}

