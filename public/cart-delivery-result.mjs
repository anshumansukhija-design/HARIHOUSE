import {escapeHtml as h} from './html.mjs';

const money=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:0,maximumFractionDigits:2});
export function cartDeliveryResult(result,pin,items){
 if(result?.pin!==pin||result.demo!==true||typeof result.allEligible!=='boolean'||
   !Array.isArray(result.lines)||result.lines.length!==items.length||!items.length||
   !Number.isSafeInteger(result.shippingMinor)||result.shippingMinor<0)throw Error('Could not read the demo delivery result.');
 const responses=new Map(result.lines.map(line=>[line?.id,line]));
 const blocked=[];
 for(const item of items){
  const line=responses.get(item.id);
  if(!line||line.quantity!==item.quantity||typeof line.eligible!=='boolean')throw Error('Could not read the demo delivery result.');
  if(!line.eligible)blocked.push([item.product?.name??item.id,line.quantity,
    typeof line.reason==='string'&&line.reason?line.reason:'Not eligible for this test PIN.']);
 }
 if(result.allEligible!==!blocked.length)throw Error('Could not read the demo delivery result.');
 if(result.allEligible)return '<p>Estimated demo delivery: '+h(money.format(result.shippingMinor/100))+'. No stock reserved.</p>';
 return '<p><strong>This basket can’t ship to test PIN '+h(pin)+'.</strong></p><ul>'+
  blocked.map(([name,qty,reason])=>'<li><strong>'+h(name)+'</strong> (×'+h(qty)+'): '+h(reason)+'</li>').join('')+
  '</ul><p>Change the test PIN or adjust the listed items, then check again. Your cart is unchanged and no stock was reserved.</p>';
}
