// App lock and sync safety. Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');

// A tiny browser-like setup: localStorage in memory, the real WebCrypto, a fake fetch.
const mem = new Map();
let refuse = null; // (key, value) => true makes setItem throw, like a full phone
const smem = new Map();
globalThis.sessionStorage = { getItem: k => (smem.has(k) ? smem.get(k) : null), setItem: (k, v) => smem.set(k, String(v)), removeItem: k => smem.delete(k) };
globalThis.localStorage = {
  getItem: k => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => { if (refuse && refuse(k, String(v))) { const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; } mem.set(k, String(v)); },
  removeItem: k => { mem.delete(k); },
  clear: () => mem.clear()
};
const C0 = require('../js/calc.js');
globalThis.self = { WT: { calc: C0 } };
require('../js/store.js');
const ST = globalThis.self.WT.store;

const plain = { v: 4, cfg: { base: 'INR' }, holdings: { h1: { name: 'Secret fund', value: 123456 } }, goals: {}, snaps: {}, paid: {}, tomb: {} };
async function reset() { await ST.lock(); mem.clear(); refuse = null; mem.set('wt1', JSON.stringify(plain)); }

test('the lock does not turn on if the phone refuses to save the encrypted data', async () => {
  await reset();
  refuse = (k, v) => k === 'wt1' && v.includes('"lk":1'); // the encrypted copy doesn't fit
  await assert.rejects(ST.setupLock('482916', 'pin'));
  refuse = null;
  assert.equal(ST.lockOn(), false, 'lock must not report on');
  assert.equal(ST.load().holdings.h1.name, 'Secret fund', 'data still readable');
  assert.equal(mem.get('wt-lock'), undefined, 'no lock record left behind');
});

test('the lock turns on and seals the data when saving works', async () => {
  await reset();
  await ST.setupLock('482916', 'pin');
  assert.equal(ST.lockOn(), true);
  assert.ok(!mem.get('wt1').includes('Secret fund'), 'data at rest is encrypted');
  await ST.lock();
  await ST.unlock('482916');
  assert.equal(ST.load().holdings.h1.name, 'Secret fund');
  await ST.removeLock('482916');
});

function fakeGitHub(repoInfo) {
  const puts = [];
  globalThis.fetch = async (url, o = {}) => {
    const res = (status, body) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
    if (o.method === 'PUT') { puts.push(JSON.parse(o.body)); return res(201, { content: { sha: 's1' } }); }
    if (url.includes('/contents/')) return res(404, { message: 'Not Found' });
    return res(200, repoInfo);
  };
  return puts;
}
const runSync = async cfg => {
  ST.Sync.cfg = cfg; ST.Sync.err = '';
  await ST.Sync.run(() => plain, () => { });
};

test('sync never uploads data without an encryption passphrase', async () => {
  await reset();
  const puts = fakeGitHub({ private: true });
  await runSync({ repo: 'me/data', path: 'w.json', token: 't', pass: '' });
  assert.equal(puts.length, 0, 'nothing uploaded');
  assert.match(ST.Sync.err, /passphrase/i);
});

test('sync refuses a public repository', async () => {
  await reset();
  const puts = fakeGitHub({ private: false });
  await runSync({ repo: 'me/data', path: 'w.json', token: 't', pass: 'correct horse battery' });
  assert.equal(puts.length, 0, 'nothing uploaded');
  assert.match(ST.Sync.err, /public/i);
});

test('sync to a private repository with a passphrase uploads only ciphertext', async () => {
  await reset();
  const puts = fakeGitHub({ private: true });
  await runSync({ repo: 'me/data', path: 'w.json', token: 't', pass: 'correct horse battery' });
  assert.equal(ST.Sync.err, '');
  assert.equal(puts.length, 1);
  const body = Buffer.from(puts[0].content, 'base64').toString();
  assert.ok(!body.includes('Secret fund'), 'no plain data in the upload');
  assert.ok(ST.isEncrypted(JSON.parse(body)));
});

test('sync stops when GitHub does not say whether the repository is private', async () => {
  await reset(); ST.Sync.okRepo = null;
  const puts = fakeGitHub({});
  await runSync({ repo: 'me/unknown', path: 'w.json', token: 't', pass: 'correct horse battery' });
  assert.equal(puts.length, 0, 'nothing uploaded');
  assert.match(ST.Sync.err, /private/i);
});

test('sync stops if a private repository turns public later in the same session', async () => {
  await reset(); ST.Sync.okRepo = null;
  const info = { private: true };
  const puts = fakeGitHub(info);
  const cfg = { repo: 'me/flip', path: 'w.json', token: 't', pass: 'correct horse battery' };
  await runSync(cfg);
  assert.equal(puts.length, 1, 'first sync uploads');
  info.private = false;
  await runSync({ ...cfg });
  assert.equal(puts.length, 1, 'nothing uploaded once public');
  assert.match(ST.Sync.err, /public/i);
});

test('sweep: backups, plain and encrypted, read back exactly as saved', async () => {
  let seed = 99;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < 300; i++) {
    const s = { cfg: { ...C0.CFG0, income: Math.round(rnd() * 1e6), _t: 5 }, holdings: {}, goals: {}, snaps: {}, paid: {}, tomb: {} };
    for (let k = Math.floor(rnd() * 6); k > 0; k--) s.holdings['h' + k] = { name: 'Holding ₹ "' + k + '"', kind: 'Index fund', value: Math.round(rnd() * 1e8) / 100, units: rnd() * 1000, link: { src: 'mf', code: String(k) }, txns: [{ d: '2025-01-05', amt: 1000, tick: '2026-12' }], _t: k };
    if (rnd() < 0.5) s.paid['2026-12:h1'] = { m: '2026-12', amt: 500, unitsAdded: rnd(), h: 'h1' };
    if (rnd() < 0.3) s.tomb['holdings/h9'] = 7;
    const pass = i % 30 === 0 ? 'correct horse battery ' + i : '';
    const back = await ST.readBackup(await ST.backupText(s, pass), pass);
    assert.deepEqual(back, C0.sanitizeState(s), `backup ${i}${pass ? ' (encrypted)' : ''} changed`);
  }
});

// A reload clears memory but keeps this tab's session storage.
const reload = () => { ST.LK.key = null; ST.LK.raw = null; ST.LK.cache.clear(); };
test('within the grace period a reload opens without the PIN; after it, or once locked, it asks', async () => {
  await reset();
  await ST.setupLock('482916', 'pin');
  ST.holdFor(5 * 60000); reload();
  assert.equal(ST.isLocked(), true);
  assert.equal(await ST.resumeHold(), true, 'reopens inside the grace period');
  assert.equal(ST.load().holdings.h1.name, 'Secret fund');
  assert.equal(await ST.resumeHold(), false, 'a hold is used once');
  ST.holdFor(1); await new Promise(z => setTimeout(z, 10)); reload();
  assert.equal(await ST.resumeHold(), false, 'expired');
  await ST.unlock('482916'); ST.holdFor(5 * 60000); await ST.lock();
  assert.equal(await ST.resumeHold(), false, 'locking ends the grace period');
  await ST.unlock('482916'); ST.holdFor(0); reload();
  assert.equal(await ST.resumeHold(), false, '"Straight away" keeps nothing');
  assert.ok(!mem.get('wt1').includes('Secret fund'), 'the data on the phone stays encrypted');
  await ST.unlock('482916'); await ST.removeLock('482916');
});
