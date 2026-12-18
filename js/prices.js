/* Wealth tracker: live prices from free public sources.
   Each source sees only what it needs to answer: a fund code, a stock symbol or a currency,
   plus your IP address, as any website does. None of them ever receives an amount you own. */
(function (root, factory) {
  const api = factory(root.WT && root.WT.calc || (typeof require === 'function' ? require('./calc.js') : null));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.WT = root.WT || {}; root.WT.prices = api; }
})(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  const SOURCES = {
    mf: { host: 'https://api.mfapi.in', name: 'MFapi.in', site: 'https://www.mfapi.in', what: 'mutual fund NAVs (from AMFI)', sees: 'the AMFI codes of your funds' },
    fx: { host: 'https://open.er-api.com', name: 'ExchangeRate-API', site: 'https://www.exchangerate-api.com', what: 'exchange rates, updated daily', sees: 'your main currency' },
    gold: { host: 'https://xaus.com', name: 'xaus.com', site: 'https://xaus.com', what: 'the international gold spot price', sees: 'your main currency' },
    stock: { host: 'https://www.alphavantage.co', name: 'Alpha Vantage', site: 'https://www.alphavantage.co', what: 'end-of-day stock prices (needs your free key)', sees: 'your stock symbols and your key' }
  };

  async function getJSON(url, opt = {}) {
    const f = opt.fetch || (typeof fetch === 'function' ? fetch : null);
    if (!f) throw new Error('No network in this browser.');
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const t = ctl ? setTimeout(() => ctl.abort(), opt.timeout || 12000) : null;
    try {
      const r = await f(url, { signal: ctl && ctl.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      if (e && e.name === 'AbortError') throw new Error('timed out');
      throw e;
    } finally { if (t) clearTimeout(t); }
  }
  const ddmmyyyy = s => { const m = String(s || '').match(/^(\d{2})-(\d{2})-(\d{4})$/); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };

  /* ---------- mutual funds: mfapi.in ---------- */
  function parseMfLatest(j) {
    const row = j && Array.isArray(j.data) && j.data[0];
    const nav = row ? parseFloat(row.nav) : NaN;
    if (!(nav > 0)) throw new Error('no NAV in the reply');
    return { nav, date: ddmmyyyy(row.date), name: j.meta && j.meta.scheme_name || '' };
  }
  const mfLatest = (code, opt) => getJSON(`${SOURCES.mf.host}/mf/${encodeURIComponent(code)}/latest`, opt).then(parseMfLatest);
  async function mfSearch(q, opt) {
    const j = await getJSON(`${SOURCES.mf.host}/mf/search?q=${encodeURIComponent(q)}`, opt);
    return (Array.isArray(j) ? j : []).filter(x => x && x.schemeCode && x.schemeName).slice(0, 30).map(x => ({ code: String(x.schemeCode), name: String(x.schemeName) }));
  }
  // Picks the best search result for a scheme name from a statement (Direct vs Regular, Growth vs IDCW matter).
  function bestScheme(name, list) {
    const words = s => String(s).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(w => w && !['fund', 'plan', 'option', 'the', 'of'].includes(w));
    const want = new Set(words(name));
    const flags = s => ({ direct: /direct/i.test(s), growth: /growth/i.test(s), idcw: /idcw|dividend/i.test(s) });
    const fw = flags(name);
    let best = null, top = -1;
    for (const x of list) {
      const have = words(x.name), hit = have.filter(w => want.has(w)).length;
      let score = hit / Math.max(want.size, have.length);
      const fx = flags(x.name);
      if (fx.direct !== fw.direct) score -= 0.5;
      if (fw.growth && !fx.growth) score -= 0.3;
      if (fx.idcw !== fw.idcw) score -= 0.3;
      if (score > top) { top = score; best = x; }
    }
    return top > 0.35 ? best : null;
  }

  /* ---------- exchange rates: open.er-api.com ---------- */
  // Rates come back as "1 main = r X"; the app stores "1 X = r main".
  function parseFx(j, base) {
    if (!j || j.result !== 'success' || j.base_code !== base || !j.rates) throw new Error('unexpected reply');
    const rates = {};
    for (const [c, r] of Object.entries(j.rates)) if (/^[A-Z]{3}$/.test(c) && c !== base && r > 0) rates[c] = 1 / r;
    return { rates, at: (j.time_last_update_unix || 0) * 1000 };
  }
  const fxRates = (base, opt) => getJSON(`${SOURCES.fx.host}/v6/latest/${encodeURIComponent(base)}`, opt).then(j => parseFx(j, base));

  /* ---------- gold: xaus.com ---------- */
  function parseGold(j, cur) {
    if (!j || !j.xau || (j.data_state && j.data_state.status === 'unavailable')) throw new Error('gold price unavailable');
    if (j.xau.currency !== cur || !/^(g|gram)$/i.test(j.xau.unit || '') || !(j.xau.price > 0)) throw new Error('unexpected reply');
    return { perGram: j.xau.price, at: Date.parse(j.price_as_of || j.updated_at || '') || Date.now(), stale: !!j.stale };
  }
  const goldPerGram = (cur, opt) => getJSON(`${SOURCES.gold.host}/api/v1/spot?currency=${encodeURIComponent(cur)}&unit=g&compact=1`, opt).then(j => parseGold(j, cur));
  // International spot is for 24 carat; Indian prices sit above it by import duty, set as a premium.
  const goldValue = (grams, carat, perGram, premium) => C.num(grams) * (C.num(carat) || 24) / 24 * perGram * (1 + C.num(premium) / 100);

  /* ---------- stocks: Alpha Vantage ---------- */
  function parseQuote(j) {
    if (j && (j.Note || j.Information)) { const e = new Error('Alpha Vantage limit reached for today (the free key allows 25 lookups a day)'); e.limit = true; throw e; }
    if (j && j['Error Message']) throw new Error('symbol not recognised');
    const q = j && j['Global Quote'];
    const p = q ? parseFloat(q['05. price']) : NaN;
    if (!(p > 0)) throw new Error('symbol not recognised');
    return { price: p, date: q['07. latest trading day'] || null };
  }
  const stockQuote = (sym, key, opt) => getJSON(`${SOURCES.stock.host}/query?function=GLOBAL_QUOTE&symbol=${encodeURIComponent(sym)}&apikey=${encodeURIComponent(key)}`, opt).then(parseQuote);

  /* ---------- refresh everything that is linked to a price ----------
     opt: {fetch, live:{mf,fx,gold,stock}, avKey, now, force}
     Returns the changed holdings and rates; never writes anything itself. */
  // A quote applied to a holding as it is now: value from its current units.
  function priced(h, q, cfg) {
    const value = h.link && h.link.src === 'gold' ? goldValue(h.units, h.link.carat, q.price, (cfg || C.CFG0).goldPremium) : C.num(h.units) * q.price;
    return { ...h, price: q.price, priceAt: q.priceAt, value: C.round2(value), updated: q.updated };
  }
  async function refresh(state, opt = {}) {
    const cfg = state.cfg || C.CFG0, base = cfg.base || 'INR', now = opt.now || Date.now(), live = opt.live || {};
    const out = { holdings: {}, quotes: {}, rates: null, ratesAt: 0, errors: [], updated: 0 };
    const hs = Object.entries(state.holdings || {});
    const need = new Set(hs.map(([, h]) => h.cur || base).filter(c => c !== base));
    if (live.fx !== false && need.size) {
      try { const r = await fxRates(base, opt); out.rates = { ...(cfg.rates || {}) }; need.forEach(c => { if (r.rates[c]) out.rates[c] = r.rates[c]; }); out.ratesAt = r.at || now; }
      catch (e) { out.errors.push(`Exchange rates: ${e.message}`); }
    }
    const put = (id, h, price, at) => { const q = { price, priceAt: at || now, updated: now }; out.quotes[id] = q; out.holdings[id] = priced(h, q, cfg); out.updated++; };

    const mf = hs.filter(([, h]) => h.link && h.link.src === 'mf' && h.link.code && C.num(h.units) > 0);
    if (live.mf !== false && mf.length) {
      const codes = [...new Set(mf.map(([, h]) => String(h.link.code)))], navs = {};
      for (let i = 0; i < codes.length; i += 4) await Promise.all(codes.slice(i, i + 4).map(async c => { try { navs[c] = await mfLatest(c, opt); } catch (e) { out.errors.push(`Fund ${c}: ${e.message}`); } }));
      mf.forEach(([id, h]) => { const n = navs[String(h.link.code)]; if (n) put(id, h, n.nav, n.date ? Date.parse(n.date) : now); });
    }
    const gold = hs.filter(([, h]) => h.link && h.link.src === 'gold' && C.num(h.units) > 0);
    if (live.gold !== false && gold.length) {
      const curs = [...new Set(gold.map(([, h]) => h.cur || base))];
      for (const cur of curs) {
        try {
          const g = await goldPerGram(cur, opt);
          gold.filter(([, h]) => (h.cur || base) === cur).forEach(([id, h]) => put(id, h, g.perGram, g.at));
        } catch (e) { out.errors.push(`Gold: ${e.message}`); }
      }
    }
    const st = hs.filter(([, h]) => h.link && h.link.src === 'stock' && h.link.sym && C.num(h.units) > 0);
    if (live.stock && st.length) {
      if (!opt.avKey) out.errors.push('Stocks: add your free Alpha Vantage key in Settings to price stocks automatically.');
      else {
        const syms = [...new Set(st.filter(([, h]) => opt.force || !h.priceAt || now - h.priceAt > 6 * 36e5 || now - C.num(h.updated) > 6 * 36e5).map(([, h]) => h.link.sym))], q = {};
        for (const s of syms) {
          try { q[s] = await stockQuote(s, opt.avKey, opt); }
          catch (e) { out.errors.push(`${s}: ${e.message}`); if (e.limit) break; }
          if (opt.pace !== false && syms.length > 5) await new Promise(r => setTimeout(r, 12500)); // free key: 5 a minute
        }
        st.forEach(([id, h]) => { const x = q[h.link.sym]; if (x) put(id, h, x.price, x.date ? Date.parse(x.date) : now); });
      }
    }
    return out;
  }

  return { SOURCES, getJSON, parseMfLatest, mfLatest, mfSearch, bestScheme, parseFx, fxRates, parseGold, goldPerGram, goldValue, parseQuote, stockQuote, refresh, priced };
});
