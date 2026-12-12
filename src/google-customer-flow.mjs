import {createHash,createHmac} from 'node:crypto';
import {fail} from './catalogue.mjs';
import {publicOrigin} from './sitemap.mjs';
import {startCustomerIdentity,readCustomerIdentityIntent,finishVerifiedCustomerIdentity} from './customer-identities.mjs';

const clientIdPattern=/^[a-z0-9-]{5,120}\.apps\.googleusercontent\.com$/i;
const authorizationEndpoint='https://accounts.google.com/o/oauth2/v2/auth';
const callbackPath='/auth/google/callback';
const denied=()=>fail(401,'Google sign-in could not be verified. Start again.');

// Server-side transport only. The caller must supply an official Google OAuth2Client
// configured for this client ID, and bind the flow to a server-owned browser context.
// This builder does not expose endpoints, create sessions, or contact Google on import.
export function googleCustomerFlow(db,{clientId,origin,verifierKey,client},now=Date.now){
 const canonical=publicOrigin(origin);
 if(typeof clientId!=='string'||!clientIdPattern.test(clientId)||!canonical||
    !(verifierKey instanceof Uint8Array)||verifierKey.byteLength!==32||typeof client?.getToken!=='function'||
    typeof client?.verifyIdToken!=='function')
  throw fail(503,'Google sign-in is not configured.');
 const key=Buffer.from(verifierKey),redirect=canonical+callbackPath;
 const verifier=(state,binding)=>createHmac('sha256',key)
  .update('hari-google-pkce-v1:'+state+':'+binding).digest('base64url');
 const challenge=(state,binding)=>createHash('sha256').update(verifier(state,binding)).digest('base64url');

 return Object.freeze({
  start({binding,purpose,session=null}){
   const {state,nonce}=startCustomerIdentity(db,{provider:'google',purpose,binding,session},now());
   const url=new URL(authorizationEndpoint);
   url.search=new URLSearchParams({
    client_id:clientId,redirect_uri:redirect,response_type:'code',scope:'openid',
    state,nonce,code_challenge:challenge(state,binding),code_challenge_method:'S256',
   });
   return {authorizationUrl:url.href};
  },
  async finish({binding,state,code,session=null,readSession=()=>session}){
   if(typeof code!=='string'||code.length>2048||!/^[!-~]+$/.test(code))throw denied();
   // Check state and browser binding before using any provider resources. Success
   // rechecks stored state and consumes it in the same transaction as account changes.
   readCustomerIdentityIntent(db,{state,binding,provider:'google',session:readSession()},now());
   let claims;
   try{
    const result=await client.getToken({code,codeVerifier:verifier(state,binding),redirect_uri:redirect,client_id:clientId});
    const idToken=result?.tokens?.id_token;
    if(typeof idToken!=='string'||!idToken||idToken.length>16384)throw denied();
    const ticket=await client.verifyIdToken({idToken,audience:clientId});
    claims=ticket?.getPayload();
   }catch{throw denied();}
   if(!claims||claims.aud!==clientId||(claims.azp!==undefined&&claims.azp!==clientId))throw denied();
   return finishVerifiedCustomerIdentity(db,{state,binding,session:readSession(),assertion:{
    verified:true,provider:'google',issuer:claims.iss,subject:claims.sub,nonce:claims.nonce,
   }},now());
  },
 });
}

