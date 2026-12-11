import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../src/server.mjs';
import {recordMovement,stockLabel} from '../src/inventory.mjs';
import {issueTicket} from '../src/access.mjs';

test('stock movements preserve catalogue revisions and reconcile from an unknown opening balance',t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());
  issueTicket(db,'sample-owner','owner');
  const user={name:'sample-owner',role:'owner'};
  const record=(kind,units,revision,extra={})=>recordMovement(db,user,'pot',
    new URLSearchParams({kind,units,revision,reason:'Synthetic count',...extra}));
  const listing=()=>db.prepare("SELECT version FROM listings WHERE id='pot'").get().version;
  const original=listing();
  assert.equal(stockLabel(null),'Untracked');
  assert.throws(()=>record('receipt',4,0),{status:422});
  record('opening',0,0);
  assert.equal(stockLabel(0),'Zero recorded');
  record('receipt',6,1,{batch:'DEMO-01'});
  assert.throws(()=>record('receipt',6,1),{status:409});
  for(const [kind,units,extra] of [['adjustment',-7,{}],['adjustment',0,{}],['receipt',-1,{}],['receipt','1.5',{}],['receipt',1,{reason:' '}],['adjustment',2,{batch:'INVALID'}]]){
    assert.throws(()=>record(kind,units,2,extra),{status:422});
  }
  record('adjustment',-2,2);
  const rows=db.prepare('SELECT * FROM stock_movements ORDER BY revision').all();
  assert.deepEqual(rows.map(row=>row.balance),[0,6,4]);
  assert.equal(rows.reduce((total,row)=>total+row.delta,0),4);
  assert.equal(rows[1].batch,'DEMO-01');
  assert.ok(rows.every(row=>row.actor===user.name&&row.at&&row.reason));
  assert.equal(stockLabel(rows.at(-1).balance),'Low stock');
  assert.equal(listing(),original);
});
