/* Wealth tracker: money math and data rules.
   Pure functions only: no page, no storage, no network. Loaded as a plain script in the
   browser (window.WT.calc) and with require() under `node --test`. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.WT = root.WT || {}; root.WT.calc = api; }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- constants ---------- */
  const GROUPS = ['Cash', 'Fixed income', 'Equity', 'Retirement', 'Real assets', 'Alternative', 'Other', 'Debt'];
  // tag marks a type the app treats specially; it survives the user renaming the type.
  const TYPES0 = [
    ['Cash / savings', 'Cash', 'cash'], ['Fixed deposit', 'Fixed income', 'fd'], ['Debt fund / bonds', 'Fixed income', 'mf'],
    ['Equity mutual fund', 'Equity', 'mf'], ['Index fund', 'Equity', 'mf'], ['Stocks', 'Equity', 'stock'], ['ETF', 'Equity', 'stock'],
    ['Retirement (EPF/PPF/NPS/401k)', 'Retirement', ''], ['Gold', 'Real assets', 'gold'], ['Real estate', 'Real assets', ''],
    ['Chit fund', 'Alternative', 'chit'], ['Crypto', 'Alternative', 'crypto'], ['Other', 'Other', ''],
    ['Loan', 'Debt', 'loan'], ['Credit card balance', 'Debt', 'card']
  ].map(([name, group, tag]) => ({ name, group, tag }));
  const LEGACY = { 'Retirement (EPF/PPF/NPS)': 'Retirement', 'Debt fund': 'Fixed income' };
  const CURS = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'AUD', 'CAD', 'JPY', 'CHF', 'SAR', 'QAR', 'NZD', 'HKD'];
  const REGIONS = ['India', 'US', 'Europe', 'UK', 'Global', 'Other'];
  const CFG0 = { base: 'INR', income: 0, essentials: 0, inflation: 5, coverTarget: 6, rates: {}, types: TYPES0, goldPremium: 6 };
  const COLS = ['holdings', 'goals', 'snaps', 'paid'];
  const DAY = 864e5;

  /* ---------- small helpers ---------- */
  const num = v => { const n = typeof v === 'number' ? v : parseFloat(v); return isFinite(n) ? n : 0; };
  const numOrNull = v => { if (v === '' || v == null) return null; const n = typeof v === 'number' ? v : parseFloat(v); return isFinite(n) ? n : null; };
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

  /* ---------- months ---------- */
  const ym = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  const isMonthKey = k => typeof k === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(k);
  const mIdx = k => { const [y, m] = String(k).split('-').map(Number); return y * 12 + (m - 1); };
  const keyOf = idx => Math.floor(idx / 12) + '-' + String((idx % 12) + 1).padStart(2, '0');
  const addMonths = (k, n) => keyOf(mIdx(k) + n);
  const mdiff = (k, cur) => mIdx(k) - mIdx(cur);

  /* ---------- rates ----------
     An asset's expected return is an effective annual rate, so a month is the 12th root:
     12% a year is 0.949% a month, not 1%. Loan rates in India are quoted as a nominal
     annual rate charged monthly, so a month is rate/12. */
  const assetMonthly = pct => { const r = num(pct); return r <= -100 ? -1 : Math.pow(1 + r / 100, 1 / 12) - 1; };
  const loanMonthly = pct => num(pct) / 1200;

  /* ---------- types and holdings ---------- */
  const typeList = cfg => (cfg && Array.isArray(cfg.types) && cfg.types.length ? cfg.types : TYPES0);
  const typeOf = (kind, cfg) => typeList(cfg).find(t => t && t.name === kind);
  const groupOf = (kind, cfg) => typeOf(kind, cfg)?.group || LEGACY[kind] || TYPES0.find(t => t.name === kind)?.group || 'Other';
  const tagOf = (kind, cfg) => { const t = typeOf(kind, cfg); if (t && typeof t.tag === 'string') return t.tag; return TYPES0.find(x => x.name === kind)?.tag || ''; };
  const regionOf = h => h.region || (h.market === 'US' ? 'US' : h.market === 'IN' ? 'India' : 'Other');
  const fxRate = (cur, cfg) => { const base = (cfg && cfg.base) || 'INR'; if (!cur || cur === base) return 1; const r = num((cfg.rates || {})[cur]); return r > 0 ? r : 0; };

  /* Last calendar month with a monthly payment, or '' when ongoing.
     Older data stored "stops after N months" with no start, so it is counted from the
     month the holding was last saved. */
  function endsOf(h) {
    if (isMonthKey(h.ends)) return h.ends;
    if (h.monthsLeft === '' || h.monthsLeft == null) return '';
    const t = num(h._t) || num(h.updated); if (!t) return '';
    return addMonths(ym(new Date(t)), Math.max(0, Math.round(num(h.monthsLeft))));
  }
  const activeIn = (h, key) => { const e = h.ends === undefined ? endsOf(h) : h.ends; return !e || mIdx(key) <= mIdx(e); };

  /* One holding in the main currency. Invested is "unknown" (null) when it was left blank
     or zero, so the gain is never inflated by counting a whole balance as profit. */
  function normHolding(id, h, cfg) {
    const grp = groupOf(h.kind, cfg), debt = grp === 'Debt', base = cfg.base || 'INR', cur = h.cur || base, fx = fxRate(cur, cfg);
    const inv = numOrNull(h.invested), known = !debt && inv != null && inv > 0;
    const ib = numOrNull(h.investedBase);
    const bi = !known ? null : cur === base ? inv : (ib != null && ib > 0 ? ib : inv * fx);
    return {
      ...h, id, grp, tag: tagOf(h.kind, cfg), debt, cur, fx, region: regionOf(h), ends: endsOf(h),
      bv: num(h.value) * fx, bi, biApprox: known && cur !== base && !(ib > 0), bm: num(h.monthly) * fx,
      mine: debt ? true : h.mine !== false
    };
  }
  const holdingsOf = (state) => Object.entries(state.holdings || {}).map(([id, h]) => normHolding(id, h, state.cfg || CFG0));

  /* ---------- projection ----------
     Month m (1..n) is the m-th calendar month from now, starting with this one; money goes
     in at the end of each month after that month's growth. opt:
       cur: this month (YYYY-MM)        step: yearly % rise of contributions (not loan EMIs)
       flat: no growth on assets        noContrib: no monthly payments
       extra/er: extra monthly amount and its annual return
       lumps: [{amt, m, r}]             skip: Set of holding ids already paid this month
       redirect/rr: once a loan is cleared, its EMI keeps being saved at annual return rr */
  function sim(hs, n, opt = {}) {
    const cur = opt.cur || ym(new Date()), c0 = mIdx(cur), skip = opt.skip || new Set();
    const v = hs.map(h => h.bv), rate = hs.map(h => h.debt ? loanMonthly(h.rate) : (opt.flat ? 0 : assetMonthly(h.rate)));
    const lumps = (opt.lumps || []).map(l => ({ ...l, v: 0, mr: opt.flat ? 0 : assetMonthly(l.r) }));
    const er = opt.flat ? 0 : assetMonthly(opt.er || 0), rr = opt.flat ? 0 : assetMonthly(opt.rr || 0);
    let extra = 0, freed = 0;
    const tot = () => hs.reduce((a, h, i) => a + (h.debt ? -v[i] : v[i]), 0) + lumps.reduce((a, l) => a + l.v, 0) + extra + freed;
    const out = [tot()];
    for (let m = 1; m <= n; m++) {
      const sf = Math.pow(1 + num(opt.step) / 100, Math.floor((m - 1) / 12)), key = keyOf(c0 + m - 1);
      let left = 0;
      hs.forEach((h, i) => {
        const pay = opt.noContrib || !activeIn(h, key) || (m === 1 && skip.has(h.id)) ? 0 : h.bm * (h.debt ? 1 : sf);
        if (h.debt) {
          const owed = v[i] * (1 + rate[i]);
          if (owed <= pay) { left += pay - owed; v[i] = 0; } else v[i] = owed - pay;
        } else v[i] = v[i] * (1 + rate[i]) + pay;
      });
      lumps.forEach(l => { l.v *= 1 + l.mr; if (m === l.m) l.v += num(l.amt); });
      if (opt.extra) extra = extra * (1 + er) + num(opt.extra) * sf;
      if (opt.redirect) freed = freed * (1 + rr) + left;
      out.push(tot());
    }
    return out;
  }
  /* Average annual return weighted by where money is (bv) or where new money goes (bm). */
  function wrate(hs, by = 'bv') {
    const a = hs.filter(h => !h.debt), w = a.reduce((s, h) => s + Math.max(0, h[by]), 0);
    return w > 0 ? a.reduce((s, h) => s + num(h.rate) * Math.max(0, h[by]), 0) / w : 0;
  }

  /* ---------- goals ---------- */
  // Percentage of each holding promised to this goal. Older goals linked whole holdings.
  function goalAlloc(g) {
    if (g.alloc && typeof g.alloc === 'object') {
      const o = {}; for (const [k, v] of Object.entries(g.alloc)) { const p = clamp(num(v), 0, 100); if (p > 0) o[k] = p; } return o;
    }
    const o = {}; (Array.isArray(g.holdings) ? g.holdings : []).forEach(id => { o[id] = 100; }); return o;
  }
  // A goal's share of each holding, as scaled holdings. A net worth goal takes everything
  // that is yours, loans included, so debts count against it.
  function goalParts(g, hs) {
    if (g.allMine) return hs.filter(h => h.mine);
    const al = goalAlloc(g);
    return hs.filter(h => !h.debt && al[h.id] > 0).map(h => { const s = al[h.id] / 100; return { ...h, bv: h.bv * s, bm: h.bm * s, share: s }; });
  }
  // How much of each holding all goals together have promised, in %.
  function allocUse(goals) {
    const use = {};
    goals.filter(g => !g.allMine).forEach(g => { for (const [id, p] of Object.entries(goalAlloc(g))) use[id] = (use[id] || 0) + p; });
    return use;
  }
  /* ctx: {cur, inflation, skip}. The target is in today's money when g.real is true, so it
     grows with inflation up to the deadline. The verdict comes from the projection itself. */
  function goalPlan(g, hs, ctx = {}) {
    const cur = ctx.cur || ym(new Date()), infl = num(ctx.inflation), parts = goalParts(g, hs);
    const target = num(g.target), real = !!g.real;
    const targetAt = m => real ? target * Math.pow(1 + infl / 100, m / 12) : target;
    const assets = parts.filter(h => !h.debt);
    const now = parts.reduce((a, h) => a + (h.debt ? -h.bv : h.bv), 0);
    const monthly = assets.reduce((a, h) => a + (activeIn(h, cur) ? h.bm : 0), 0);
    const er = assets.some(h => h.bm > 0) ? wrate(assets, 'bm') : wrate(assets, 'bv');
    const lm = isMonthKey(g.lumpMonth) ? mdiff(g.lumpMonth, cur) + 1 : 0;
    const lumpOn = !!g.lumpOn && num(g.lumpAmt) > 0 && lm >= 1;
    const lumps = lumpOn ? [{ amt: num(g.lumpAmt), m: lm, r: er }] : [];
    const base = { cur, lumps, skip: ctx.skip, redirect: !!g.allMine, rr: er };
    const H = 600, path = sim(parts, H, base);
    let eta = -1; for (let m = 0; m <= H; m++) if (path[m] >= targetAt(m) && target > 0) { eta = m; break; }
    const hasBy = isMonthKey(g.by), n = hasBy ? mdiff(g.by, cur) + 1 : null;
    const res = { parts, now, target, real, monthly, er, eta, n, lumpOn, need: null, projected: null, onTrack: null, extraNeeded: null, passed: false, linked: parts.length > 0 };
    res.targetNow = targetAt(0);
    if (hasBy && n < 1) res.passed = true;
    if (hasBy && n >= 1) {
      res.need = targetAt(n); res.projected = path[n]; res.onTrack = res.projected >= res.need - 0.5;
      if (!res.onTrack) {
        const at = x => sim(parts, n, { ...base, extra: x, er })[n];
        let lo = 0, hi = Math.max(1000, (res.need - res.projected) / n);
        for (let i = 0; i < 60 && at(hi) < res.need; i++) hi *= 2;
        for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (at(mid) >= res.need) hi = mid; else lo = mid; }
        res.extraNeeded = hi;
      } else res.extraNeeded = 0;
    }
    const goalVal = res.need != null ? res.need : res.targetNow;
    res.progress = goalVal > 0 ? clamp(now / goalVal, 0, 1) : 0;
    return res;
  }

  /* ---------- loans ---------- */
  // One EMI: interest for the month is charged first, the rest repays principal.
  function emiTick(owed, ratePct, emi) {
    const interest = num(owed) * loanMonthly(ratePct), pay = Math.min(num(emi), num(owed) + interest);
    return { interest, principal: pay - interest, owed: Math.max(0, num(owed) + interest - pay), paid: pay };
  }
  // Months to clear a loan and the interest paid on the way; months is -1 if it never clears.
  function amortize(owed, ratePct, emi, extra = 0, max = 1200) {
    let o = num(owed), m = 0, interest = 0; const pay = num(emi) + num(extra);
    if (o <= 0) return { months: 0, interest: 0 };
    if (pay <= o * loanMonthly(ratePct)) return { months: -1, interest: Infinity };
    while (o > 0.005 && m < max) { const t = emiTick(o, ratePct, pay); interest += t.interest; o = t.owed; m++; }
    return o > 0.005 ? { months: -1, interest: Infinity } : { months: m, interest };
  }
  function emiFor(principal, ratePct, months) {
    const r = loanMonthly(ratePct), n = Math.max(1, Math.round(num(months)));
    return r ? num(principal) * r * Math.pow(1 + r, n) / (Math.pow(1 + r, n) - 1) : num(principal) / n;
  }

  /* ---------- monthly payments ----------
     Ticking a payment changes the holding by what actually happened: an investment grows by
     the amount, a loan shrinks only by the principal part of the EMI. The record keeps the
     exact changes so unticking undoes them. */
  // Value of a holding priced from its units (fund NAV, share price, gold per gram), or null.
  function linkedRaw(h, cfg) {
    const p = num(h.price); if (!h.link || !(p > 0)) return null;
    const u = num(h.units);
    return h.link.src === 'gold' ? u * (num(h.link.carat) || 24) / 24 * p * (1 + num((cfg || CFG0).goldPremium) / 100) : u * p;
  }
  function linkedValue(h, cfg) { const v = linkedRaw(h, cfg); return v == null ? null : round2(v); }
  /* Daily interest, the way slice atom pays it: on each day's closing balance, credited every
     day, actual days (366 in a leap year). Growth of 1 rupee from day `from` to day `to`. */
  const leapYear = y => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  function dailyGrowth(rate, from, to) {
    const r = num(rate) / 100; let t = Date.parse(from + 'T00:00:00Z'); const end = Math.min(Date.parse(to + 'T00:00:00Z'), t + 60 * 366 * DAY);
    if (!(r > 0) || !isFinite(t) || !isFinite(end)) return 1;
    let g = 1; for (; t < end; t += DAY) g *= 1 + r / (leapYear(new Date(t).getUTCFullYear()) ? 366 : 365);
    return g;
  }
  const daily = h => !!(h && h.link && h.link.src === 'daily');
  // Bring a daily-interest balance up to `today` (YYYY-MM-DD). Anything else is returned as is.
  function accrue(h, today) {
    if (!daily(h) || !h.asOf || !(today > h.asOf)) return h;
    return { ...h, value: round2(num(h.value) * dailyGrowth(h.rate, h.asOf, today)), asOf: today };
  }
  function applyTick(h, cfg, month, of, date) {
    const day = date || new Date().toISOString().slice(0, 10);
    if (daily(h)) h = accrue(h, day);
    const debt = groupOf(h.kind, cfg) === 'Debt', amt = num(h.monthly), nh = { ...h };
    const rec = { m: month, amt, of: num(of) };
    if (daily(h)) rec.d = h.asOf && h.asOf > day ? h.asOf : day;
    if (debt) {
      const t = emiTick(h.value, h.rate, amt);
      nh.value = round2(t.owed); rec.interest = round2(t.interest); rec.principal = round2(num(h.value) - nh.value);
    } else {
      nh.value = round2(num(h.value) + amt); rec.valueAdded = amt;
      // A priced holding buys units at the last known price, so a refresh or an untick keeps it right.
      // Before its first price arrives, the value per unit stands in for the price.
      let per = num(h.units) > 0 ? linkedRaw({ ...h, units: 1 }, cfg) : null;
      if (!(per > 0) && h.link && num(h.units) > 0 && num(h.value) > 0) per = num(h.value) / num(h.units);
      if (per > 0 && amt > 0) { const u = amt / per; nh.units = num(h.units) + u; rec.unitsAdded = u; }
      // Holdings with a transaction history get the payment as a dated flow, so XIRR stays honest.
      if (Array.isArray(h.txns) && h.txns.length && amt > 0) { nh.txns = [...h.txns, { d: date || new Date().toISOString().slice(0, 10), amt, tick: month }]; rec.txn = 1; }
      const inv = numOrNull(h.invested);
      if (inv != null && inv > 0) {
        nh.invested = round2(inv + amt); rec.invAdded = amt;
        const base = cfg.base || 'INR', cur = h.cur || base;
        if (cur !== base) {
          const fx = fxRate(cur, cfg), ib = numOrNull(h.investedBase);
          // Only a holding that keeps its cost in the main currency gets this payment's cost added;
          // otherwise the cost stays an estimate at today's rate, and an untick leaves it as it was.
          if (fx > 0 && ib != null && ib > 0) { nh.investedBase = round2(ib + amt * fx); rec.invBaseAdded = round2(nh.investedBase - ib); }
        }
      }
    }
    return { holding: nh, paid: rec };
  }
  function undoTick(h, rec, cfg) {
    const debt = groupOf(h.kind, cfg) === 'Debt', nh = { ...h };
    if (debt) nh.value = round2(num(h.value) + (rec.principal != null ? num(rec.principal) : num(rec.amt)));
    else {
      const lv = rec.unitsAdded != null && h.link ? linkedValue({ ...h, units: Math.max(0, num(h.units) - num(rec.unitsAdded)) }, cfg) : null;
      if (rec.unitsAdded != null) nh.units = Math.max(0, num(h.units) - num(rec.unitsAdded));
      // Units bought are removed at today's price; otherwise the amount added is taken off.
      // A daily-interest payment comes off with the interest it earned since it went in.
      const grown = num(rec.valueAdded != null ? rec.valueAdded : rec.amt) * (daily(h) && rec.d && h.asOf ? dailyGrowth(h.rate, rec.d, h.asOf) : 1);
      nh.value = lv != null ? lv : round2(Math.max(0, num(h.value) - grown));
      if (rec.invAdded != null) nh.invested = round2(Math.max(0, num(h.invested) - num(rec.invAdded)));
      else if (rec.valueAdded == null && numOrNull(h.invested) > 0) nh.invested = round2(Math.max(0, num(h.invested) - num(rec.amt)));
      if (rec.invBaseAdded != null && numOrNull(h.investedBase) != null) nh.investedBase = round2(Math.max(0, num(h.investedBase) - num(rec.invBaseAdded)));
      if (rec.txn && Array.isArray(h.txns)) { const i = h.txns.map(t => t && t.tick).lastIndexOf(rec.m); if (i >= 0) nh.txns = h.txns.filter((_, j) => j !== i); }
    }
    return nh;
  }
  const round2 = x => Math.round(num(x) * 100) / 100;

  /* ---------- returns ---------- */
  // Annualised return of dated cash flows. Money you put in is negative, money out (or the
  // value today) positive. Returns null when it can't be worked out.
  function xirr(flows) {
    const f = (flows || []).filter(x => isFinite(x.a) && x.a !== 0 && isFinite(x.t)).sort((a, b) => a.t - b.t);
    if (f.length < 2 || !f.some(x => x.a < 0) || !f.some(x => x.a > 0)) return null;
    const t0 = f[0].t, yrs = x => (x.t - t0) / (365 * DAY);
    if (yrs(f[f.length - 1]) < 1 / 365) return null;
    const npv = r => f.reduce((s, x) => s + x.a / Math.pow(1 + r, yrs(x)), 0);
    let lo = -0.9999, hi = 10, flo = npv(lo), fhi = npv(hi);
    if (flo * fhi > 0) return null;
    for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2, fm = npv(mid); if (Math.abs(fm) < 1e-7) return mid; if (flo * fm < 0) { hi = mid; fhi = fm; } else { lo = mid; flo = fm; } }
    return (lo + hi) / 2;
  }
  function holdingXirr(h, now = Date.now()) {
    if (!Array.isArray(h.txns) || !h.txns.length) return null;
    const flows = h.txns.map(t => ({ t: Date.parse(t.d), a: -num(t.amt) })).filter(x => isFinite(x.t));
    flows.push({ t: now, a: num(h.value) });
    return xirr(flows);
  }

  /* ---------- the big numbers ---------- */
  function figures(state, now = new Date()) {
    const cfg = state.cfg || CFG0, cur = ym(now), hs = holdingsOf(state);
    const mine = hs.filter(h => h.mine), assets = mine.filter(h => !h.debt), debts = hs.filter(h => h.debt);
    const A = sum(assets, 'bv'), D = sum(debts, 'bv');
    const known = assets.filter(h => h.bi != null), inv = sum(known, 'bi'), knownVal = sum(known, 'bv');
    const m1 = h => activeIn(h, cur) ? h.bm : 0, s1 = arr => arr.reduce((a, h) => a + m1(h), 0);
    const ef = sum(hs.filter(h => h.ef && !h.debt), 'bv'), ess = num(cfg.essentials);
    return {
      hs, mine, assets, debts, A, D, nw: A - D, inv, knownVal, gain: knownVal - inv, gainPct: inv > 0 ? (knownVal - inv) / inv * 100 : null,
      unknownInv: assets.filter(h => h.bi == null && h.bv > 0), approxInv: known.some(h => h.biApprox),
      ef, cover: ess ? ef / ess : null, into: s1(assets), fromPay: s1(assets.filter(h => h.fromPay)),
      otherPay: s1(hs.filter(h => !h.mine && h.fromPay)), other: sum(hs.filter(h => !h.mine), 'bv'),
      emi: s1(debts), missingFx: [...new Set(hs.filter(h => !h.fx).map(h => h.cur))], cur
    };
  }
  const sum = (arr, k) => arr.reduce((a, h) => a + num(h[k]), 0);
  function breakdown(list, key) {
    const m = {}; list.forEach(h => { const k = key(h); m[k] = (m[k] || 0) + h.bv; });
    return Object.entries(m).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
  }
  function snapshot(F, cfg, at = Date.now()) {
    const by = {}; F.assets.forEach(h => { by[h.grp] = round2((by[h.grp] || 0) + h.bv); });
    return { nw: round2(F.nw), A: round2(F.A), D: round2(F.D), inv: round2(F.inv), cur: cfg.base || 'INR', at, by };
  }

  /* ---------- currency ---------- */
  // Rates are "1 X = r main currency". Changing the main currency re-expresses them; returns
  // null if the new currency's own rate is unknown, so nothing is silently misread.
  function rebaseRates(rates, oldBase, newBase) {
    if (oldBase === newBase) return { ...rates };
    const k = num(rates[newBase]); if (!(k > 0)) return null;
    const out = {};
    for (const [c, r] of Object.entries(rates)) if (c !== newBase && num(r) > 0) out[c] = num(r) / k;
    out[oldBase] = 1 / k;
    return out;
  }

  /* ---------- health checks and next step ---------- */
  const fmtFns = { money: x => String(Math.round(x)), short: x => String(Math.round(x)), pct: x => (Math.round(x * 10) / 10) + '%' };
  function checks(state, F, ctx = {}) {
    const f = ctx.fmt || fmtFns, money = f.money, short = f.short, pct = f.pct;
    const cfg = state.cfg || CFG0, c = [], inc = num(cfg.income), ess = num(cfg.essentials), ct = num(cfg.coverTarget) || 6, infl = num(cfg.inflation), now = ctx.now || Date.now();
    if (!F.hs.length) return c;
    const add = (lvl, title, body, id) => c.push({ lvl, title, body, id: id || title });
    if (F.missingFx.length) add('bad', `Exchange rate missing for ${F.missingFx.join(', ')}`, `Holdings in ${F.missingFx.join(', ')} count as zero until a rate is set. Turn on live rates or enter one in Settings.`, 'fx');
    if (!F.hs.some(h => h.ef)) add('bad', 'No emergency fund marked', 'Edit the savings account you keep for emergencies and tick "Part of my emergency fund". If you don\'t have one, that is the first thing to build.', 'ef0');
    if (!ess) add('warn', 'Set your monthly essentials', 'Without them the app can\'t tell you how many months your emergency fund would last.', 'ess');
    else if (F.hs.some(h => h.ef)) {
      const cv = F.cover.toFixed(1);
      if (F.cover < 1) add('bad', `Emergency cover: ${cv} months`, `You could pay essentials for about ${Math.round(F.cover * 30)} days if income stopped. Nothing else here matters more until this reaches 3 months (${short(ess * 3)}).`, 'cover');
      else if (F.cover < 3) add('bad', `Emergency cover: ${cv} months`, `Still fragile. Get to 3 months (${short(ess * 3)}) before adding any new investment.`, 'cover');
      else if (F.cover < ct) add('warn', `Emergency cover: ${cv} of ${ct} months`, `Past the danger zone. Finish to ${short(ess * ct)}, then move that monthly amount into long-term investing.`, 'cover');
      else add('ok', `Emergency cover: ${cv} months`, 'Done. Stop adding to it, and move that monthly amount into long-term investing.', 'cover');
    }
    F.debts.filter(h => num(h.rate) >= 12 && h.bv > 0).forEach(h => add('bad', `${h.name} charges ${pct(num(h.rate))} a year`, `Paying it off is a guaranteed ${pct(num(h.rate))} return, which no investment reliably beats. Put spare money here before any new investing, once you have one month of cover.`, 'costly_' + h.id));
    F.debts.filter(h => h.bv > 0 && h.bm > 0 && h.bm <= h.bv * loanMonthly(h.rate)).forEach(h => add('bad', `${h.name}: the payment doesn't cover the interest`, 'The balance grows every month at this payment. Raise the payment or check the rate.', 'negam_' + h.id));
    if (inc) {
      const r = F.fromPay / inc * 100;
      if (r < 20) add('bad', `You save ${pct(r)} of your take-home pay`, `${money(F.fromPay)} of ${money(inc)}. Below 20%, one bad year can wipe out your progress. Send every raise straight into savings.`, 'rate');
      else if (r < 30) add('warn', `You save ${pct(r)} of your take-home pay`, 'Decent. Push to 30% with your next raise, and don\'t let spending grow with your salary.', 'rate');
      else add('ok', `You save ${pct(r)} of your take-home pay`, 'Strong. Protect it when your income rises.', 'rate');
      if (F.emi / inc > 0.4) add('bad', `Loan payments take ${pct(F.emi / inc * 100)} of your pay`, 'Above 40% leaves you very little room for error. Don\'t take on any new debt.', 'emi');
    }
    if (F.otherPay > 0 && inc) add('warn', `${money(F.otherPay)} a month goes to money that isn't yours`, 'It is left out of your net worth on purpose, so plan as if that money is gone.', 'other');
    F.hs.filter(h => h.tag === 'chit').forEach(h => {
      const e = h.ends; const left = e ? Math.max(0, mdiff(e, F.cur) + 1) : null;
      add('warn', `${h.name}: ${short(h.bv)} paid in${left ? `, ${left} months and ${short(left * h.bm)} still to go` : ''}`, 'A chit has no deposit insurance, and trusting the organiser isn\'t legal protection. Keep a written record of every payment and the full list of members.', 'chit_' + h.id);
    });
    if (F.cover != null && F.cover < 3) {
      const eq = F.assets.filter(h => (h.grp === 'Equity' || h.tag === 'crypto') && h.bm > 0 && activeIn(h, F.cur));
      if (eq.length) add('warn', `${money(eq.reduce((a, h) => a + h.bm, 0))} a month goes into ${eq.length > 1 ? 'equity' : eq[0].name} before your emergency fund is ready`, 'If an emergency hits during a market fall, you\'d sell at a loss. Pausing until you reach 3 months of cover gets you there faster.', 'eqfirst');
    }
    F.hs.filter(h => h.ef && !h.debt && num(h.rate) > 0 && num(h.rate) <= infl).forEach(h => add('ok', `${h.name} earns ${pct(num(h.rate))}, about inflation`, 'Fine for an emergency fund. Its job is to be there, not to grow. Don\'t park long-term money here.', 'efrate_' + h.id));
    const stale = F.hs.filter(h => !h.updated || (now - num(h.updated)) > 45 * DAY);
    if (stale.length) add('warn', `${stale.length} value${stale.length > 1 ? 's are' : ' is'} more than 45 days old`, `${stale.slice(0, 6).map(h => h.name).join(', ')}${stale.length > 6 ? '…' : ''}. Refresh prices or use Update values.`, 'stale');
    if (F.unknownInv.length) add('warn', `${F.unknownInv.length} holding${F.unknownInv.length > 1 ? 's have' : ' has'} no amount invested`, 'They are left out of your gain, so it isn\'t overstated. Add what you put in to see their return.', 'inv');
    const over = Object.entries(allocUse(Object.values(state.goals || {}))).filter(([id, p]) => p > 100.5 && state.holdings[id]);
    over.forEach(([id, p]) => add('bad', `${state.holdings[id].name} is promised ${Math.round(p)}% to your goals`, 'More than all of it, so those goals look better funded than they are. Lower the shares in the goals that use it.', 'over_' + id));
    const eq = F.assets.filter(h => h.grp === 'Equity'), regs = [...new Set(eq.map(h => h.region))];
    if (eq.length && regs.length === 1 && regs[0] !== 'Global') add('ok', `All your equity is in ${regs[0]}`, 'Fine at this stage. Once your emergency fund is done, consider 20–30% of equity outside it.', 'region');
    if (!ctx.syncOn && !(now - num(ctx.lastBackup) < 35 * DAY)) add('warn', 'Your data lives only in this browser', 'Clearing browser data or losing this phone wipes it. Turn on sync, or download a backup now and then.', 'backup');
    const order = { bad: 0, warn: 1, ok: 2 }; return c.sort((a, b) => order[a.lvl] - order[b.lvl]);
  }

  function nextStep(state, F, ctx = {}) {
    const f = ctx.fmt || fmtFns, money = f.money, pct = f.pct, label = ctx.label || (m => `in ${m} months`);
    const cfg = state.cfg || CFG0, ess = num(cfg.essentials), ct = num(cfg.coverTarget) || 6;
    const efH = F.hs.filter(h => h.ef && !h.debt), efM = efH.reduce((a, h) => a + (activeIn(h, F.cur) ? h.bm : 0), 0);
    if (!F.hs.length) return null;
    if (F.missingFx.length) return { title: 'Set your exchange rates', body: 'Foreign holdings count as zero until you do.', go: 'settings' };
    if (!efH.length) return { title: 'Mark your emergency fund', body: 'Tick "Part of my emergency fund" on that account.', go: 'holdings' };
    if (!ess) return { title: 'Enter your monthly essentials', body: 'Rent, EMIs, bills and insurance.', go: 'settings' };
    const costly = F.debts.filter(h => num(h.rate) >= 12 && h.bv > 0).sort((a, b) => num(b.rate) - num(a.rate))[0];
    if (costly && F.cover >= 1) return { title: `Pay down ${costly.name} first`, body: `It costs ${pct(num(costly.rate))} a year. Paying it off is a guaranteed return.`, go: 'plan' };
    for (const t of [1, 3, ct]) if (F.cover < t) {
      const need = ess * t - F.ef, m = sim(efH, 600, { cur: F.cur, skip: ctx.skip }).findIndex(x => x >= ess * t);
      return {
        title: efM ? `Put ${money(efM)} into your emergency fund this month` : 'Set a monthly amount for your emergency fund',
        body: `You have ${F.cover.toFixed(1)} months of cover. ${money(need)} more gets you to ${t} month${t > 1 ? 's' : ''}` + (efM ? (m > 0 ? `, ${label(m)} at this pace.` : '.') : '. With nothing going in each month, it never gets there.') + (t <= 3 ? ' Until then, this comes before any new investment.' : ''), go: 'holdings'
      };
    }
    if (efM > 0) return { title: 'Your emergency fund is full. Redirect its monthly amount', body: `Move the ${money(efM)} a month into long-term investing, such as an index fund.`, go: 'holdings' };
    const pend = (ctx.pending || []);
    if (pend.length) return { title: `${pend.length} payment${pend.length > 1 ? 's' : ''} still to make this month`, body: pend.map(h => h.name).join(', ') + '.', go: 'home' };
    if (ctx.stale) return { title: 'Refresh your values', body: 'Some values are over a month old.', go: 'holdings' };
    return { title: 'You\'re on plan this month', body: 'Nothing to do until next month. Don\'t tinker. Consistency is the whole game.' };
  }

  /* ---------- data safety: validation, merge ---------- */
  const ID_RE = /^[\w-]{1,80}$/;
  const validId = id => typeof id === 'string' && ID_RE.test(id);
  const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  // Copy only plain JSON data, with a depth and size limit; drops anything odd.
  function clean(v, depth = 0) {
    if (v == null) return v === null ? null : undefined;
    const t = typeof v;
    if (t === 'number') return isFinite(v) ? v : 0;
    if (t === 'boolean') return v;
    if (t === 'string') return v.length > 4000 ? v.slice(0, 4000) : v;
    if (depth > 4) return undefined;
    if (Array.isArray(v)) return v.slice(0, 5000).map(x => clean(x, depth + 1)).filter(x => x !== undefined);
    if (t === 'object') {
      const o = {}; for (const [k, x] of Object.entries(v)) { if (BAD_KEYS.has(k) || k.length > 80) continue; const c = clean(x, depth + 1); if (c !== undefined) o[k] = c; }
      return o;
    }
    return undefined;
  }
  const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
  /* Turns anything (a backup, a sync file) into a safe state: every collection a plain
     object, every id matching ^[\w-]+$, every item plain data. Throws if it isn't a state. */
  function sanitizeState(raw) {
    if (!isObj(raw)) throw new Error('Not a wealth tracker file.');
    const out = { cfg: null, tomb: {} };
    if (isObj(raw.cfg)) {
      const c = clean(raw.cfg); const cfg = { ...CFG0, ...c };
      if (!CURS.includes(cfg.base) && !/^[A-Z]{3}$/.test(cfg.base)) cfg.base = 'INR';
      cfg.rates = isObj(c.rates) ? Object.fromEntries(Object.entries(c.rates).filter(([k, x]) => /^[A-Z]{3}$/.test(k) && num(x) > 0).map(([k, x]) => [k, num(x)])) : {};
      cfg.types = Array.isArray(c.types) ? c.types.filter(t => isObj(t) && typeof t.name === 'string' && t.name.trim()).map(t => ({ name: t.name.slice(0, 80), group: GROUPS.includes(t.group) ? t.group : 'Other', ...(typeof t.tag === 'string' ? { tag: t.tag.slice(0, 20) } : {}) })) : TYPES0;
      if (!cfg.types.length) cfg.types = TYPES0;
      out.cfg = cfg;
    }
    for (const col of COLS) {
      out[col] = {};
      if (!isObj(raw[col])) continue;
      for (const [id, v] of Object.entries(raw[col])) {
        if (!validId(id) || !isObj(v)) continue;
        const item = clean(v);
        if (col === 'goals' && isObj(item.alloc)) item.alloc = Object.fromEntries(Object.entries(item.alloc).filter(([k]) => validId(k)));
        if (col === 'goals' && Array.isArray(item.holdings)) item.holdings = item.holdings.filter(validId);
        if (col === 'snaps' && !isMonthKey(id)) continue;
        out[col][id] = item;
      }
    }
    if (isObj(raw.tomb)) for (const [k, t] of Object.entries(raw.tomb)) { const [col, id] = k.split('/'); if (COLS.includes(col) && validId(id) && num(t) > 0) out.tomb[k] = num(t); }
    return out;
  }
  /* Two copies merge item by item: the newer change (_t) wins, and a delete (tombstone)
     beats any edit made before it. */
  function merge(a, b, now = Date.now()) {
    const out = { cfg: null, tomb: { ...(a.tomb || {}) } };
    for (const [k, t] of Object.entries(b.tomb || {})) out.tomb[k] = Math.max(num(out.tomb[k]), num(t));
    // Same time on both devices: both pick the same copy, so they agree instead of swapping forever.
    const canon = o => JSON.stringify(o, (k, v) => isObj(v) ? Object.keys(v).sort().reduce((r, x) => (r[x] = v[x], r), {}) : v);
    const pick = (x, y) => !x ? y : !y ? x : num(y._t) > num(x._t) ? y : num(y._t) < num(x._t) ? x : canon(y) > canon(x) ? y : x;
    out.cfg = pick(a.cfg && a.cfg._t ? a.cfg : null, b.cfg && b.cfg._t ? b.cfg : null) || a.cfg || b.cfg || { ...CFG0 };
    for (const c of COLS) {
      out[c] = {}; const A = a[c] || {}, B = b[c] || {};
      for (const id of new Set([...Object.keys(A), ...Object.keys(B)])) {
        if (!validId(id)) continue;
        const r = pick(A[id], B[id]), dt = num(out.tomb[c + '/' + id]);
        if (r && (!dt || num(r._t) > dt)) out[c][id] = r;
      }
    }
    const cut = now - 365 * DAY; for (const k in out.tomb) if (out.tomb[k] < cut) delete out.tomb[k];
    return out;
  }

  /* ---------- formatting ---------- */
  const loc = c => c === 'INR' ? 'en-IN' : undefined;
  function money(n, c = 'INR') {
    n = num(n);
    try { return new Intl.NumberFormat(loc(c), { style: 'currency', currency: c, maximumFractionDigits: Math.abs(n) < 100 && n % 1 ? 2 : 0 }).format(n); }
    catch (e) { return c + ' ' + Math.round(n); }
  }
  function short(n, c = 'INR') {
    n = num(n); const a = Math.abs(n), s = n < 0 ? '−' : '';
    if (c === 'INR') {
      const f = (x, d) => x.toFixed(d).replace(/\.?0+$/, '');
      if (a >= 1e7) return s + '₹' + f(a / 1e7, 2) + 'Cr'; if (a >= 1e5) return s + '₹' + f(a / 1e5, 2) + 'L'; if (a >= 1e3) return s + '₹' + f(a / 1e3, 1) + 'k'; return s + '₹' + Math.round(a);
    }
    try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: c, notation: 'compact', maximumFractionDigits: 1 }).format(n); } catch (e) { return c + ' ' + Math.round(n); }
  }
  const pct = n => (isFinite(n) ? (Math.abs(n) < 10 && Math.round(n * 100) % 10 ? Math.round(n * 100) / 100 : Math.round(n * 10) / 10) : 0) + '%';

  return {
    GROUPS, TYPES0, LEGACY, CURS, REGIONS, CFG0, COLS, DAY,
    num, numOrNull, clamp, round2, ym, isMonthKey, mIdx, keyOf, addMonths, mdiff,
    assetMonthly, loanMonthly, typeList, groupOf, tagOf, regionOf, fxRate, endsOf, activeIn, normHolding, holdingsOf,
    sim, wrate, goalAlloc, goalParts, allocUse, goalPlan,
    emiTick, amortize, emiFor, linkedValue, dailyGrowth, accrue, applyTick, undoTick, xirr, holdingXirr,
    figures, breakdown, snapshot, rebaseRates, checks, nextStep,
    validId, clean, sanitizeState, merge, money, short, pct
  };
});
