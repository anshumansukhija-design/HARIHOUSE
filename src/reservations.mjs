import {transaction,fail} from './catalogue.mjs';

export const HOLD_MS=5*60*1000;

export function migrateReservations(db){
  db.exec(`
    CREATE TABLE IF NOT EXISTS demo_holds (
      request_key TEXT PRIMARY KEY,
      cart_json TEXT NOT NULL,
      lines_json TEXT NOT NULL,
      subtotal_minor INTEGER NOT NULL CHECK(subtotal_minor>=0),
      expires_ms INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('held','released','expired','consumed'))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS demo_hold_lines (
      request_key TEXT NOT NULL REFERENCES demo_holds(request_key),
      sku TEXT NOT NULL REFERENCES products(id),
      units INTEGER NOT NULL CHECK(units BETWEEN 1 AND 99),
      PRIMARY KEY(request_key,sku)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS demo_hold_lines_sku ON demo_hold_lines(sku,request_key);
    CREATE TABLE IF NOT EXISTS demo_stock_consumptions (
      order_id TEXT NOT NULL REFERENCES orders(id),
      sku TEXT NOT NULL REFERENCES products(id),
      stock_revision INTEGER NOT NULL,
      units INTEGER NOT NULL CHECK(units BETWEEN 1 AND 99),
      at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(order_id,sku),
      FOREIGN KEY(sku,stock_revision) REFERENCES stock_movements(sku,revision)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS demo_consumptions_sku_revision ON demo_stock_consumptions(sku,stock_revision);
  `);
}

export function reservedUnits(db,sku,now){
  return db.prepare(`SELECT coalesce(sum(l.units),0) AS units
    FROM demo_hold_lines l JOIN demo_holds h USING(request_key)
    WHERE l.sku=? AND h.status='held' AND h.expires_ms>?`).get(sku,now).units;
}

export function physicalStock(db,sku){
  return db.prepare(`SELECT m.revision,
    m.balance-(SELECT coalesce(sum(c.units),0) FROM demo_stock_consumptions c WHERE c.sku=m.sku AND c.stock_revision=m.revision) AS balance,
    (SELECT count(*) FROM demo_stock_consumptions c WHERE c.sku=m.sku AND c.stock_revision=m.revision) AS checks
    FROM stock_movements m WHERE m.sku=? ORDER BY m.revision DESC LIMIT 1`).get(sku);
}

export function availableStock(db,sku,now){
  const row=physicalStock(db,sku);
  return row?Math.max(0,row.balance-reservedUnits(db,sku,now)):null;
}

export function reservationByKey(db,key){
  return db.prepare('SELECT * FROM demo_holds WHERE request_key=?').get(key);
}

function sameCart(hold,cart){
  if(hold.cart_json!==cart)throw fail(409,'That retry key belongs to a different cart.');
}

export function expireReservations(db,now){
  db.prepare("UPDATE demo_holds SET status='expired' WHERE status='held' AND expires_ms<=?").run(now);
}

function quote(h){
  return {subtotalMinor:h.subtotal_minor,currency:'INR',expiresAt:h.expires_ms,demo:true};
}

export function holdBasket(db,key,cart,linesForCart,now,deliveryForCart){
 return transaction(db,()=>holdBasketInTransaction(db,key,cart,linesForCart,now,deliveryForCart));
}
export function holdBasketInTransaction(db,key,cart,linesForCart,now,deliveryForCart){
  const withDelivery=(hold,delivery)=>delivery?{...quote(hold),shippingMinor:delivery.shippingMinor,totalMinor:delivery.totalMinor,pin:delivery.pin,...(delivery.paymentDemo?{paymentDemo:delivery.paymentDemo}:{}),...(delivery.coupon?{couponCode:delivery.coupon.code,discountMinor:delivery.coupon.discountMinor}:{})}:quote(hold);
    expireReservations(db,now);
    if(db.prepare('SELECT 1 FROM orders WHERE request_key=?').get(key))throw fail(409,'That retry key already has a saved demo order.');
    const existing=reservationByKey(db,key);
    if(existing){
      sameCart(existing,cart);
      if(existing.status!=='held')throw fail(410,'This review is no longer active. Start a new review.');
      const saved=db.prepare('SELECT quote_json FROM demo_hold_delivery WHERE request_key=?').get(key);
      const delivery=saved?JSON.parse(saved.quote_json):null;
      if(deliveryForCart&&(!delivery||delivery.pin!==deliveryForCart.pin||(delivery.coupon?.code??null)!==deliveryForCart.coupon))throw fail(409,'That retry key belongs to a different delivery review.');
      if((delivery?.paymentDemo??'none')!==(deliveryForCart?.choice??'none'))
        throw fail(409,'That retry key belongs to a different demo payment choice.');
      return {status:200,value:withDelivery(existing,delivery)};
    }
    const lines=linesForCart();
    const delivery=deliveryForCart?.quote();
    if(delivery&&!delivery.allEligible)throw fail(409,'Some items cannot ship to this test PIN. Check delivery and edit the basket before confirming.');
    for(const l of lines){
      const available=availableStock(db,l.id,now);
      if(available!==null&&available<l.quantity)throw fail(409,'Not enough sample stock for '+l.name+'. Adjust your cart and try again.');
    }
    const subtotalMinor=lines.reduce((sum,line)=>sum+line.unitMinor*line.quantity,0);
    const expiresAt=now+HOLD_MS;
    db.prepare("INSERT INTO demo_holds VALUES(?,?,?,?,?,'held')").run(key,cart,JSON.stringify(lines),subtotalMinor,expiresAt);
    const add=db.prepare('INSERT INTO demo_hold_lines VALUES(?,?,?)');
    for(const l of lines)add.run(key,l.id,l.quantity);
    if(delivery)db.prepare('INSERT INTO demo_hold_delivery VALUES(?,?)').run(key,JSON.stringify(delivery));
    return {status:201,value:withDelivery({subtotal_minor:subtotalMinor,expires_ms:expiresAt},delivery)};
}

export function releaseBasket(db,key,now){
  return transaction(db,()=>{
    expireReservations(db,now);
    db.prepare("UPDATE demo_holds SET status='released' WHERE request_key=? AND status='held'").run(key);
  });
}

export function validateAndConsume(db,key,cart,lines,now,orderId){
  const hold=reservationByKey(db,key);
  if(hold){
    sameCart(hold,cart);
    if(hold.status!=='held'||hold.expires_ms<=now)throw fail(410,'Your stock hold expired or was released. Review your cart again.');
    if(hold.lines_json!==JSON.stringify(lines))throw fail(409,'A product or price changed. Release this hold and review your cart again.');
  }
  for(const l of lines){
    const row=physicalStock(db,l.id);
    if(!row)continue;
    if(!hold)throw fail(409,'Review your cart to reserve sample stock before confirming.');
    // All holds count against physical stock; this confirms the caller's own held quantity.
    if(row.balance<reservedUnits(db,l.id,now))throw fail(409,'Sample stock changed. Review your cart again.');
    db.prepare('INSERT INTO demo_stock_consumptions(order_id,sku,stock_revision,units) VALUES(?,?,?,?)')
      .run(orderId,l.id,row.revision,l.quantity);
  }
  if(hold)db.prepare("UPDATE demo_holds SET status='consumed' WHERE request_key=?").run(key);
}
