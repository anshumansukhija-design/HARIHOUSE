import {linkedCustomerMethods} from './customer-identities.mjs';
import {phonePreviewFlow} from './phone-preview-auth.mjs';
import {readPreviewCheckout,reviewPreviewCheckout,confirmPreviewCheckout,readPreviewReceipt} from './preview-checkout.mjs';
import {previewCheckoutPath,previewReceiptPath,previewCheckoutPage,previewReceiptPage} from './customer-preview-checkout.mjs';
import {changePreviewCart} from './account-cart.mjs';
import {previewCartPath,previewCartPage,cartShell} from './customer-preview-cart.mjs';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {digest,fail} from './catalogue.mjs';
import {escapeHtml as h} from '../public/html.mjs';
import {publicOrigin} from './sitemap.mjs';
import {googleCustomerSessionFlow,readLiveCustomerSession,signOutLiveCustomer,acceptVerifiedCustomerSession} from './customer-sessions.mjs';

const routes=new Map([
 [previewCheckoutPath,'GET, POST'],[previewReceiptPath,'GET'],[previewCartPath,'GET, POST'],['/auth/customer','GET'],['/auth/google/start','POST'],['/auth/google/callback','GET'],['/auth/customer/signout','POST'],
]);
const phoneStart='/auth/phone/start',phoneCode='/auth/phone/code';
const account='/auth/customer',attemptName='__Host-hari-phone-attempt',bindingName='__Host-hari-auth-flow',opaque=/^[a-f0-9]{64}$/;
const bindingCookie=(value,age)=>bindingName+'='+value+'; Path=/; Max-Age='+age+'; Secure; HttpOnly; SameSite=Lax';
const attemptCookie=(value,age)=>attemptName+'='+value+'; Path=/; Max-Age='+age+'; Secure; HttpOnly; SameSite=Lax';
const csrfFor=binding=>digest('hari-google-start-form:'+binding);
const sameToken=(a,b)=>typeof a==='string'&&opaque.test(a)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
function getOpaqueCookie(header,name=bindingName){
 if(typeof header!=='string')return null;
 const matching=header.split(';').map(x=>x.trim()).filter(x=>x.startsWith(name+'='));
 const value=matching.length===1?matching[0].slice(name.length+1):null;
 return opaque.test(value??'')?value:null;
}
async function form(req){
 if((req.headers['content-type']??'').split(';',1)[0]!=='application/x-www-form-urlencoded')
  throw fail(415,'Use the sign-in form.');
 const chunks=[];let size=0;
 for await(const chunk of req){
  size+=chunk.length;if(size>2048)throw fail(413,'The sign-in form is too large.');
  chunks.push(chunk);
 }
 return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}
const single=(params,key)=>params.getAll(key).length===1?params.get(key):null;

const messages=new Map([
 ['failed','Google sign-in did not finish. Try again from this page.'],
 ['cancelled','Google sign-in was cancelled.'],
 ['phone-not-registered','No customer account is linked to that test phone identity. Register first.'],
 ['linked','Sign-in method linked. Both methods now open the same customer account.'],
 ['identity-unavailable','This sign-in method could not be linked. Existing accounts and carts were not changed.'],
 ['not-registered','No customer account is linked to that Google login. You can register here.'],
]);
function signInMethods(methods,binding,phoneEnabled,fresh){
 const csrf=`<input type="hidden" name="csrf" value="${csrfFor(binding)}">`;
 return `<section><h2>Sign-in methods</h2><ul>${methods.map(method=>`<li>${method==='google'?'Google':'Phone test code'} · Linked</li>`).join('')}</ul>
 <p>Link another method to open this same cart and receipts. This does not merge separately registered accounts.</p>
 ${!fresh&&(!methods.includes('google')||phoneEnabled&&!methods.includes('phone'))?'<p>Sign out and sign back in before linking another method.</p>':''}
 ${fresh&&!methods.includes('google')?`<form action="/auth/google/start" method="post">${csrf}<button name="purpose" value="link">Link Google to this account</button></form>`:''}
 ${fresh&&phoneEnabled&&!methods.includes('phone')?`<form action="${phoneStart}" method="post">${csrf}
 <label>Sample phone number<input name="phone" inputmode="tel" required maxlength="13" placeholder="+910000000001" autocomplete="off"></label>
 <p>Use a synthetic test number only.</p><button name="purpose" value="link">Link a phone code to this account</button></form>`:''}</section>`;
}
function screen(session,binding,result,phoneEnabled,methods,fresh){
 const message=messages.get(result);
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <title>Customer sign-in preview | Hari House</title><link rel="stylesheet" href="/shop.css"></head><body>
 <main class="wrap admin"><a href="/">Back to Hari House</a><h1>Customer sign-in preview</h1>
 <p>This isolated sign-in setup does not connect to live orders, reservations or payments.</p>
 ${message?`<p role="status">${h(message)}</p>`:''}
 ${session?`<p><strong>Signed in to your customer account.</strong></p><p><a href="${previewCartPath}">Open preview cart</a> · <a href="${previewCheckoutPath}">Test checkout and receipts</a></p>
 <form action="/auth/customer/signout" method="post"><input type="hidden" name="csrf" value="${h(session.csrf)}"><button>Sign out</button></form>${signInMethods(methods,binding,phoneEnabled,fresh)}`:
 `<form action="/auth/google/start" method="post"><input type="hidden" name="csrf" value="${csrfFor(binding)}">
 <button name="purpose" value="sign-in">Sign in with Google</button>
 <button name="purpose" value="register">Create a customer account with Google</button></form>
 ${phoneEnabled?`<section><h2>Phone code preview</h2><p>Use a synthetic test number only. No SMS is sent by Hari House.</p>
 <form action="${phoneStart}" method="post"><input type="hidden" name="csrf" value="${csrfFor(binding)}">
 <label>Sample phone number<input name="phone" inputmode="tel" required maxlength="13" placeholder="+910000000001" autocomplete="off"></label>
 <button name="purpose" value="sign-in">Sign in with a test phone code</button>
 <button name="purpose" value="register">Register with a test phone code</button></form></section>`:''}`}</main></body></html>`;
}

function phoneCodePage(binding,status,message=''){
 return cartShell(`<a href="${account}">Back to customer sign-in</a><h1>Enter a test phone code</h1>
 <p>Use the code from your configured test provider. Codes expire after five minutes and resends require a 30-second wait. No real SMS was sent by Hari House.</p>
 ${message?`<p role="alert">${h(message)}</p>`:''}
 <p>Attempts left: ${status.attemptsRemaining}. Resends left: ${status.resendsRemaining}.</p>
 <form action="${phoneCode}" method="post"><input type="hidden" name="csrf" value="${csrfFor(binding)}">
 <label>Six-digit test code<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" required maxlength="6"></label>
 <button name="action" value="verify">Verify test code</button></form>
 ${status.resendsRemaining&&status.attemptsRemaining?`<form action="${phoneCode}" method="post">
 <input type="hidden" name="csrf" value="${csrfFor(binding)}"><button name="action" value="resend">Resend test code</button></form>`:''}`);
}

// Optional preview mount. Default createApp and the server CLI never enable it.
// There is no environment variable to turn this on and no test credentials shipped.
export function customerAuthHandler(db,options,now=Date.now){
 const origin=publicOrigin(options?.origin);
 if(!origin)throw fail(503,'An approved HTTPS origin is required for sign-in.');
 const {host}=new URL(origin),flow=googleCustomerSessionFlow(db,options,now);
 const phone=options.phone?phonePreviewFlow(db,options.phone,now):null;
 return async(req,res,path,baseHeaders)=>{
  const methods=routes.get(path)??(phone&&path===phoneStart?'POST':phone&&path===phoneCode?'GET, POST':null);
  if(!methods)return false;
  const headers={...baseHeaders,'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'};
  const reply=(status,text)=>res.writeHead(status,{...headers,'Content-Type':'text/plain; charset=utf-8'}).end(text);
  const html=(status,text)=>res.writeHead(status,{...headers,'Referrer-Policy':'same-origin','Content-Type':'text/html; charset=utf-8'}).end(text);
  const redirect=(to,cookies=[])=>res.writeHead(303,{...headers,Location:to,...(cookies.length?{'Set-Cookie':cookies}:{})}).end();
  if(req.socket.encrypted!==true||req.headers.host?.toLowerCase()!==host){reply(404,'Not found.');return true;}
  if(!methods.split(', ').includes(req.method)){
   res.setHeader('Allow',methods);reply(405,'Method not allowed.');return true;
  }
  if(req.method==='POST'&&req.headers.origin!==origin){reply(403,'Open the sign-in page first.');return true;}
  const query=new URL(req.url,origin).searchParams;
  const cookieHeader=req.headers.cookie,previous=getOpaqueCookie(cookieHeader);
  const currentSession=()=>readLiveCustomerSession(db,cookieHeader,now());
  try{
   if(path===account){
    const binding=previous??randomBytes(32).toString('hex'),session=currentSession();
    res.writeHead(200,{...headers,'Referrer-Policy':'same-origin','Content-Type':'text/html; charset=utf-8',
     'Set-Cookie':bindingCookie(binding,3600)})
     .end(screen(session,binding,single(query,'result'),Boolean(phone),
       session?linkedCustomerMethods(db,session.accountId):[],session&&now()-session.authenticatedAt<300_000));
   }else if(path===previewCartPath){
    const cartSession=()=>readLiveCustomerSession(db,cookieHeader,now());
    let shopper=cartSession();
    if(!shopper){html(401,cartShell('<h1>Sign in to view your cart</h1><a href="/auth/customer">Open customer sign-in</a>'));return true;}
    const term=single(query,'q');
    if(req.method==='GET')html(200,previewCartPage(db,shopper,term));
    else{
     const params=await form(req);
     shopper=cartSession();
     if(!shopper)throw fail(401,'This customer session has ended.');
     if(!sameToken(single(params,'csrf'),shopper.csrf))throw fail(403,'Reopen your cart before editing.');
     const number=key=>{const value=single(params,key);return /^(?:0|[1-9][0-9]{0,15})$/.test(value??'')?Number(value):null;};
     const search=(single(params,'q')??'').slice(0,80);
     try{
      changePreviewCart(db,shopper.accountId,{id:single(params,'id'),quantity:number('quantity'),revision:number('revision')},now());
      redirect(previewCartPath+(search?'?'+new URLSearchParams({q:search}):''));
     }catch(error){
      if([409,422].includes(error.status))html(error.status,previewCartPage(db,shopper,search,error.message));
      else throw error;
     }
    }
   }else if(path===previewCheckoutPath||path===previewReceiptPath){
    const current=()=>readLiveCustomerSession(db,cookieHeader,now());
    let shopper=current();
    if(!shopper){html(401,cartShell('<h1>Sign in to view test checkout</h1><a href="/auth/customer">Open customer sign-in</a>'));return true;}
    const render=(status=200,message='')=>html(status,previewCheckoutPage(shopper,readPreviewCheckout(db,shopper.accountId,now()),message));
    if(path===previewReceiptPath){
     const receipt=readPreviewReceipt(db,shopper.accountId,single(query,'id'));
     html(200,previewReceiptPage(receipt));
    }else if(req.method==='GET')render();
    else{
     const params=await form(req);
     shopper=current();
     if(!shopper)throw fail(401,'This customer session has ended.');
     if(!sameToken(single(params,'csrf'),shopper.csrf))throw fail(403,'Reopen test checkout before making changes.');
     const action=single(params,'action');
     try{
      if(action==='review'){
       const rawRevision=single(params,'revision');
       const revision=/^(?:0|[1-9][0-9]{0,15})$/.test(rawRevision??'')?Number(rawRevision):null;
       reviewPreviewCheckout(db,shopper.accountId,{pin:single(params,'pin'),revision},now());
       redirect(previewCheckoutPath);
      }else if(action==='confirm'){
       const receiptId=confirmPreviewCheckout(db,shopper.accountId,single(params,'review'),now());
       redirect(previewReceiptPath+'?'+new URLSearchParams({id:receiptId}));
      }else throw fail(422,'Choose review or confirm.');
     }catch(error){
      if([409,410,422].includes(error.status))render(error.status,error.message);
      else throw error;
     }
    }
   }else if(path===phoneStart){
    const params=await form(req);
    if(!previous||!sameToken(single(params,'csrf'),csrfFor(previous)))throw fail(403,'Open the sign-in page first.');
    const started=await phone.start({binding:previous,purpose:single(params,'purpose'),phone:single(params,'phone'),readSession:currentSession});
    redirect(phoneCode,[bindingCookie(previous,3600),attemptCookie(started.state,300)]);
   }else if(path===phoneCode){
    const state=getOpaqueCookie(cookieHeader,attemptName),binding=previous;
    if(!state||!binding){html(401,cartShell('<h1>Request a new test phone code</h1><a href="/auth/customer">Back to customer sign-in</a>'));return true;}
    const model={binding,state,readSession:currentSession};
    const render=(status=200,message='')=>html(status,phoneCodePage(binding,phone.status(model),message));
    if(req.method==='GET')render();
    else{
     const params=await form(req);
     if(!sameToken(single(params,'csrf'),csrfFor(binding)))throw fail(403,'Reopen the phone code page first.');
     try{
      const action=single(params,'action');
      if(action==='resend'){await phone.resend(model);redirect(phoneCode);}
      else if(action==='verify'){
       const outcome=await phone.verify({...model,code:single(params,'code')});
       const accepted=acceptVerifiedCustomerSession(db,outcome,cookieHeader,now());
       const cleared=attemptCookie('',0);
       if(accepted.setCookie)redirect(account,[accepted.setCookie,cleared]);
       else redirect(account+'?result='+(accepted.status==='not-registered'?'phone-not-registered':accepted.status),[cleared]);
      }else throw fail(422,'Choose verify or resend.');
     }catch(error){
      if([401,409,422,429,503].includes(error.status))render(error.status,error.message);
      else throw error;
     }
    }
   }else if(path==='/auth/google/start'){
    const params=await form(req),purpose=single(params,'purpose');
    if(!previous||!sameToken(single(params,'csrf'),csrfFor(previous)))throw fail(403,'Open the sign-in page first.');
    if(!['register','sign-in','link'].includes(purpose))throw fail(422,'Choose sign-in or registration.');
    redirect(flow.start({binding:previous,purpose,cookieHeader}).authorizationUrl,[bindingCookie(previous,3600)]);
   }else if(path==='/auth/google/callback'){
    if((req.url??'').length>4096||!previous){redirect(account+'?result=failed');return true;}
    if(query.has('error')){redirect(account+'?result=cancelled');return true;}
    const state=single(query,'state'),code=single(query,'code');
    const result=await flow.finish({binding:previous,state,code,cookieHeader});
    if(result.setCookie)redirect(account,[result.setCookie]);
    else redirect(account+'?result='+result.status);
   }else{
    const params=await form(req);
    const cleared=signOutLiveCustomer(db,{cookieHeader,csrf:single(params,'csrf'),requestOrigin:req.headers.origin,storeOrigin:origin,binding:previous},now());
    redirect(account,[cleared,bindingCookie('',0),...(phone?[attemptCookie('',0)]:[])]);
   }
  }catch(error){
   if(!error.status)throw error;
   if(path==='/auth/google/callback')redirect(account+'?result=failed');
   else reply(error.status,error.message);
  }
  return true;
 };
}

