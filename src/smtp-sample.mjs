import {createConnection} from 'node:net';
import {createInterface} from 'node:readline';
import {randomUUID} from 'node:crypto';

export const sampleSender='demo@harihouse.invalid';
export const sampleRecipient='inbox@harihouse.invalid';

export function smtpPort(raw=process.env.HARI_SMTP_TEST_PORT){
 if(raw===undefined||raw===null||raw==='')return null;
 const value=String(raw);
 if(!/^\d{4,5}$/.test(value))return null;
 const port=Number(value);
 return port>=1024&&port<=65535?port:null;
}

function mimeSubject(value){
 const words=[];let chunk='';
 for(const ch of value){
  if(Buffer.byteLength(chunk+ch)>36){
   words.push('=?UTF-8?B?'+Buffer.from(chunk).toString('base64')+'?=');
   chunk='';
  }
  chunk+=ch;
 }
 if(chunk)words.push('=?UTF-8?B?'+Buffer.from(chunk).toString('base64')+'?=');
 return words.join('\r\n ');
}

export async function sendLocalSample(port,message){
 if(smtpPort(port)===null)throw Error('Loopback SMTP capture is not configured.');
 // The host and both envelope addresses are intentionally not operator inputs.
 const socket=createConnection({host:'127.0.0.1',port});
 const input=createInterface({input:socket,crlfDelay:Infinity});
 const lines=input[Symbol.asyncIterator]();
 const timer=setTimeout(()=>socket.destroy(new Error('SMTP test timed out.')),6000);
 let socketError;
 socket.on('error',error=>{socketError=error;});
 async function reply(expected){
  for(let i=0;i<25;i++){
   const part=await lines.next();
   if(part.done||socketError)throw Error('SMTP capture closed the connection.');
   const text=part.value;
   if(text.length>512||!new RegExp('^'+expected+'[- ]').test(text))throw Error('SMTP capture did not accept the test.');
   if(text[3]===' ')return;
  }
  throw Error('SMTP capture reply was too long.');
 }
 async function command(value,expected){
  socket.write(value+'\r\n');
  await reply(expected);
 }
 try{
  await reply(220);
  await command('EHLO localhost',250);
  await command('MAIL FROM:<'+sampleSender+'>',250);
  await command('RCPT TO:<'+sampleRecipient+'>',250);
  await command('DATA',354);
  const encoded=Buffer.from(message.body,'utf8').toString('base64').match(/.{1,76}/g)?.join('\r\n')??'';
  const data=[
   'From: Hari House Demo <'+sampleSender+'>','To: '+sampleRecipient,'Subject: '+mimeSubject('[DEMO] '+message.subject),
   'Date: '+new Date().toUTCString(),'Message-ID: <'+randomUUID()+'@harihouse.invalid>','MIME-Version: 1.0',
   'Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',encoded,'.'
  ].join('\r\n');
  await command(data,250);
  socket.end('QUIT\r\n',()=>socket.destroy());
 }finally{
  clearTimeout(timer);
  input.close();
  if(!socket.writableEnded)socket.destroy();
 }
}
