import {audit,digest,token,transaction} from './catalogue.mjs';

// Must run inside the same transaction as authorization and operator setup.
export function createLocalTicket(db,name,issuedBy){
  if(db.prepare('SELECT 1 FROM staff_access WHERE actor=? AND disabled=1').get(name))throw Error('Staff access is disabled.');
  const secret=token();
  db.prepare('DELETE FROM tickets WHERE actor=? OR expires<=?').run(name,Date.now());
  db.prepare('INSERT INTO tickets VALUES(?,?,?)').run(digest(secret),name,Date.now()+300000);
  audit(db,issuedBy,'local-ticket',name,0);
  return secret;
}

// Local database custody is the trust boundary for provisioning dev operators.
export function issueTicket(db, name, role) {
  if(!/^[a-z][a-z0-9-]{0,31}$/.test(name)||!['owner','staff'].includes(role))throw Error('Invalid operator name or role.');
  return transaction(db,()=>{
    const existing=db.prepare('SELECT role FROM operators WHERE name=?').get(name);
    if(existing && existing.role!==role)throw Error('Role mismatch.');
    if(!existing){
      const owner=db.prepare("SELECT name FROM operators WHERE role='owner'").get();
      if((!owner && role!=='owner')||(owner && role==='owner'))throw Error('Create exactly one first owner.');
      db.prepare('INSERT INTO operators VALUES(?,?)').run(name,role);
      audit(db,name,'local-provision',name,0);
    }
    return createLocalTicket(db,name,name);
  });
}
