// Randomized sweep over paying, unpaying and repricing, with a fixed seed so every run is
// the same. Rerun another sweep with: SWEEP_SEED=123 SWEEP_CASES=5000 npm test
// A failure prints the seed, the case number and the shortest list of steps that still fails.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../js/calc.js');
const P = require('../js/prices.js');
const I = require('../js/importers.js');

const SEED = Number(process.env.SWEEP_SEED) || 20261218;
const CASES = Number(process.env.SWEEP_CASES) || 3000;

function rng(seed) { // mulberry32
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const r = { next, int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)), pick: arr => arr[Math.floor(next() * arr.length)], chance: p => next() < p };
  r.money = (lo, hi) => Math.round((lo + next() * (hi - lo)) * 100) / 100;
  r.shuffle = arr => { const a2 = arr.slice(); for (let i = a2.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [a2[i], a2[j]] = [a2[j], a2[i]]; } return a2; };
  return r;
}
const caseSeed = i => (SEED * 7919 + i * 104729) >>> 0;
const MONTHS = ['2026-10', '2026-11', '2026-12', '2027-01', '2027-02'];
const dayOf = m => m + '-05';

/* ---------- one random holding ---------- */
function genHolding(r) {
  const shape = r.pick(['mf', 'mf', 'stock', 'gold', 'manual', 'foreign', 'unpriced', 'loan', 'atom']);
  const monthly = r.pick([500, 800, 1000, 2500, 5000, r.money(100, 20000)]);
  const units = r.money(1, 2000), price = r.money(5, 3000);
  const withTx = r.chance(0.5), invested = r.chance(0.8) ? r.money(1000, 500000) : '';
  const tx = v => (withTx ? { txns: [{ d: '2025-06-10', amt: v }] } : {});
  switch (shape) {
    case 'mf': return { name: 'Fund', kind: 'Index fund', units, price, value: C.round2(units * price), invested, monthly, link: { src: 'mf', code: '1' }, ...tx(units * price) };
    case 'stock': return { name: 'Share', kind: 'Stocks', units, price, value: C.round2(units * price), invested, monthly, link: { src: 'stock', sym: 'X.BSE' }, ...tx(units * price) };
    case 'gold': { const g = { name: 'Gold', kind: 'Gold', units: r.money(1, 200), price: r.money(5000, 9000), invested, monthly, link: { src: 'gold', carat: r.pick([22, 24]) } }; return { ...g, ...tx(1000) }; }
    case 'manual': return { name: 'FD', kind: 'Fixed deposit', value: r.money(1000, 900000), invested, monthly, ...tx(1000) };
    case 'foreign': return { name: 'US fund', kind: 'ETF', cur: 'USD', value: r.money(100, 50000), invested: r.money(100, 40000), ...(r.chance(0.5) ? { investedBase: r.money(8000, 3e6) } : {}), monthly: r.pick([50, 100, 250]) };
    case 'unpriced': return { name: 'New fund', kind: 'Equity mutual fund', units, price: 0, value: C.round2(units * price), invested, monthly, link: { src: 'mf', code: '2' } };
    case 'atom': return { name: 'slice atom', kind: 'Cash / savings', value: r.money(0, 500000), rate: r.pick([6, 6.9, 5.5]), monthly, link: { src: 'daily' }, asOf: '2026-09-' + String(r.int(10, 28)), ef: true };
    default: return { name: 'Loan', kind: 'Loan', value: r.money(50000, 5e6), rate: r.pick([7.5, 8.6, 9, 10.5, 13]), monthly: r.pick([5000, 12000, 45000]) };
  }
}
const linked = h => !!(h.link && C.num(h.units) > 0);

/* ---------- one random scenario: ticks, unticks, price, rate and premium moves, late refreshes ---------- */
function genCase(r) {
  const n = r.int(1, 4), holdings = {};
  for (let i = 0; i < n; i++) holdings['h' + i] = genHolding(r);
  const cfg = { ...C.CFG0, rates: { USD: r.money(80, 90) }, goldPremium: r.pick([0, 3, 6]) };
  Object.values(holdings).forEach(h => { if (h.kind === 'Gold') h.value = C.linkedValue(h, cfg); });
  const ops = [], ticks = [];
  for (const id of Object.keys(holdings)) for (const m of MONTHS) if (r.chance(0.5)) ticks.push({ id, m });
  const noise = () => r.pick([
    { op: 'price', id: r.pick(Object.keys(holdings)), f: r.money(0.5, 1.8) },
    { op: 'fx', v: r.money(70, 100) },
    { op: 'premium', v: r.pick([0, 3, 6, 10]) },
    { op: 'snapshot', slot: r.int(0, 2) },
    { op: 'land', slot: r.int(0, 2), f: r.money(0.6, 1.5) },
    { op: 'days', n: r.int(1, 40) }
  ]);
  for (const t of ticks) { ops.push({ op: 'tick', ...t }); if (r.chance(0.6)) ops.push(noise()); }
  for (const t of r.shuffle(ticks)) { ops.push({ op: 'untick', ...t }); if (r.chance(0.6)) ops.push(noise()); }
  return { holdings, cfg, ops };
}

/* ---------- running a scenario the way the app does ---------- */
function run({ holdings, cfg: cfg0, ops }) {
  const S = { cfg: { ...cfg0, rates: { ...cfg0.rates } }, holdings: structuredClone(holdings), paid: {} };
  const snaps = {};
  const quoteFor = (h, f) => ({ price: C.round2(Math.max(0.01, (C.num(h.price) || 100) * f) * 10000) / 10000, priceAt: 1, updated: 1 });
  const errs = []; let clock = '2026-09-28';
  for (const o of ops) {
    const h = S.holdings[o.id];
    if (o.op === 'tick') {
      const k = o.m + ':' + o.id; if (S.paid[k]) continue;
      const t = C.applyTick(h, S.cfg, o.m, 1, dayOf(o.m)); S.holdings[o.id] = t.holding; S.paid[k] = t.paid;
    } else if (o.op === 'untick') {
      const k = o.m + ':' + o.id, rec = S.paid[k]; if (!rec) continue;
      S.holdings[o.id] = C.undoTick(h, rec, S.cfg); delete S.paid[k];
      const lv = linked(S.holdings[o.id]) ? C.linkedValue(S.holdings[o.id], S.cfg) : null;
      if (lv != null && Math.abs(lv - S.holdings[o.id].value) > 0.011) errs.push(`after untick ${o.m} ${o.id}: value ${S.holdings[o.id].value} but units × price is ${lv}`);
    } else if (o.op === 'price') {
      if (linked(h)) S.holdings[o.id] = P.priced(h, quoteFor(h, o.f), S.cfg);
    } else if (o.op === 'fx') S.cfg.rates.USD = o.v;
    else if (o.op === 'premium') S.cfg.goldPremium = o.v;
    else if (o.op === 'days') { clock = new Date(Date.parse(clock) + o.n * 864e5).toISOString().slice(0, 10); for (const id in S.holdings) S.holdings[id] = C.accrue(S.holdings[id], clock); }
    else if (o.op === 'snapshot') snaps[o.slot] = structuredClone(S.holdings); // a refresh starts
    else if (o.op === 'land' && snaps[o.slot]) { // it lands: only quotes, applied to holdings as they are now
      for (const [id, old] of Object.entries(snaps[o.slot])) if (linked(old) && S.holdings[id] && linked(S.holdings[id])) S.holdings[id] = P.priced(S.holdings[id], quoteFor(old, o.f), S.cfg);
      delete snaps[o.slot];
    }
  }
  return { S, errs };
}

function check(c) {
  const { S, errs } = run(c);
  if (errs.length) return errs[0];
  if (Object.keys(S.paid).length) return 'payments left over';
  for (const [id, h0] of Object.entries(c.holdings)) {
    const h = S.holdings[id], tag = `${id} (${h0.kind}${h0.link ? ' ' + h0.link.src : ''}${h0.cur ? ' ' + h0.cur : ''})`;
    if (h0.units != null && Math.abs(C.num(h.units) - C.num(h0.units)) > 1e-7 * Math.max(1, C.num(h0.units))) return `${tag}: units ${h0.units} became ${h.units}`;
    if (String(h0.invested) !== String(h.invested) && Math.abs(C.num(h.invested) - C.num(h0.invested)) > 0.001) return `${tag}: invested ${h0.invested} became ${h.invested}`;
    if (h0.investedBase !== h.investedBase && Math.abs(C.num(h.investedBase) - C.num(h0.investedBase)) > 0.001) return `${tag}: cost in rupees ${h0.investedBase} became ${h.investedBase}`;
    if (JSON.stringify(h0.txns) !== JSON.stringify(h.txns)) return `${tag}: transactions changed: ${JSON.stringify(h.txns)}`;
    if (linked(h) && C.num(h.price) > 0) {
      const want = C.linkedValue({ ...h, units: h0.units }, S.cfg), got = h.value;
      // gold is valued with the premium in force when it was last repriced; reprice once to compare
      const now = P.priced(h, { price: h.price, priceAt: 1, updated: 1 }, S.cfg).value;
      if (Math.abs(now - want) > 0.011) return `${tag}: value ${now} but original units × price is ${want} (stored ${got})`;
    } else if (h0.link && h0.link.src === 'daily') {
      const want = C.round2(C.num(h0.value) * C.dailyGrowth(h0.rate, h0.asOf, h.asOf));
      if (Math.abs(h.value - want) > 0.05) return `${tag}: balance ${h.value} but the start balance with interest to ${h.asOf} is ${want}`;
    } else if (!linked(h0) && Math.abs(C.num(h.value) - C.num(h0.value)) > 0.001) return `${tag}: value ${h0.value} became ${h.value}`;
  }
  return null;
}

// Shortest failing list of steps: drop steps one at a time while it still fails.
function shrink(c) {
  let ops = c.ops, msg = check(c);
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 0; i < ops.length; i++) {
      const o = ops[i]; if (o.op === 'untick') continue; // a tick and its untick go together
      const o2 = ops.filter((x, j) => j !== i && !(o.op === 'tick' && x.op === 'untick' && x.id === o.id && x.m === o.m)), m = check({ ...c, ops: o2 });
      if (m) { ops = o2; msg = m; changed = true; break; }
    }
  }
  const used = new Set(ops.map(o => o.id).filter(Boolean));
  const hs = Object.fromEntries(Object.entries(c.holdings).filter(([id]) => used.has(id) || /became|left/.test(msg) && msg.startsWith(id)));
  return { msg, repro: { holdings: hs, cfg: { rates: c.cfg.rates, goldPremium: c.cfg.goldPremium }, ops } };
}

test(`sweep: any ticks then unticks, with prices, rates and late refreshes, return every holding to where it started (seed ${SEED}, ${CASES} cases)`, () => {
  for (let i = 0; i < CASES; i++) {
    const c = genCase(rng(caseSeed(i)));
    if (check(c)) { const s = shrink(c); assert.fail(`seed ${SEED} case ${i}: ${s.msg}\nshortest repro: ${JSON.stringify(s.repro)}`); }
  }
});

test(`sweep: loan payments paid and unpaid in any order restore the balance (seed ${SEED})`, () => {
  for (let i = 0; i < CASES; i++) {
    const r = rng(caseSeed(i) ^ 0x51ED);
    const loan = { name: 'Loan', kind: 'Loan', value: r.money(1000, 8e6), rate: r.pick([0, 6.5, 8.6, 9, 12, 36]), monthly: r.pick([1000, 5000, 45000, r.money(500, 90000)]) };
    let h = { ...loan }; const recs = [];
    for (let k = r.int(1, 12); k > 0; k--) { const t = C.applyTick(h, C.CFG0, MONTHS[k % 5], 1); h = t.holding; recs.push(t.paid); assert.ok(h.value >= 0, `case ${i}: balance went negative`); }
    for (const rec of r.shuffle(recs)) h = C.undoTick(h, rec, C.CFG0);
    assert.ok(Math.abs(h.value - loan.value) < 0.005, `seed ${SEED} case ${i}: balance ${loan.value} became ${h.value} (${JSON.stringify(loan)})`);
  }
});

test(`sweep: a SIP at a flat price has an XIRR of 0 (seed ${SEED})`, () => {
  for (let i = 0; i < CASES / 10; i++) {
    const r = rng(caseSeed(i) ^ 0xA11);
    const price = r.money(10, 500), units = r.money(10, 500);
    let h = { name: 'Fund', kind: 'Index fund', units, price, value: C.round2(units * price), invested: C.round2(units * price), monthly: r.pick([500, 1000, 5000]), link: { src: 'mf', code: '1' }, txns: [{ d: '2025-01-05', amt: C.round2(units * price) }] };
    for (const m of ['2025-03', '2025-06', '2025-09', '2025-12', '2026-03', '2026-06'].filter(() => r.chance(0.7))) h = C.applyTick(h, C.CFG0, m, 1, dayOf(m)).holding;
    const x = C.holdingXirr(h, Date.parse('2026-12-18'));
    assert.ok(Math.abs(x) < 1e-4, `seed ${SEED} case ${i}: XIRR ${x} at a flat price`);
  }
});

test(`sweep: net worth is assets minus debts after any payments (seed ${SEED})`, () => {
  for (let i = 0; i < CASES / 3; i++) {
    const r = rng(caseSeed(i) ^ 0xBEEF), c = genCase(r);
    const { S } = run({ ...c, ops: c.ops.slice(0, r.int(0, c.ops.length)) });
    const st = { cfg: S.cfg, holdings: S.holdings, goals: {}, snaps: {}, paid: {}, tomb: {} };
    const f = C.figures(st, new Date('2026-12-18'));
    let A = 0, D = 0;
    for (const h of Object.values(S.holdings)) { const v = C.num(h.value) * (h.cur === 'USD' ? S.cfg.rates.USD : 1); if (h.kind === 'Loan') D += v; else A += v; }
    assert.ok(Math.abs(f.nw - (A - D)) < 0.01, `seed ${SEED} case ${i}: net worth ${f.nw}, assets minus debts ${A - D}`);
  }
});

test(`sweep: each month's payment is filed under that month, across the year end (seed ${SEED})`, () => {
  for (let i = 0; i < CASES / 3; i++) {
    const r = rng(caseSeed(i) ^ 0xD17);
    let h = { name: 'Fund', kind: 'Index fund', units: 100, price: 50, value: 5000, invested: 5000, monthly: 1000, link: { src: 'mf', code: '1' }, txns: [{ d: '2026-01-02', amt: 5000 }] };
    const recs = {};
    for (const m of MONTHS.filter(() => r.chance(0.7))) { const t = C.applyTick(h, C.CFG0, m, 1, dayOf(m)); h = t.holding; recs[m] = t.paid; }
    for (const m of r.shuffle(Object.keys(recs))) {
      h = C.undoTick(h, recs[m], C.CFG0); delete recs[m];
      const left = h.txns.filter(t => t.tick).map(t => t.tick).sort();
      assert.deepEqual(left, Object.keys(recs).sort(), `seed ${SEED} case ${i}: after unpaying ${m}`);
      assert.ok(h.txns.filter(t => t.tick).every(t => t.d.startsWith(t.tick)), `seed ${SEED} case ${i}: a payment dated outside its month`);
    }
  }
});

/* ---------- sync and backup round trips ---------- */
function genState(r, t0) {
  const s = { cfg: { ...C.CFG0, _t: t0 + r.int(0, 50) }, holdings: {}, goals: {}, snaps: {}, paid: {}, tomb: {} };
  for (let i = r.int(0, 5); i > 0; i--) { const id = 'h' + r.int(0, 6); s.holdings[id] = { ...genHolding(r), _t: t0 + r.int(0, 50) }; }
  for (let i = r.int(0, 2); i > 0; i--) { const id = 'g' + r.int(0, 3); s.goals[id] = { name: 'Goal ' + id, target: r.money(1e4, 1e7), _t: t0 + r.int(0, 50) }; }
  for (let i = r.int(0, 2); i > 0; i--) { const id = 'h' + r.int(0, 6); if (!s.holdings[id]) s.tomb['holdings/' + id] = t0 + r.int(0, 50); }
  return s;
}
const NOW = Date.parse('2026-12-18');
test(`sweep: two devices merging in either order end up identical, and merging again changes nothing (seed ${SEED})`, () => {
  for (let i = 0; i < CASES; i++) {
    const r = rng(caseSeed(i) ^ 0x5C), a = C.sanitizeState(genState(r, NOW - 1e6)), b = C.sanitizeState(genState(r, NOW - 1e6));
    const ab = C.merge(a, b, NOW), ba = C.merge(b, a, NOW);
    assert.deepEqual(ab, ba, `seed ${SEED} case ${i}: the two devices disagree`);
    assert.deepEqual(C.merge(ab, b, NOW), ab, `seed ${SEED} case ${i}: merging twice changed it`);
    assert.deepEqual(C.merge(a, a, NOW), C.merge(a, {}, NOW), `seed ${SEED} case ${i}: merging with itself changed it`);
    assert.deepEqual(C.sanitizeState(JSON.parse(JSON.stringify(ab))), ab, `seed ${SEED} case ${i}: the sync file doesn't read back the same`);
  }
});

test(`sweep: imported amounts and dates read back as written (seed ${SEED})`, () => {
  const ind = n => { const [i, d] = Math.abs(n).toFixed(2).split('.'); const last = i.slice(-3), rest = i.slice(0, -3); return (rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' : '') + last + '.' + d; };
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  for (let i = 0; i < CASES; i++) {
    const r = rng(caseSeed(i) ^ 0x1A), n = r.money(-9e7, 9e7);
    const forms = [ind(n) + (n < 0 ? '' : ''), (n < 0 ? '-' : '') + '₹' + ind(n), n < 0 ? `(${ind(n)})` : ind(n), n < 0 ? ind(n) + ' Dr' : ind(n) + ' Cr', String(n)];
    for (const f of forms) {
      const want = f === forms[0] && n < 0 ? -n : n;
      assert.equal(I.parseAmount(f), want, `seed ${SEED} case ${i}: "${f}"`);
    }
    const y = r.int(2000, 2030), mo = r.int(1, 12), d = r.int(1, 28), iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    for (const f of [iso, `${d}/${mo}/${y}`, `${String(d).padStart(2, '0')}-${MON[mo - 1]}-${y}`, `${MON[mo - 1]} ${d}, ${y}`]) assert.equal(I.parseDate(f), iso, `seed ${SEED} case ${i}: "${f}"`);
  }
});
