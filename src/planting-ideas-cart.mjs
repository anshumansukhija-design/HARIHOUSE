import {escapeHtml as h} from '../public/html.mjs';
import {ideasAcrossSpots,validIdeaSku} from '../public/tree-plan-store.mjs';
import {MAX_PRODUCTS,MAX_QUANTITY} from '../public/cart-limits.mjs';
import {readAccountPlanSpots} from './account-planting-plan.mjs';
import {applyAccountCartBatch,readAccountCart} from './account-cart.mjs';
import {availableStock} from './reservations.mjs';
import {readShopperForm,requireShopper,requireShopperWrite} from './shopper-data.mjs';
import {fail,transaction} from './catalogue.mjs';
import {makeReview,readReview} from './stock-review.mjs';

export const plantingIdeasCartPath='/account/planting-plan/cart';
const scope='planting-ideas-cart';
const hidden=(name,value)=>`<input type="hidden" name="${h(name)}" value="${h(value)}">`;
const money=n=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(n/100);
const editLink=`<a href="${plantingIdeasCartPath}">Choose quantities again</a>`;
const back='<p><a href="/tree-plan">Back to my planting plan</a> · <a href="/#cart">Open my cart</a></p>';
const ideasFor=(db,shopper)=>ideasAcrossSpots(readAccountPlanSpots(db,shopper.id));

function selectionPage(db,shopper){
 const ideas=ideasFor(db,shopper);
 if(!ideas.length)return back+'<p>You haven’t saved product ideas to your planting spots yet.</p>';
 const lookup=db.prepare('SELECT name,price_minor AS price FROM public_variants WHERE id=?');
 const options=ideas.map(({sku,spots})=>{
  const product=lookup.get(sku);
  const where=spots.map(spot=>h(spot.label)).join(', ');
  return product?`<li><label>${h(product.name)} · ${money(product.price)} each
   <input name="qty:${h(sku)}" type="number" min="1" max="${MAX_QUANTITY}" inputmode="numeric" step="1"></label><p>Saved for: ${where}</p></li>`:
   `<li>No longer listed (${h(sku)}). Saved for: ${where}</li>`;
 });
 return back+`<p>Enter how many units you want to add for each idea. Leave the rest blank. Saving the same idea at several spots does not set a quantity.</p>
 <form method="post" action="${plantingIdeasCartPath}">${hidden('csrf',shopper.csrf)}
 <ul>${options.join('')}</ul><button class="pill" name="action" value="review">Review selected ideas</button></form>`;
}
function selections(form){
 const result=[];
 for(const [field,raw] of form){
  if(!field.startsWith('qty:')||raw==='')continue;
  const id=field.slice(4);
  if(!validIdeaSku(id)||!/^[1-9][0-9]?$/.test(raw))throw fail(422,'Enter whole quantities from 1 to 99, or leave them blank.');
  result.push({id,add:Number(raw)});
 }
 return result;
}
function resolve(db,shopper,choices,now){
 if(!choices.length||choices.length>MAX_PRODUCTS||new Set(choices.map(r=>r.id)).size!==choices.length)
  throw fail(422,'Choose 1 to '+MAX_PRODUCTS+' different product ideas.');
 const owned=new Set(ideasFor(db,shopper).map(r=>r.sku));
 const cart=readAccountCart(db,shopper.id),bySku=new Map(cart.items.map(item=>[item.id,item.quantity]));
 const lookup=db.prepare('SELECT name,price_minor AS price FROM public_variants WHERE id=?');
 if(cart.items.length+choices.filter(r=>!bySku.has(r.id)).length>MAX_PRODUCTS)
  throw fail(422,'The cart can hold up to '+MAX_PRODUCTS+' different products.');
 const rows=choices.map(({id,add})=>{
  const product=owned.has(id)&&lookup.get(id);
  if(!product)throw fail(409,'A selected idea was removed or is no longer listed. No items were added.');
  const previous=bySku.get(id)??0,quantity=previous+add,stock=availableStock(db,id,now);
  if(quantity>MAX_QUANTITY)throw fail(422,'Check the total quantity for '+product.name+'. A cart can hold up to 99 units of one product.');
  if(stock!==null&&quantity>stock)throw fail(409,'The requested quantity for '+product.name+' is not available in demo stock. No items were added.');
  return {id,add,previous,quantity,...product};
 });
 return {revision:cart.revision,rows};
}
function reviewedPage(db,shopper,form,now){
 const {revision,rows}=resolve(db,shopper,selections(form),now);
 const proof=makeReview(shopper,scope,{profile:shopper.id,revision,rows},now);
 const subtotal=rows.reduce((sum,r)=>sum+r.add*r.price,0);
 return back+`<p>Nothing has been added. Confirm the quantities below. This won’t reserve stock or place an order.</p>
 <ul>${rows.map(r=>`<li><strong>${h(r.name)}</strong> · ${money(r.price)} each · In cart: ${r.previous} · Add: ${r.add} · New quantity: ${r.quantity}</li>`).join('')}</ul>
 <p><strong>Items being added: ${money(subtotal)}</strong> before any delivery charges or discounts.</p>
 <form method="post" action="${plantingIdeasCartPath}">${hidden('csrf',shopper.csrf)}${hidden('review',proof)}
 <button class="pill" name="action" value="confirm">Add reviewed items to my cart</button></form><p>${editLink}</p>`;
}
function confirmReview(db,shopper,form,now){
 let reviewed;
 try{reviewed=readReview(shopper,scope,form.get('review'),now);}
 catch(error){if(error.status!==409)throw error;throw fail(409,'Reopen and review the planting ideas before adding them to your cart.');}
 if(reviewed.profile!==shopper.id)throw fail(409,'Reopen this review in your own account.');
 return transaction(db,()=>{
  if(readAccountCart(db,shopper.id).revision!==reviewed.revision)
   throw fail(409,'Your cart changed after the review. No items were added.');
  const {rows}=resolve(db,shopper,reviewed.rows,now);
  if(rows.some((r,i)=>r.price!==reviewed.rows[i].price||r.name!==reviewed.rows[i].name))
   throw fail(409,'A selected product changed after the review. No items were added.');
  applyAccountCartBatch(db,shopper.id,reviewed.revision,rows,now);
  return back+`<p><strong>Added ${rows.reduce((sum,r)=>sum+r.add,0)} unit(s) to your cart.</strong> Your planting ideas are still saved. No stock was reserved and no order was placed.</p>`;
 });
}
export async function plantingIdeasCart(db,req,res,headers,now,enabled){
 const reply=(status,html)=>res.writeHead(status,{...headers,'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store',
   'X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer',...(status===405?{Allow:'GET, POST'}:{})})
  .end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Choose planting ideas for my cart | Hari House</title><link rel="stylesheet" href="/shop.css"></head>
  <body><main class="wrap help-page planting-plan"><h1>Choose planting ideas for my cart</h1>${html}</main></body></html>`);
 try{
  if(!['GET','POST'].includes(req.method))throw fail(405,'Open the form from your planting plan.');
  if(req.headers['sec-fetch-site']==='cross-site')throw fail(403,'Open your planting plan on Hari House first.');
  const shopper=requireShopper(db,req,now,enabled);
  if(req.method==='GET')return reply(200,selectionPage(db,shopper));
  const form=await readShopperForm(req,8192,'Open the form from your planting plan.');
  const currentShopper=requireShopper(db,req,now,enabled);
  requireShopperWrite(req,currentShopper,form.get('csrf'));
  const action=form.get('action');
  if(action==='review')return reply(200,reviewedPage(db,currentShopper,form,now()));
  if(action==='confirm')return reply(200,confirmReview(db,currentShopper,form,now()));
  throw fail(422,'Choose Review before adding items.');
 }catch(error){
  if(!error.status)throw error;
  return reply(error.status,`<p>${h(error.message)}</p><p>${error.status===401?'<a href="/account">Sign in</a>':editLink} · <a href="/tree-plan">Back to my planting plan</a></p>`);
 }
}
