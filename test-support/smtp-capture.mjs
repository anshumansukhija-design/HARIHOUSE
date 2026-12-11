import {createServer} from 'node:net';
import {createInterface} from 'node:readline';

// Test-only SMTP capture: no mail store, DNS, delivery or forwarding.
export async function openCapture(){
 const samples=[],commands=[];
 let rejectRecipient=false;
 const server=createServer(socket=>{
  let receiving=false,body=[];
  const lines=createInterface({input:socket,crlfDelay:Infinity});
  socket.on('error',()=>{});
  socket.write('220 local-test\r\n');
  lines.on('line',line=>{
   if(receiving){
    if(line==='.'){
     receiving=false;samples.push(body.join('\r\n'));socket.write('250 captured\r\n');
    }else body.push(line);
    return;
   }
   commands.push(line);
   if(line==='EHLO localhost')socket.write('250-local-test\r\n250 PIPELINING\r\n');
   else if(line==='MAIL FROM:<demo@harihouse.invalid>')socket.write('250 sender ok\r\n');
   else if(line==='RCPT TO:<inbox@harihouse.invalid>'&&!rejectRecipient)socket.write('250 recipient ok\r\n');
   else if(line==='DATA'){body=[];receiving=true;socket.write('354 sample data\r\n');}
   else if(line==='QUIT')socket.end('221 done\r\n');
   else socket.write('550 not allowed\r\n');
  });
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 return {port:server.address().port,samples,commands,
  rejectNextRecipient:()=>{rejectRecipient=true;},
  close:()=>new Promise(r=>server.close(r))};
}
