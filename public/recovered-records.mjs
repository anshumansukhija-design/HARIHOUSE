const savedOrder=id=>'DEMO-'+id.slice(0,8).toUpperCase();
const word=value=>typeof value==='string'?value.slice(0,120):'Not recorded';
const money=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'});
const amount=minor=>Number.isSafeInteger(minor)?money.format(minor/100):'Not recorded';
const stateNames={placed:'Placed',packing:'Packing',packed:'Packed',dispatched:'Dispatched',delivered:'Delivered',cancelled:'Cancelled',
 open:'Open',in_review:'In review',resolved:'Resolved',pending:'Pending',approved:'Approved',rejected:'Declined'};
const state=value=>Object.hasOwn(stateNames,value)?stateNames[value]:'Not recorded';
const dateOrder=(a,b)=>String(b.at).localeCompare(String(a.at));
const searchable=(title,fields,extras=[])=>[title,...fields.map(([,v])=>v),...extras].join(' ').toLowerCase();
const entry=(title,fields,extras)=>({title,fields,search:searchable(title,fields,extras)});

export function recoveredRecords(doc){
 const data=doc.operations;
 const delivery=new Map(data.demo_order_delivery.map(r=>[r.order_id,r.shipping_minor]));
 const coupons=new Map(data.demo_coupon_uses.map(r=>[r.order_id,r.discount_minor]));
 const progress=new Map(data.order_progress.map(r=>[r.order_id,r.state]));
 const cancelled=new Set(data.demo_order_cancellations.map(r=>r.order_id));
 const lines=new Map();
 for(const line of data.order_items){
  if(!lines.has(line.order_id))lines.set(line.order_id,[]);
  lines.get(line.order_id).push(line);
 }
 const variants=new Map(doc.catalogue.workingVariants.map(r=>[r.id,r.name]));
 const balances=new Map(doc.catalogue.onHand.map(r=>[r.sku,r.units]));
 const returns=new Map(data.demo_return_reviews.map(r=>[r.case_id,r.state]));
 const orders=data.orders.toSorted((a,b)=>dateOrder({at:a.created_at},{at:b.created_at})).map(row=>{
  const items=lines.get(row.id)??[],shipping=delivery.get(row.id),discount=coupons.get(row.id)??0;
  const total=Number.isSafeInteger(shipping)?amount(row.subtotal_minor+shipping-discount):'Delivery quote not saved';
  return entry(savedOrder(row.id),[
   ['Fulfilment',state(cancelled.has(row.id)?'cancelled':progress.get(row.id)??'placed')],
   ['Placed (UTC)',word(row.created_at)],['Items subtotal',amount(row.subtotal_minor)],
   ['Delivery charge',amount(shipping)],['Discount',amount(discount)],['Original demo total',total],
   ['Ordered items',items.slice(0,12).map(r=>r.quantity+' × '+word(r.name)).join(', ')+(items.length>12?' …':'')]
  ],[row.id,...items.map(r=>r.product_id)]);
 });
 const balancesView=[...variants].map(([sku,name])=>entry(word(name),[
  ['SKU',sku],['Saved on-hand units',balances.get(sku)??'Untracked']
 ]));
 const movements=data.stock_movements.toSorted(dateOrder).map(row=>entry(word(variants.get(row.sku)),[
  ['SKU',row.sku],['Movement type',word(row.kind)],['Units changed',row.delta],
  ['Recorded balance at movement',row.balance],['Revision',row.revision],['Time (UTC)',word(row.at)]
 ]));
 const support=data.support_cases.toSorted((a,b)=>dateOrder({at:a.created_at},{at:b.created_at})).map(row=>entry(savedOrder(row.order_id),[
  ['Case reference',word(row.id)],['SKU',row.sku],['Reason',word(row.reason)],['Status',state(row.state)],
  ['Return review',returns.has(row.id)?state(returns.get(row.id)):'None'],['Opened (UTC)',word(row.created_at)]
 ],[row.order_id]));
 return {orders,balances:balancesView,movements,support};
}

const pageSize=8;
export function recoveredPage(records,query,wantedPage){
 const terms=query.trim().slice(0,100).toLowerCase().split(/\s+/).filter(Boolean);
 const hits=terms.length?records.filter(r=>terms.every(term=>r.search.includes(term))):records;
 const pages=Math.max(1,Math.ceil(hits.length/pageSize)),page=Math.max(1,Math.min(wantedPage,pages));
 return {rows:hits.slice((page-1)*pageSize,page*pageSize),count:hits.length,pages,page};
}

export function connectRecoveredRecords(panel){
 const view=panel.querySelector('select'),search=panel.querySelector('input'),list=panel.querySelector('[data-records]');
 const status=panel.querySelector('[role="status"]'),previous=panel.querySelector('[data-previous]'),next=panel.querySelector('[data-next]');
 let source=null,page=1;
 const cell=(tag,content)=>{const n=document.createElement(tag);n.textContent=String(content);return n;};
 function render(){
  if(!source)return;
  const result=recoveredPage(source[view.value],search.value,page);page=result.page;
  list.replaceChildren(...result.rows.map(row=>{
   const item=document.createElement('li'),details=document.createElement('dl');
   for(const [label,value] of row.fields)details.append(cell('dt',label),cell('dd',value));
   item.append(cell('h4',row.title),details);
   return item;
  }));
  status.textContent=result.count?result.count+' matching records. Page '+page+' of '+result.pages+'.':'No records match this view and search.';
  previous.disabled=page<=1;next.disabled=page>=result.pages;
 }
 const reset=()=>{page=1;render();};
 view.addEventListener('change',reset);search.addEventListener('input',reset);
 previous.addEventListener('click',()=>{page--;render();});
 next.addEventListener('click',()=>{page++;render();});
 return {
  clear(){source=null;panel.hidden=true;list.replaceChildren();status.textContent='';search.value='';view.value='orders';page=1;},
  show(records){source=records;panel.hidden=false;reset();}
 };
}
