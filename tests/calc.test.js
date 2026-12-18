// Money math tests. Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../js/calc.js');

const close = (a, b, tol = 1, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} expected ${b}, got ${a}`);
const cfg = { ...C.CFG0, base: 'INR', rates: { USD: 85 } };
const st = (holdings, goals = {}, extra = {}) => ({ cfg: { ...cfg, ...extra }, holdings, goals, snaps: {}, paid: {}, tomb: {} });
const CUR = '2026-12';
const hs = state => C.holdingsOf(state);

test('a 12% return compounds to 12% a year, not 12.68%', () => {
  const s = st({ a: { name: 'Fund', kind: 'Index fund', value: 100000, rate: 12 } });
  const p = C.sim(hs(s), 12, { cur: CUR });
  close(p[12], 112000, 0.01);
  const p30 = C.sim(hs(s), 360, { cur: CUR });
  close(p30[360], 100000 * Math.pow(1.12, 30), 1);
});

test('a SIP of 10k a month for 25 years at 12% matches the annuity formula', () => {
  const s = st({ a: { name: 'SIP', kind: 'Index fund', value: 0, monthly: 10000, rate: 12 } });
  const r = Math.pow(1.12, 1 / 12) - 1, n = 300;
  close(C.sim(hs(s), n, { cur: CUR })[n], 10000 * (Math.pow(1 + r, n) - 1) / r, 1);
});

test('an EMI tick takes off only the principal part', () => {
  const t = C.emiTick(5000000, 9, 45000);
  close(t.interest, 37500, 0.001);
  close(t.principal, 7500, 0.001);
  close(t.owed, 4992500, 0.001);
});

test('applyTick on a loan matches the amortization, and untick restores it', () => {
  const loan = { name: 'Home loan', kind: 'Loan', value: 5000000, monthly: 45000, rate: 9 };
  const { holding, paid } = C.applyTick(loan, cfg, CUR, 1);
  assert.equal(holding.value, 4992500);
  assert.equal(paid.interest, 37500);
  assert.equal(C.undoTick(holding, paid, cfg).value, 5000000);
});

test('applyTick on an investment adds to value and invested; untick undoes both', () => {
  const h = { name: 'SIP', kind: 'Index fund', value: 100000, invested: 80000, monthly: 5000, rate: 12 };
  const { holding, paid } = C.applyTick(h, cfg, CUR, 1);
  assert.equal(holding.value, 105000); assert.equal(holding.invested, 85000);
  const back = C.undoTick(holding, paid, cfg);
  assert.equal(back.value, 100000); assert.equal(back.invested, 80000);
});

test('a foreign SIP records what it cost in rupees at the rate of the day', () => {
  const h = { name: 'US fund', kind: 'ETF', cur: 'USD', value: 1000, invested: 1000, investedBase: 75000, monthly: 100, rate: 10 };
  const { holding, paid } = C.applyTick(h, cfg, CUR, 1);
  assert.equal(holding.investedBase, 75000 + 100 * 85);
  const n = C.normHolding('x', holding, cfg);
  assert.equal(n.bi, 83500); // not 1100 * 85 = 93500
  assert.equal(C.undoTick(holding, paid, cfg).investedBase, 75000);
});

test('a loan payment that clears the loan never makes the balance negative', () => {
  const t = C.emiTick(10000, 9, 45000);
  assert.equal(t.owed, 0); close(t.paid, 10075, 0.01);
});

test('emiFor and amortize agree: a 20-year EMI clears in 240 months', () => {
  const emi = C.emiFor(5000000, 9, 240);
  close(emi, 44986, 1);
  const a = C.amortize(5000000, 9, emi);
  assert.ok(a.months >= 239 && a.months <= 240, `months ${a.months}`);
  assert.equal(C.amortize(5000000, 9, 30000).months, -1);
  assert.ok(C.amortize(5000000, 9, emi, 10000).months < 160);
});

test('blank or zero invested is left out of the gain instead of counting as profit', () => {
  const s = st({ a: { name: 'Savings', kind: 'Cash / savings', value: 200000, invested: '' }, b: { name: 'Fund', kind: 'Index fund', value: 120000, invested: 100000 } });
  const F = C.figures(s, new Date(2026, 11, 15));
  assert.equal(F.gain, 20000); assert.equal(F.inv, 100000); close(F.gainPct, 20, 1e-9);
  assert.equal(F.unknownInv.length, 1); assert.equal(F.nw, 320000);
});

test('goal verdict agrees with the projection when payments stop early', () => {
  // 10k a month for only 6 more months cannot reach 5L by the deadline, though 10k a month ongoing would.
  const s = st({ a: { name: 'RD', kind: 'Fixed deposit', value: 0, monthly: 10000, rate: 7, ends: '2027-05' } }, { g: { name: 'Bike', target: 500000, by: '2030-12', alloc: { a: 100 } } });
  const p = C.goalPlan(s.goals.g, hs(s), { cur: CUR });
  assert.equal(p.onTrack, false);
  assert.ok(p.projected < 500000);
  assert.ok(p.extraNeeded > 0);
  // Paying the extra it asks for really does get there.
  const n = p.n, path = C.sim(p.parts, n, { cur: CUR, extra: p.extraNeeded, er: p.er });
  close(path[n], 500000, 2);
});

test('a small savings pot at 3% does not hide a strong new SIP at 12%', () => {
  const s = st({ a: { name: 'Savings', kind: 'Cash / savings', value: 500000, rate: 3 }, b: { name: 'SIP', kind: 'Index fund', value: 0, monthly: 15000, rate: 12 } },
    { g: { name: 'House', target: 3000000, by: '2036-11', alloc: { a: 100, b: 100 } } });
  const p = C.goalPlan(s.goals.g, hs(s), { cur: CUR });
  assert.equal(p.n, 120);
  assert.equal(p.onTrack, true, `projected ${p.projected}`);
  assert.equal(p.extraNeeded, 0);
  assert.ok(p.eta > 0 && p.eta <= 120);
});

test('verdict, ETA and shortfall never contradict each other', () => {
  for (const target of [1e5, 5e5, 1e6, 3e6, 1e7]) for (const by of ['2027-06', '2030-01', '2040-12']) {
    const s = st({ a: { name: 'X', kind: 'Index fund', value: 200000, monthly: 8000, rate: 11, ends: '2032-01' } }, { g: { name: 'G', target, by, alloc: { a: 100 } } });
    const p = C.goalPlan(s.goals.g, hs(s), { cur: CUR });
    if (p.onTrack) assert.ok(p.eta >= 0 && p.eta <= p.n, `target ${target} by ${by}: on track but eta ${p.eta} > ${p.n}`);
    else assert.ok(p.eta < 0 || p.eta > p.n, `target ${target} by ${by}: behind but eta ${p.eta} <= ${p.n}`);
  }
});

test('a target in today\'s money grows with inflation to the deadline', () => {
  const s = st({ a: { name: 'X', kind: 'Index fund', value: 0, rate: 10 } }, { g: { name: 'Edu', target: 2000000, by: '2036-11', real: true, alloc: { a: 100 } } });
  const p = C.goalPlan(s.goals.g, hs(s), { cur: CUR, inflation: 5 });
  close(p.need, 2000000 * Math.pow(1.05, 10), 1);
});

test('two goals sharing one holding are flagged, and shares split the money', () => {
  const s = st({ a: { name: 'Fund', kind: 'Index fund', value: 1000000, rate: 10 } },
    { g1: { name: 'A', target: 1, alloc: { a: 60 } }, g2: { name: 'B', target: 1, alloc: { a: 60 } }, g3: { name: 'Old', target: 1, holdings: ['a'] } });
  assert.equal(C.allocUse(Object.values(s.goals)).a, 220);
  const p1 = C.goalPlan(s.goals.g1, hs(s), { cur: CUR });
  assert.equal(p1.now, 600000);
  const F = C.figures(s, new Date(2026, 11, 1));
  assert.ok(C.checks(s, F, { now: Date.now(), syncOn: true }).some(c => c.id === 'over_a'));
});

test('a net worth goal subtracts loans', () => {
  const s = st({ a: { name: 'Fund', kind: 'Index fund', value: 3000000, rate: 10 }, l: { name: 'Loan', kind: 'Loan', value: 2000000, monthly: 0, rate: 9 } },
    { g: { name: 'NW', target: 2000000, allMine: true } });
  const p = C.goalPlan(s.goals.g, hs(s), { cur: CUR });
  assert.equal(p.now, 1000000);
});

test('once a loan is cleared its EMI can keep being saved', () => {
  const s = st({ l: { name: 'Car', kind: 'Loan', value: 100000, monthly: 10000, rate: 9 } });
  const a = C.sim(hs(s), 60, { cur: CUR }), b = C.sim(hs(s), 60, { cur: CUR, redirect: true, rr: 0 });
  close(a[60], 0, 0.01);
  assert.ok(b[60] > 400000, `redirected ${b[60]}`);
});

test('payments already made this month are not counted twice in the projection', () => {
  const s = st({ a: { name: 'SIP', kind: 'Index fund', value: 0, monthly: 1000, rate: 0 } });
  assert.equal(C.sim(hs(s), 1, { cur: CUR })[1], 1000);
  assert.equal(C.sim(hs(s), 1, { cur: CUR, skip: new Set(['a']) })[1], 0);
});

test('legacy "stops after N months" is counted from when it was saved', () => {
  const h = { name: 'Chit', kind: 'Chit fund', monthly: 5000, monthsLeft: 3, _t: new Date(2026, 9, 10).getTime() };
  assert.equal(C.endsOf(h), '2027-01');
  assert.equal(C.activeIn(h, '2027-01'), true);
  assert.equal(C.activeIn(h, '2027-02'), false);
});

test('changing the main currency re-expresses the other rates', () => {
  const r = C.rebaseRates({ USD: 85, EUR: 92 }, 'INR', 'USD');
  close(r.INR, 1 / 85, 1e-12); close(r.EUR, 92 / 85, 1e-12); assert.equal(r.USD, undefined);
  assert.equal(C.rebaseRates({ EUR: 92 }, 'INR', 'USD'), null);
});

test('xirr: 1000 in, 1100 out a year later is 10%', () => {
  const t0 = Date.UTC(2025, 0, 1);
  close(C.xirr([{ t: t0, a: -1000 }, { t: t0 + 365 * C.DAY, a: 1100 }]), 0.10, 1e-6);
  assert.equal(C.xirr([{ t: t0, a: -1000 }]), null);
  // A monthly SIP for a year growing at exactly 12% a year.
  const flows = []; let v = 0; const r = Math.pow(1.12, 1 / 12) - 1;
  for (let m = 0; m < 12; m++) { flows.push({ t: t0 + m * 365 * C.DAY / 12, a: -1000 }); v = v * (1 + r) + 1000; }
  v *= 1 + r; flows.push({ t: t0 + 365 * C.DAY, a: v });
  close(C.xirr(flows), 0.12, 1e-4);
});

test('the gain uses the rupee cost when known and flags the estimate when not', () => {
  const s = st({ u: { name: 'US', kind: 'Stocks', cur: 'USD', value: 1000, invested: 900 } });
  const F = C.figures(s);
  assert.equal(F.inv, 900 * 85); assert.equal(F.approxInv, true);
});

test('sanitizeState drops ids and keys that could inject code or pollute objects', () => {
  const raw = JSON.parse('{"cfg":{"base":"INR","rates":{"USD":85,"x\\"><img>":1}},"holdings":{"ok_1":{"name":"<b>x</b>","value":5},"a\\" onfocus=alert(1) x=\\"":{"name":"bad"},"__proto__":{"polluted":true},"p":{"__proto__":{"polluted":true},"name":"n"}},"goals":{"g":{"alloc":{"ok_1":50,"bad id\\"":50},"holdings":["ok_1","<x>"]}},"tomb":{"holdings/ok_2":5,"holdings/b ad":5,"evil/x":5}}');
  const s = C.sanitizeState(raw);
  assert.deepEqual(Object.keys(s.holdings).sort(), ['ok_1', 'p']);
  assert.equal(s.holdings.ok_1.name, '<b>x</b>'); // text kept, escaped at display
  assert.equal({}.polluted, undefined); assert.equal(s.holdings.p.polluted, undefined);
  assert.deepEqual(Object.keys(s.goals.g.alloc), ['ok_1']); assert.deepEqual(s.goals.g.holdings, ['ok_1']);
  assert.deepEqual(Object.keys(s.cfg.rates), ['USD']);
  assert.deepEqual(Object.keys(s.tomb), ['holdings/ok_2']);
  assert.throws(() => C.sanitizeState('nope'));
});

test('merge keeps the newer edit, honours deletes, and keeps old items without timestamps', () => {
  const a = { cfg: null, holdings: { x: { name: 'old', _t: 1 }, y: { name: 'legacy' } }, goals: {}, snaps: {}, paid: {}, tomb: {} };
  const b = { cfg: null, holdings: { x: { name: 'new', _t: 2 }, z: { name: 'gone', _t: 3 } }, goals: {}, snaps: {}, paid: {}, tomb: { 'holdings/z': 4 } };
  const m = C.merge(a, b, 10);
  assert.equal(m.holdings.x.name, 'new'); assert.equal(m.holdings.y.name, 'legacy'); assert.equal(m.holdings.z, undefined);
  const m2 = C.merge(m, { holdings: { z: { name: 'edited later', _t: 5 } }, tomb: {} }, 10);
  assert.equal(m2.holdings.z.name, 'edited later');
});

test('renaming a type keeps its special handling', () => {
  const types = C.TYPES0.map(t => t.tag === 'chit' ? { ...t, name: 'Chitti' } : t);
  assert.equal(C.tagOf('Chitti', { types }), 'chit');
  assert.equal(C.tagOf('Chit fund', { types: [{ name: 'Chit fund', group: 'Alternative' }] }), 'chit');
});

test('goal deadline in the current month is not treated as passed', () => {
  const s = st({ a: { name: 'X', kind: 'Cash / savings', value: 100, rate: 0 } }, { g: { name: 'G', target: 50, by: CUR, alloc: { a: 100 } } });
  const p = C.goalPlan(s.goals.g, hs(s), { cur: CUR });
  assert.equal(p.passed, false); assert.equal(p.n, 1); assert.equal(p.onTrack, true);
  const p2 = C.goalPlan({ ...s.goals.g, by: '2026-11' }, hs(s), { cur: CUR });
  assert.equal(p2.passed, true);
});

test('a paid SIP is a dated cash flow, so it does not inflate XIRR', () => {
  const now = Date.parse('2026-12-18T12:00:00Z'), yearAgo = '2025-12-18';
  const h = { name: 'Fund', kind: 'Index fund', value: 10000, invested: 10000, monthly: 5000, txns: [{ d: yearAgo, amt: 10000 }] };
  const { holding, paid } = C.applyTick(h, cfg, CUR, 1, '2026-12-18');
  close(C.holdingXirr(holding, now) * 100, 0, 0.5, 'XIRR after the tick');
  assert.equal(holding.txns.length, 2);
  assert.equal(h.txns.length, 1, 'the old holding is not changed');
  const back = C.undoTick(holding, paid, cfg);
  assert.deepEqual(back.txns, h.txns, 'untick removes the flow');
});

test('unticking a SIP after the price moved removes the units it bought', () => {
  const h = { name: 'Fund', kind: 'Index fund', units: 100, price: 80, value: 8000, invested: 8000, monthly: 800, link: { src: 'mf', code: '1' } };
  const { holding, paid } = C.applyTick(h, cfg, CUR, 1, '2026-12-18');
  close(holding.units, 110, 1e-9); close(holding.value, 8800, 0.01);
  const repriced = { ...holding, price: 90, value: holding.units * 90 }; // ₹9,900 after the NAV moves
  const back = C.undoTick(repriced, paid, cfg);
  close(back.units, 100, 1e-9); close(back.value, 9000, 0.01, 'value after untick'); close(back.invested, 8000, 0.01);
});

test('a gold SIP buys grams at the price after purity and premium, and untick removes them', () => {
  const c = { ...cfg, goldPremium: 3 };
  const h = { name: 'Gold', kind: 'Gold', units: 10, price: 8000, value: 10 * 22 / 24 * 8000 * 1.03, monthly: 5000, link: { src: 'gold', carat: 22 } };
  const { holding, paid } = C.applyTick(h, c, CUR, 1, '2026-12-18');
  close(holding.value, h.value + 5000, 0.01);
  close(C.linkedValue(holding, c), holding.value, 0.01, 'value matches the grams held');
  const back = C.undoTick({ ...holding, price: 9000, value: C.linkedValue({ ...holding, price: 9000 }, c) }, paid, c);
  close(back.units, 10, 1e-9); close(back.value, 10 * 22 / 24 * 9000 * 1.03, 0.01);
});

test('a foreign SIP with no rupee cost on record leaves none behind after an untick', () => {
  const h = { name: 'US fund', kind: 'ETF', cur: 'USD', value: 42201.52, invested: 1180.27, monthly: 50 };
  const { holding, paid } = C.applyTick(h, cfg, '2027-02', 1);
  assert.equal(C.undoTick(holding, paid, cfg).investedBase, undefined, 'the cost stays an estimate at today\'s rate');
});

test('a SIP paid before a fund\'s first price is kept when the price arrives, and untick removes it', () => {
  const P = require('../js/prices.js');
  const h = { name: 'New fund', kind: 'Equity mutual fund', units: 1397.07, price: 0, value: 3181463.69, monthly: 2500, link: { src: 'mf', code: '2' } };
  const { holding, paid } = C.applyTick(h, cfg, '2027-02', 1);
  const priced = P.priced(holding, { price: 1750, priceAt: 1, updated: 1 }, cfg);
  close(priced.value, (3181463.69 + 2500) / 3181463.69 * 1397.07 * 1750, 0.02, 'the SIP survives the first price');
  close(C.undoTick(priced, paid, cfg).value, 1397.07 * 1750, 0.01, 'untick');
});

test('two devices that changed the same item at the same moment pick the same copy', () => {
  const a = { cfg: null, holdings: { h5: { name: 'Gold', value: 1, _t: 5 } }, goals: {}, snaps: {}, paid: {}, tomb: {} };
  const b = { cfg: null, holdings: { h5: { name: 'Share', value: 2, _t: 5 } }, goals: {}, snaps: {}, paid: {}, tomb: {} };
  assert.deepEqual(C.merge(a, b, 10).holdings, C.merge(b, a, 10).holdings);
});

test('slice atom interest: daily on the closing balance, 365 days a year, 366 in a leap year', () => {
  close(C.dailyGrowth(6, '2026-01-01', '2027-01-01'), Math.pow(1 + 0.06 / 365, 365), 1e-12);
  close(C.dailyGrowth(6, '2028-01-01', '2029-01-01'), Math.pow(1 + 0.06 / 366, 366), 1e-12);
  close(C.dailyGrowth(6, '2026-12-31', '2027-01-02'), Math.pow(1 + 0.06 / 365, 2), 1e-12);
  const h = { name: 'slice atom', kind: 'Cash / savings', value: 100000, rate: 6, link: { src: 'daily' }, asOf: '2026-01-01' };
  close(C.accrue(h, '2027-01-01').value, 106183.13, 0.01); // 6% paid daily is about 6.18% a year
  assert.equal(C.accrue(h, '2026-01-01'), h, 'nothing to add on the same day');
  assert.equal(C.accrue({ ...h, link: undefined }, '2027-01-01').value, 100000, 'only daily-interest holdings grow');
});

test('a payment into slice atom earns interest, and untick takes it off with its interest', () => {
  const h = { name: 'slice atom', kind: 'Cash / savings', value: 50000, rate: 6, monthly: 5000, link: { src: 'daily' }, asOf: '2026-11-01' };
  const { holding, paid } = C.applyTick(h, cfg, '2026-12', 1, '2026-12-05');
  assert.equal(holding.asOf, '2026-12-05');
  close(holding.value, 50000 * C.dailyGrowth(6, '2026-11-01', '2026-12-05') + 5000, 0.01);
  const later = C.accrue(holding, '2027-02-01');
  const back = C.undoTick(later, paid, cfg);
  close(back.value, 50000 * C.dailyGrowth(6, '2026-11-01', '2027-02-01'), 0.02);
});
