import {openDatabase} from './server.mjs';
import {issueTicket} from './access.mjs';

if(!process.stdout.isTTY)throw Error('Use an interactive local terminal for dev access.');
const [role,name]=process.argv.slice(2);
const db=openDatabase();
try {
  console.log('Single-use local sign-in code (5 minutes):',issueTicket(db,name,role));
} finally { db.close(); }
