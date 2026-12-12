import {escapeHtml as h} from '../public/html.mjs';
import {readPreviewCart} from './account-cart.mjs';

export const previewCartPath='/auth/customer/cart';
const maxResults=20;
const money=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'});
const format=n=>money.format(n/100);

export function previewCartPage(db,session,query='',problem=''){
 const term=(query??'').trim().slice(0,80);
 const cart=readPreviewCart(db,session.accountId);
 const rows=db.prepare(`SELECT id,name,price_minor FROM public_variants WHERE instr(lower(name),lower(?))>0 OR instr(id,lower(?))>0
  ORDER BY position,id LIMIT ?`).all(term,term,maxResults+1);
 const current=new Map(cart.items.map(i=>[i.id,i.quantity]));
 const subtotal=cart.items.reduce((sum,row)=>sum+(row.product?.priceMinor??0)*row.quantity,0);
 const fields=`<input type="hidden" name="csrf" value="${h(session.csrf)}"><input type="hidden" name="revision" value="${cart.revision}">
  <input type="hidden" name="q" value="${h(term)}">`;
 function quantityForm(id,name,value,{withdrawn=false}={}){
  return `<form action="${previewCartPath}" method="post">${fields}<input type="hidden" name="id" value="${h(id)}">
   ${withdrawn?`<input type="hidden" name="quantity" value="0"><button>Remove ${h(name)}</button>`:
     `<label>Quantity for ${h(name)}<input name="quantity" type="number" min="0" max="99" required value="${value}"></label>
     <button>Update ${h(name)}</button>`}</form>`;
 }
 const page=`<a href="/auth/customer">Back to sign-in preview</a><h1>Private cart preview</h1>
 <p>Items follow your signed-in preview account, not this device. This cart does not reserve stock or place real orders. Use quantity zero to remove a listed item.</p>
 ${problem?`<p role="alert">${h(problem)}</p>`:''}
 <section aria-labelledby="cart-items"><h2 id="cart-items">Items in your cart</h2>
 ${cart.items.length?`<ul class="summary-lines">${cart.items.map(row=>{
  const name=row.product?.name??'withdrawn item '+row.id;
  return `<li><div><strong>${h(name)}</strong> · ${row.quantity} ${row.product?' · '+format(row.product.priceMinor)+' each':' · No longer listed'}
   ${quantityForm(row.id,name,row.quantity,{withdrawn:!row.product})}</div></li>`;
 }).join('')}</ul><p><strong>Listed item subtotal:</strong> ${format(subtotal)}</p>`:'<p>Your preview cart is empty.</p>'}</section>
 ${cart.items.length?'<p><a class="pill" href="/auth/customer/checkout">Open test checkout</a></p>':''}
 <section aria-labelledby="cart-browse"><h2 id="cart-browse">Add a demo product</h2>
 <form action="${previewCartPath}" method="get"><label>Search by product name or SKU<input name="q" maxlength="80" value="${h(term)}"></label><button>Search products</button></form>
 ${rows.length?`<ul class="summary-lines">${rows.slice(0,maxResults).map(row=>`<li><div><strong>${h(row.name)}</strong> · ${format(row.price_minor)}
  ${current.has(row.id)?'<p>Already in your cart. Change its quantity above.</p>':`<form action="${previewCartPath}" method="post">${fields}
  <input type="hidden" name="id" value="${h(row.id)}"><input type="hidden" name="quantity" value="1">
  <button>Add ${h(row.name)}</button></form>`}</div></li>`).join('')}</ul>`:'<p>No products match your search.</p>'}
 ${rows.length>maxResults?'<p>Showing the first 20 products. Search for a specific name or SKU to narrow the list.</p>':''}</section>`;
 return cartShell(page);
}

export function cartShell(body){
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <title>Private cart preview | Hari House</title><link rel="stylesheet" href="/shop.css"></head><body class="order-summary preview-cart"><main class="wrap admin">${body}</main></body></html>`;
}

