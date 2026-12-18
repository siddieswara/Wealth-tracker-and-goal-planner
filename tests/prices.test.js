// Live price parsing and refresh, with the network faked. Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../js/prices.js');
const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} expected ${b}, got ${a}`);
const C = require('../js/calc.js');

// Replies shaped like each service's documented responses.
const replies = {
  'https://api.mfapi.in/mf/122639/latest': { meta: { scheme_name: 'Parag Parikh Flexi Cap Fund - Direct Plan - Growth', scheme_code: 122639 }, data: [{ date: '28-11-2026', nav: '88.12340' }], status: 'SUCCESS' },
  'https://open.er-api.com/v6/latest/INR': { result: 'success', base_code: 'INR', time_last_update_unix: 1795000000, rates: { INR: 1, USD: 0.0117647, EUR: 0.0108696 } },
  'https://xaus.com/api/v1/spot?currency=INR&unit=g&compact=1': { xau: { price: 8000, currency: 'INR', unit: 'g' }, data_state: { status: 'fresh' }, price_as_of: '2026-12-18T10:00:00Z' },
  'https://www.alphavantage.co/query?function=GLOBAL_QUOTE&symbol=RELIANCE.BSE&apikey=K': { 'Global Quote': { '01. symbol': 'RELIANCE.BSE', '05. price': '2950.0000', '07. latest trading day': '2026-12-17' } },
  'https://www.alphavantage.co/query?function=GLOBAL_QUOTE&symbol=TCS.BSE&apikey=K': { Information: 'We have detected your API key as ... 25 requests per day.' }
};
const fakeFetch = async url => replies[url] ? { ok: true, json: async () => replies[url] } : { ok: false, status: 404, json: async () => ({}) };

test('parsers read each service\'s reply', () => {
  assert.deepEqual(P.parseMfLatest(replies['https://api.mfapi.in/mf/122639/latest']).nav, 88.1234);
  assert.equal(P.parseMfLatest(replies['https://api.mfapi.in/mf/122639/latest']).date, '2026-11-28');
  const fx = P.parseFx(replies['https://open.er-api.com/v6/latest/INR'], 'INR');
  assert.ok(Math.abs(fx.rates.USD - 85) < 0.01);
  assert.throws(() => P.parseFx(replies['https://open.er-api.com/v6/latest/INR'], 'USD'));
  assert.equal(P.parseGold(replies['https://xaus.com/api/v1/spot?currency=INR&unit=g&compact=1'], 'INR').perGram, 8000);
  assert.throws(() => P.parseQuote({ Information: 'limit' }), /limit/);
  assert.throws(() => P.parseQuote({ 'Global Quote': {} }), /not recognised/);
});

test('gold value adjusts for carat and the local premium', () => {
  assert.equal(P.goldValue(10, 22, 8000, 6), 10 * 22 / 24 * 8000 * 1.06);
});

test('best scheme match prefers the same plan and option', () => {
  const list = [
    { code: '1', name: 'Parag Parikh Flexi Cap Fund - Regular Plan - Growth' },
    { code: '2', name: 'Parag Parikh Flexi Cap Fund - Direct Plan - Growth' },
    { code: '3', name: 'Parag Parikh Flexi Cap Fund - Direct Plan - IDCW' }];
  assert.equal(P.bestScheme('Parag Parikh Flexi Cap Fund - Direct Plan Growth', list).code, '2');
  assert.equal(P.bestScheme('Something else entirely', list), null);
});

test('refresh prices linked holdings and leaves the rest alone', async () => {
  const state = {
    cfg: { ...C.CFG0, goldPremium: 6, rates: { USD: 80 } },
    holdings: {
      f: { name: 'PPFAS', kind: 'Equity mutual fund', units: 100, value: 1, link: { src: 'mf', code: '122639' } },
      g: { name: 'Gold coins', kind: 'Gold', units: 10, value: 1, link: { src: 'gold', carat: 24 } },
      s: { name: 'Reliance', kind: 'Stocks', units: 10, value: 1, link: { src: 'stock', sym: 'RELIANCE.BSE' } },
      t: { name: 'TCS', kind: 'Stocks', units: 1, value: 1, link: { src: 'stock', sym: 'TCS.BSE' } },
      u: { name: 'US ETF', kind: 'ETF', cur: 'USD', value: 100 },
      m: { name: 'Savings', kind: 'Cash / savings', value: 500 }
    }
  };
  const r = await P.refresh(state, { fetch: fakeFetch, live: { mf: true, fx: true, gold: true, stock: true }, avKey: 'K', now: 1, pace: false });
  assert.equal(r.holdings.f.value, 8812.34);
  assert.equal(r.holdings.g.value, 84800);
  assert.equal(r.holdings.s.value, 29500);
  assert.equal(r.holdings.t, undefined);
  assert.equal(r.holdings.m, undefined); assert.equal(r.holdings.u, undefined);
  assert.ok(Math.abs(r.rates.USD - 85) < 0.01);
  assert.ok(r.errors.some(e => /limit/.test(e)));
});

test('stocks are skipped without a key, with a clear message', async () => {
  const state = { cfg: C.CFG0, holdings: { s: { name: 'R', kind: 'Stocks', units: 1, link: { src: 'stock', sym: 'RELIANCE.BSE' } } } };
  const r = await P.refresh(state, { fetch: fakeFetch, live: { stock: true } });
  assert.equal(r.updated, 0); assert.match(r.errors[0], /Alpha Vantage key/);
});

test('a price lands on the holding as it is now, so a SIP paid during a refresh is kept', async () => {
  const h0 = { name: 'PPFAS', kind: 'Mutual fund', units: 100, price: 80, value: 8000, monthly: 880, link: { src: 'mf', code: '122639' } };
  const r = await P.refresh({ cfg: C.CFG0, holdings: { f: h0 } }, { fetch: fakeFetch, live: { mf: true, fx: false } });
  // While the refresh was out, the SIP was ticked: 10 more units at the old price.
  const now = { ...h0, units: 110, value: 8880, invested: 8880 };
  const h = P.priced(now, r.quotes.f, C.CFG0);
  close(h.units, 110, 1e-9); close(h.invested, 8880, 1e-9);
  close(h.value, 110 * 88.1234, 0.01);
  close(h.price, 88.1234, 1e-9);
});
