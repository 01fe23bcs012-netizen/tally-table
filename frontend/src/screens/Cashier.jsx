import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, rupees } from '../api.js';

// ------------------------------------------------------------------
// Billing counter: pick an order, see the bill as it will print,
// create it, take payment, and print. Printing sends the paper up
// and off the screen, then opens the print dialog (80 mm receipt).
// ------------------------------------------------------------------

const money = (n) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const TYPE = { dine_in: 'Dine-in', takeaway: 'Takeaway', delivery: 'Delivery' };
const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function dateParts(dt) {
  if (!dt) return ['', ''];
  const d = new Date(dt.replace(' ', 'T'));
  return [d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
          d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })];
}

/** The printed bill. `draft` = preview before the bill exists. */
function Receipt({ data, draft, copy, className, onAnimationEnd, discountPct = 0 }) {
  const { restaurant: shop, order, lines, bill, payments = [], pendingApproval } = data;
  const rate = shop.taxRate;
  let subtotal, discount, tax, total;
  if (bill) ({ subtotal, discount, tax, total } = bill);
  else {
    const served = lines.filter((l) => l.status === 'served');
    subtotal = served.reduce((s, l) => s + l.qty * l.unit_price, 0);
    discount = Math.round(subtotal * discountPct) / 100;
    tax = Math.round((subtotal - discount) * rate * 100) / 100;
    total = subtotal - discount + tax;
  }
  const shown = bill ? lines : lines.filter((l) => l.status === 'served');
  const waiting = bill ? [] : lines.filter((l) => l.status !== 'served');
  const [day, time] = dateParts(bill ? bill.created_at : new Date().toISOString().slice(0, 19));
  const paid = payments[0];
  const title = draft ? 'DRAFT - NOT A BILL' : copy > 1 ? 'DUPLICATE COPY' : 'TAX INVOICE';

  return (
    <div className={`receipt ${className || ''}`} onAnimationEnd={onAnimationEnd}>
      <div className="c">
        <div className="shop">{shop.name}</div>
        {shop.address && <div className="small">{shop.address}</div>}
        {shop.phone && <div className="small">Ph: {shop.phone}</div>}
        {shop.gstin && <div className="small">GSTIN: {shop.gstin}</div>}
        <div className={`title ${draft || copy > 1 ? 'draft' : ''}`}>{title}</div>
      </div>
      <div className="rule" />
      <div className="kv"><span>Bill No: {bill ? bill.id : '—'}</span><span>{day}</span></div>
      <div className="kv"><span>Order: {order.id}</span><span>{time}</span></div>
      <div className="kv"><span>{order.table_label ? `Table ${order.table_label}` : TYPE[order.order_type]}</span><span>Capt: {order.captain.split(' ')[0]}</span></div>
      {bill && <div className="kv"><span>Cashier: {bill.cashier}</span></div>}
      <div className="rule" />
      <div className="kv" style={{ fontWeight: 600 }}><span>Item</span><span>Amount</span></div>
      {shown.map((l, i) => (
        <div key={i} className="line">
          <div>{l.name.replace(/^The /, '').replace(/ Pizza$/, '')} ({l.size})</div>
          <div className="kv"><span className="small">&nbsp;&nbsp;{l.qty} × {money(l.unit_price)}</span><span>{money(l.qty * l.unit_price)}</span></div>
        </div>))}
      <div className="rule" />
      <div className="kv"><span>Sub total</span><span>{money(subtotal)}</span></div>
      {discount > 0 && <div className="kv"><span>Discount</span><span>- {money(discount)}</span></div>}
      <div className="kv"><span>CGST @ {(rate * 50).toFixed(1)}%</span><span>{money(tax / 2)}</span></div>
      <div className="kv"><span>SGST @ {(rate * 50).toFixed(1)}%</span><span>{money(tax / 2)}</span></div>
      <div className="rule" />
      <div className="kv grand"><span>TOTAL</span><span>₹{money(total)}</span></div>
      <div className="small">Items: {shown.reduce((s, l) => s + l.qty, 0)}</div>
      {pendingApproval && <div className="note">Discount of {pendingApproval.amount}% waiting for Manager approval</div>}
      {waiting.length > 0 && <div className="note">{waiting.length} item(s) still in the kitchen - not on this bill</div>}
      {!draft && bill && (
        <div className={`stamp ${bill.status === 'paid' ? 'paid' : bill.status === 'voided' ? 'void' : 'unpaid'}`}>
          {bill.status === 'paid' ? `PAID · ${paid ? paid.method.toUpperCase() : ''}` : bill.status === 'voided' ? 'VOID' : 'UNPAID'}
        </div>)}
      <div className="rule" />
      <div className="c small">Thank you! Please visit again.</div>
    </div>
  );
}

export function BillDesk({ notify }) {
  const [tab, setTab] = useState('tobill');
  const [toBill, setToBill] = useState([]);
  const [unpaid, setUnpaid] = useState([]);
  const [paid, setPaid] = useState([]);
  const [sel, setSel] = useState(null);         // {kind:'order'|'bill', id}
  const [data, setData] = useState(null);       // receipt data
  const [discount, setDiscount] = useState('');
  const [reason, setReason] = useState('');
  const [method, setMethod] = useState('upi');
  const [stage, setStage] = useState('idle');   // idle | feed | fly | printed
  const [copy, setCopy] = useState(0);
  const [busy, setBusy] = useState(false);
  const afterPrint = useRef(null);

  const loadLists = useCallback(() => {
    api('/billing/ready').then(setToBill).catch((e) => notify(e.message, true));
    api('/bills?status=open').then(setUnpaid).catch(() => {});
    api('/bills?status=paid').then(setPaid).catch(() => {});
  }, [notify]);
  useEffect(() => { loadLists(); const t = setInterval(loadLists, 10000); return () => clearInterval(t); }, [loadLists]);

  async function open(kind, id, animate = true) {
    try {
      const d = kind === 'order' ? await api(`/billing/orders/${id}`) : await api(`/bills/${id}`);
      setSel({ kind, id }); setData(d); setDiscount(''); setReason(''); setCopy(d.bill ? d.bill.print_count : 0);
      setStage(animate && !reduceMotion() ? 'feed' : 'idle');
    } catch (e) { notify(e.message, true); }
  }

  async function createBill() {
    setBusy(true);
    try {
      const r = await api('/bills', { method: 'POST', body: { orderId: sel.id, discountPct: +discount || 0, discountReason: reason } });
      notify(r.discountWaitingForApproval
        ? `Bill ${r.billId} created - discount sent to the Manager for approval`
        : `Bill ${r.billId} created${+discount > 0 ? ' - Owner and Manager notified of the discount' : ''}. Stock updated from recipes.`);
      await open('bill', r.billId); setTab('unpaid'); loadLists();
    } catch (e) { notify(e.message, true); }
    setBusy(false);
  }

  async function takePayment() {
    setBusy(true);
    try {
      await api(`/bills/${sel.id}/pay`, { method: 'POST', body: { method } });
      notify(`Payment received by ${method.toUpperCase()}`);
      await open('bill', sel.id, false); loadLists();
    } catch (e) { notify(e.message, true); }
    setBusy(false);
  }

  async function print() {
    try {
      const r = await api(`/bills/${sel.id}/print`, { method: 'POST' });
      setCopy(r.printCount);
      if (r.duplicate) notify('Reprint - marked DUPLICATE COPY and logged');
      if (reduceMotion()) return doPrint();
      setStage('fly');                      // the paper flies up; doPrint runs when it is gone
    } catch (e) { notify(e.message, true); }
  }

  function doPrint() {
    let finished = false;                   // run once, whichever comes first
    const done = () => {
      if (finished) return;
      finished = true;
      window.removeEventListener('afterprint', done);
      setStage('printed');
    };
    afterPrint.current = done;
    window.addEventListener('afterprint', done);
    window.print();
    setTimeout(done, 1500);                 // some browsers do not fire afterprint
  }

  async function requestVoid() {
    const reason = window.prompt(`Why should bill ${sel.id} be voided?`);
    if (!reason) return;
    try { await api(`/bills/${sel.id}/void-request`, { method: 'POST', body: { reason } }); notify('Void request sent to the Manager'); }
    catch (e) { notify(e.message, true); }
  }

  const bill = data && data.bill;
  const waiting = data && !bill ? data.lines.filter((l) => l.status !== 'served').length : 0;
  const lists = {
    tobill: toBill.map((o) => ({ kind: 'order', id: o.id, title: `Order ${o.id} · ${o.table_label ? 'Table ' + o.table_label : TYPE[o.order_type]}`,
      sub: o.pending > 0 ? `${o.pending} item(s) still in kitchen` : 'All served', amt: o.subtotal })),
    unpaid: unpaid.map((b) => ({ kind: 'bill', id: b.id, title: `Bill ${b.id} · order ${b.order_id}`,
      sub: b.last_approval === 'pending' ? 'Waiting for Manager' : 'Waiting for payment', amt: b.total })),
    paid: paid.map((b) => ({ kind: 'bill', id: b.id, title: `Bill ${b.id} · order ${b.order_id}`, sub: `Paid ${b.paid_at ? b.paid_at.slice(11, 16) : ''}`, amt: b.total })),
  };
  const printerStatus = stage === 'fly' ? ['busy', 'Printing…'] : data ? ['on', 'Ready'] : ['', 'Idle'];

  return (
    <>
      <h1>Billing counter</h1>
      <p className="lead">Choose an order to see its bill. Only served items are billed. Discounts above the limit go to the Manager first.</p>
      <div className="desk">
        <div>
          <div className="tabs">
            {[['tobill', `To bill (${toBill.length})`], ['unpaid', `Unpaid (${unpaid.length})`], ['paid', 'Paid']].map(([k, l]) => (
              <button key={k} className={`btn small ${tab === k ? '' : 'ghost'}`} onClick={() => setTab(k)}>{l}</button>))}
          </div>
          <div className="queue">
            {lists[tab].length ? lists[tab].map((x) => (
              <button key={`${x.kind}${x.id}`} className={`qrow ${sel && sel.kind === x.kind && sel.id === x.id ? 'on' : ''}`} onClick={() => open(x.kind, x.id)}>
                <span><b>{x.title}</b><br /><span className="sub">{x.sub}</span></span>
                <span className="amt num">{rupees(x.amt)}</span>
              </button>)) : (
              <div className="empty">{tab === 'tobill' ? 'No orders to bill. Served orders appear here.' : tab === 'unpaid' ? 'No unpaid bills.' : 'No paid bills yet today.'}</div>)}
          </div>
        </div>

        <div className="printer-col">
          <div className="printer"><span><i className={`led ${printerStatus[0]}`} />{printerStatus[1]}</span><span>80 mm</span></div>
          <div className={`paper-slot ${stage === 'fly' ? 'flying' : ''}`}>
            {data && stage !== 'printed' && (
              <Receipt key={`${sel.kind}${sel.id}${bill ? bill.status : ''}`} data={data} draft={!bill} copy={copy}
                discountPct={+discount || 0}
                className={stage === 'feed' ? 'feed' : stage === 'fly' ? 'fly' : ''}
                onAnimationEnd={() => (stage === 'fly' ? doPrint() : setStage('idle'))} />)}
          </div>

          {!data && <div className="printed" style={{ marginTop: 16 }}>Pick an order on the left to prepare its bill.</div>}

          {stage === 'printed' && bill && (
            <div className="printed" style={{ marginTop: 16 }}>
              <b>Bill {bill.id} printed</b>
              <span className="sub">{copy > 1 ? `Duplicate copy ${copy}` : 'Original copy'} · {bill.status === 'paid' ? 'paid' : 'hand it to the customer'}</span>
              <div className="row" style={{ justifyContent: 'center', marginTop: 12 }}>
                <button className="btn small ghost" onClick={() => open('bill', bill.id)}>Show bill again</button>
                <button className="btn small" onClick={() => { setData(null); setSel(null); setStage('idle'); }}>Next customer</button>
              </div>
            </div>)}

          {data && stage !== 'printed' && stage !== 'fly' && (
            <div className="actions">
              {!bill && (<>
                <label className="field">Discount %
                  <input type="number" min="0" max="100" value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0" />
                </label>
                {+discount > 0 && (
                  <label className="field">Reason for the discount
                    <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)}
                      placeholder="e.g. Regular customer, late order, complaint" autoFocus />
                    <span className="meta" style={{ fontWeight: 400 }}>
                      The Owner and Manager are alerted about every discount{+discount > 10 ? '. Above 10% the Manager must approve it first.' : '.'}
                    </span>
                  </label>)}
                <button className="btn big" disabled={busy || waiting > 0 || (+discount > 0 && reason.trim().length < 3)} onClick={createBill}>
                  {waiting > 0 ? 'Wait until every item is served' : +discount > 0 && reason.trim().length < 3 ? 'Enter a reason for the discount' : 'Create bill'}</button>
              </>)}
              {bill && bill.status === 'open' && (<>
                <button className="btn big" onClick={print}>{copy > 0 ? 'Print again (duplicate)' : 'Print bill'}</button>
                <div className="seg">{['cash', 'card', 'upi'].map((m) => (
                  <button key={m} className={method === m ? 'on' : ''} onClick={() => setMethod(m)}>{m.toUpperCase()}</button>))}</div>
                <button className="btn big ghost" disabled={busy || !!data.pendingApproval} onClick={takePayment}>
                  {data.pendingApproval ? 'Discount waiting for Manager' : `Take payment · ${rupees(bill.total)}`}</button>
              </>)}
              {bill && bill.status === 'paid' && (<>
                <button className="btn big" onClick={print}>{copy > 0 ? 'Print again (duplicate)' : 'Print receipt'}</button>
                <button className="btn ghost" onClick={requestVoid}>Request void</button>
              </>)}
            </div>)}
        </div>
      </div>
    </>
  );
}
