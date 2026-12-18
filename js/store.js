/* Wealth tracker: saving on this device, optional encrypted sync through your own private
   GitHub repository, and backups. */
(function (root) {
  'use strict';
  const C = root.WT.calc;
  const LS = 'wt1', LSS = 'wt-sync', LSM = 'wt-meta', LSK = 'wt-keys', LSL = 'wt-lock', LST = 'wt-lock-tries';
  const read = k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } };

  /* ---------- app lock ----------
     With the lock on, the three stores that hold anything private (your data, the sync
     settings with the GitHub token, and API keys) are kept AES-256-GCM encrypted under a
     random data key. That key is itself stored only wrapped: once under a key derived from
     your PIN or passphrase (PBKDF2-SHA256, 600,000 rounds), and optionally once under a key
     from a passkey's PRF output (fingerprint or face). While locked, nothing private is in
     memory held by the app and nothing can be read or written. */
  const SECRET = [LS, LSS, LSK], LITER = 600000;
  const LK = { key: null, raw: null, cache: new Map(), q: Promise.resolve(), onError: null };
  const lockRec = () => { const r = read(LSL); return r && r.v === 1 && r.wrap && r.salt ? r : null; };
  const lockOn = () => !!lockRec();
  const isLocked = () => lockOn() && !LK.key;
  function sread(k) { if (!lockOn()) return read(k); if (!LK.key) return null; return LK.cache.has(k) ? LK.cache.get(k) : null; }
  function swrite(k, v) {
    if (!lockOn()) return write(k, v);
    if (!LK.key) return false;
    LK.cache.set(k, v); const key = LK.key;
    LK.q = LK.q.then(async () => {
      const env = await seal(v, key, k);
      if (!write(k, env) && LK.onError) LK.onError();
    }).catch(() => { if (LK.onError) LK.onError(); });
    return true;
  }
  function sremove(k) { LK.cache.delete(k); if (!lockOn() || LK.key) localStorage.removeItem(k); }

  /* ---------- state on this device ---------- */
  function emptyState() { return { cfg: { ...C.CFG0 }, holdings: {}, goals: {}, snaps: {}, paid: {}, tomb: {} }; }
  function load() {
    const raw = sread(LS);
    if (!raw) return emptyState();
    try { const s = C.sanitizeState(raw); s.cfg = s.cfg || { ...C.CFG0 }; return s; } catch (e) { return emptyState(); }
  }
  const save = s => swrite(LS, { v: 4, cfg: s.cfg, holdings: s.holdings, goals: s.goals, snaps: s.snaps, paid: s.paid, tomb: s.tomb });
  const meta = () => read(LSM) || {};
  const setMeta = o => write(LSM, { ...meta(), ...o });
  // Secrets that never go into a backup or the sync file.
  const keys = () => sread(LSK) || {};
  const setKeys = o => swrite(LSK, { ...keys(), ...o });
  // Ask the browser not to clear this site's storage when the phone runs low on space.
  function persist() { try { if (navigator.storage && navigator.storage.persist) return navigator.storage.persist(); } catch (e) { } return Promise.resolve(false); }

  /* ---------- encryption (AES-GCM, key from a passphrase with PBKDF2) ---------- */
  const b64 = buf => { const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const ITER = 310000, keyCache = new Map();
  async function deriveKey(pass, salt, iter) {
    const id = pass + '|' + b64(salt) + '|' + iter;
    if (keyCache.has(id)) return keyCache.get(id);
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
    const k = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    keyCache.set(id, k); return k;
  }
  async function encrypt(obj, pass) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await deriveKey(pass, salt, ITER), new TextEncoder().encode(JSON.stringify(obj)));
    return { app: 'wealth-tracker', enc: 1, kdf: { name: 'PBKDF2', hash: 'SHA-256', iter: ITER }, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
  }
  const isEncrypted = o => !!(o && o.enc === 1 && o.ct && o.iv && o.salt);
  async function decrypt(env, pass) {
    if (!pass) throw new Error('This file is encrypted. Enter its passphrase first.');
    const iter = Math.min(5e6, Math.max(1e5, C.num(env.kdf && env.kdf.iter) || ITER));
    try {
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(env.iv) }, await deriveKey(pass, unb64(env.salt), iter), unb64(env.ct));
      return JSON.parse(new TextDecoder().decode(pt));
    } catch (e) { throw new Error('Wrong passphrase, or the file is damaged.'); }
  }

  /* ---------- backups ---------- */
  const payload = s => ({ app: 'wealth-tracker', v: 4, exported: new Date().toISOString(), cfg: s.cfg, holdings: s.holdings, goals: s.goals, snaps: s.snaps, paid: s.paid, tomb: s.tomb });
  async function backupText(s, pass) { const p = payload(s); return JSON.stringify(pass ? await encrypt(p, pass) : p, null, 1); }
  async function readBackup(text, pass) {
    let d; try { d = JSON.parse(text); } catch (e) { throw new Error('That isn\'t a valid backup.'); }
    if (isEncrypted(d)) d = await decrypt(d, pass);
    if (!d || typeof d !== 'object' || !(d.holdings || d.goals || d.cfg)) throw new Error('That isn\'t a wealth tracker backup.');
    return C.sanitizeState(d);
  }

  /* ---------- sync with a private GitHub repository ---------- */
  const b64enc = s => b64(new TextEncoder().encode(s));
  const b64dec = s => new TextDecoder().decode(unb64(s.replace(/\s/g, '')));
  const canon = o => JSON.stringify(o, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v).sort().reduce((r, x) => (r[x] = v[x], r), {}) : v);
  const pick = o => ({ cfg: o.cfg, holdings: o.holdings || {}, goals: o.goals || {}, snaps: o.snaps || {}, paid: o.paid || {}, tomb: o.tomb || {} });

  const Sync = {
    cfg: null, timer: null, busy: false, again: false, err: '', onChange: null,
    load() { this.cfg = sread(LSS); },
    saveCfg(c) { this.cfg = c; if (c) swrite(LSS, c); else sremove(LSS); },
    on() { return !!(this.cfg && this.cfg.repo && this.cfg.token); },
    url() { const p = (this.cfg.path || 'wealth-data.json').split('/').filter(Boolean).map(encodeURIComponent).join('/'); return `https://api.github.com/repos/${this.cfg.repo.split('/').map(encodeURIComponent).join('/')}/contents/${p}`; },
    hdr() { return { Authorization: 'Bearer ' + this.cfg.token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }; },
    later() { if (!this.on()) return; clearTimeout(this.timer); this.timer = setTimeout(() => this.run(), 1500); },
    async fail(r) {
      let m = ''; try { m = (await r.json()).message || ''; } catch (e) { }
      if (r.status === 401) return new Error('GitHub rejected the token. It may have expired. Make a new one and save it here.');
      if (r.status === 403) return new Error('The token can\'t write to that repository. Give it "Contents: Read and write" on it.');
      if (r.status === 404) return new Error('Repository not found. Check the name, and that the token can access it.');
      return new Error(`GitHub error ${r.status}${m ? ': ' + m : ''}`);
    },
    async pull() {
      const r = await fetch(this.url(), { headers: this.hdr(), cache: 'no-store' });
      if (r.status === 404) {
        const chk = await fetch(`https://api.github.com/repos/${this.cfg.repo.split('/').map(encodeURIComponent).join('/')}`, { headers: this.hdr(), cache: 'no-store' });
        if (!chk.ok) throw await this.fail(chk); return null;
      }
      if (!r.ok) throw await this.fail(r);
      const j = await r.json(); let txt;
      if (j.content) txt = b64dec(j.content);
      else { const raw = await fetch(this.url(), { headers: { ...this.hdr(), Accept: 'application/vnd.github.raw+json' }, cache: 'no-store' }); if (!raw.ok) throw await this.fail(raw); txt = await raw.text(); }
      let data; try { data = JSON.parse(txt); } catch (e) { throw new Error('The sync file in GitHub is not valid. Fix or delete it there.'); }
      const wasEnc = isEncrypted(data);
      if (wasEnc) data = await decrypt(data, this.cfg.pass);
      const clean = C.sanitizeState(data);
      return { sha: j.sha, data: pick(clean), wasEnc };
    },
    // Upload only to a repository GitHub confirms is private, checked before every upload.
    async checkRepo() {
      const r = await fetch(`https://api.github.com/repos/${this.cfg.repo.split('/').map(encodeURIComponent).join('/')}`, { headers: this.hdr(), cache: 'no-store' });
      if (!r.ok) throw await this.fail(r);
      let j = {}; try { j = await r.json(); } catch (e) { }
      if (j && j.private === false) throw new Error('That repository is public. Use a private one.');
      if (!j || j.private !== true) throw new Error('GitHub didn\'t confirm the repository is private, so nothing was uploaded.');
    },
    async push(st, sha) {
      if (!this.cfg.pass) throw new Error('Set an encryption passphrase. Sync never uploads plain data.');
      await this.checkRepo();
      const body0 = { app: 'wealth-tracker', v: 4, ...st };
      const content = await encrypt(body0, this.cfg.pass);
      const body = { message: 'Update from wealth tracker', content: b64enc(JSON.stringify(content, null, 1)) };
      if (sha) body.sha = sha;
      const r = await fetch(this.url(), { method: 'PUT', headers: { ...this.hdr(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (r.status === 409 || r.status === 422) return false;
      if (!r.ok) throw await this.fail(r);
      return true;
    },
    /* get(): current state; set(merged): adopt a merged state. */
    async run(get, set) {
      get = get || this.get; set = set || this.set;
      if (!this.on()) { this.status(); return; }
      if (this.busy) { this.again = true; return; }
      this.busy = true; this.status('Syncing…');
      try {
        if (!this.cfg.pass) throw new Error('Set an encryption passphrase. Sync never uploads plain data.');
        let done = false;
        for (let i = 0; i < 4 && !done; i++) {
          const remote = await this.pull(), local = pick(get());
          const merged = remote ? C.merge(local, remote.data) : local;
          if (canon(merged) !== canon(local)) set(merged);
          // Re-encrypt a plain file left by an older version, even if nothing else changed.
          const needEnc = remote && !remote.wasEnc;
          if (remote && !needEnc && canon(merged) === canon(remote.data)) { done = true; break; }
          done = await this.push(merged, remote && remote.sha);
        }
        if (!done) throw new Error('Another device kept saving at the same time. Try Sync now.');
        this.err = ''; setMeta({ synced: Date.now() });
      } catch (e) { this.err = e.message || String(e); }
      this.busy = false; this.status();
      if (this.again) { this.again = false; this.run(get, set); }
    },
    status(msg) { if (this.onChange) this.onChange(msg); }
  };

  /* ---------- app lock: keys ---------- */
  const enc = new TextEncoder(), dec = new TextDecoder();
  async function seal(v, key, name) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(name) }, key, enc.encode(JSON.stringify(v)));
    return { lk: 1, iv: b64(iv), ct: b64(ct) };
  }
  async function open(env, key, name) {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(env.iv), additionalData: enc.encode(name) }, key, unb64(env.ct));
    return JSON.parse(dec.decode(pt));
  }
  async function passKek(pass, salt, iter) {
    const base = await crypto.subtle.importKey('raw', enc.encode(String(pass).normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function prfKek(prfOut) {
    const base = await crypto.subtle.importKey('raw', prfOut, 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode('wealth-tracker app lock') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function wrapRaw(raw, kek) { const iv = crypto.getRandomValues(new Uint8Array(12)); return { iv: b64(iv), ct: b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode('wt-lock') }, kek, raw)) }; }
  async function unwrapRaw(w, kek) { return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(w.iv), additionalData: enc.encode('wt-lock') }, kek, unb64(w.ct))); }
  const dataKey = raw => crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  // Read every private store into memory. A store still in plain form (from an interrupted
  // switch) is accepted once and written back encrypted.
  async function loadSecrets() {
    LK.cache.clear();
    for (const k of SECRET) {
      const v = read(k); if (v == null) continue;
      if (v.lk === 1 && v.iv && v.ct) LK.cache.set(k, await open(v, LK.key, k));
      else swrite(k, v);
    }
  }
  async function enter(raw) { LK.raw = raw; LK.key = await dataKey(raw); await loadSecrets(); }

  /* Wrong guesses: after 5, each further try waits 30 s, doubling up to 15 min. This slows
     someone holding the phone; it can't slow someone who has copied the stored data. */
  const tries = () => read(LST) || { n: 0, until: 0 };
  function waitLeft() { return Math.max(0, tries().until - Date.now()); }
  function failed() { const t = tries(); t.n++; t.until = t.n >= 5 ? Date.now() + Math.min(900e3, 30e3 * 2 ** (t.n - 5)) : 0; write(LST, t); }
  async function unlock(pass) {
    const r = lockRec(); if (!r) return true;
    if (waitLeft()) throw new Error('wait');
    let raw;
    try { raw = await unwrapRaw(r.wrap, await passKek(pass, unb64(r.salt), C.num(r.iter) || LITER)); }
    catch (e) { failed(); throw new Error('wrong'); }
    localStorage.removeItem(LST);
    await enter(raw); return true;
  }
  async function setupLock(pass, kind) {
    if (lockOn()) throw new Error('The lock is already on.');
    const plain = Object.fromEntries(SECRET.map(k => [k, read(k)]));
    const raw = crypto.getRandomValues(new Uint8Array(32)), salt = crypto.getRandomValues(new Uint8Array(16));
    const rec = { v: 1, kind: kind === 'pin' ? 'pin' : 'pass', len: kind === 'pin' ? String(pass).length : 0, iter: LITER, salt: b64(salt), wrap: await wrapRaw(raw, await passKek(pass, salt, LITER)) };
    // The lock record goes first: if the phone dies halfway, the plain stores are still read.
    if (!write(LSL, rec)) throw new Error('This browser refused to save.');
    LK.raw = raw; LK.key = await dataKey(raw); LK.cache.clear();
    for (const k of SECRET) if (plain[k] != null) swrite(k, plain[k]);
    await LK.q;
    // If the phone refused any encrypted copy, put everything back as it was and stay off.
    if (SECRET.some(k => plain[k] != null && !(read(k) || {}).lk)) {
      for (const k of SECRET) if (plain[k] != null) write(k, plain[k]);
      localStorage.removeItem(LSL); LK.key = null; LK.raw = null; LK.cache.clear();
      throw new Error('Not enough space on this phone to encrypt. The lock is still off.');
    }
    localStorage.removeItem(LST);
  }
  async function checkPass(pass) { const r = lockRec(); try { await unwrapRaw(r.wrap, await passKek(pass, unb64(r.salt), C.num(r.iter) || LITER)); return true; } catch (e) { return false; } }
  async function changePass(oldPass, pass, kind) {
    const r = lockRec(); if (!r || !LK.raw) throw new Error('Unlock first.');
    if (!(await checkPass(oldPass))) throw new Error('That isn\'t your current PIN or passphrase.');
    const salt = crypto.getRandomValues(new Uint8Array(16));
    write(LSL, { ...r, kind: kind === 'pin' ? 'pin' : 'pass', len: kind === 'pin' ? String(pass).length : 0, iter: LITER, salt: b64(salt), wrap: await wrapRaw(LK.raw, await passKek(pass, salt, LITER)) });
  }
  async function removeLock(pass) {
    if (!lockOn()) return;
    if (!LK.key) throw new Error('Unlock first.');
    if (!(await checkPass(pass))) throw new Error('That isn\'t your current PIN or passphrase.');
    await LK.q;
    // Plain copies go first, the lock record last, so an interruption never strands the data.
    for (const k of SECRET) { const v = LK.cache.get(k); if (v != null) write(k, v); else localStorage.removeItem(k); }
    localStorage.removeItem(LSL); localStorage.removeItem(LST); dropHold();
    LK.key = null; LK.raw = null; LK.cache.clear();
  }
  /* Grace period: while it lasts, this tab's session storage keeps the data key, so the
     phone reloading or pausing the app doesn't lock it. Closing the app or the tab ends it. */
  const SESS = 'wt-sess';
  function holdFor(ms) {
    try {
      if (!LK.raw || !(ms > 0) || !lockOn()) { sessionStorage.removeItem(SESS); return; }
      sessionStorage.setItem(SESS, JSON.stringify({ k: b64(LK.raw), until: Date.now() + ms }));
    } catch (e) { }
  }
  function dropHold() { try { sessionStorage.removeItem(SESS); } catch (e) { } }
  async function resumeHold() {
    let s = null; try { s = JSON.parse(sessionStorage.getItem(SESS)); } catch (e) { }
    dropHold();
    if (!s || !s.k || !lockOn() || !(Date.now() < C.num(s.until))) return false;
    try { await enter(unb64(s.k)); return true; } catch (e) { LK.key = null; LK.raw = null; LK.cache.clear(); return false; }
  }
  async function lock() { dropHold(); await LK.q; LK.key = null; LK.raw = null; LK.cache.clear(); }
  const flush = () => LK.q;
  // Another tab wrote: read the private stores again.
  async function reread() { if (lockOn() && LK.key) { try { await loadSecrets(); } catch (e) { } } }

  /* ---------- fingerprint or face, through a passkey's PRF extension ----------
     The passkey never leaves the phone's secure hardware; it hands back a secret that only
     a successful fingerprint or face check releases. Only browsers that support the PRF
     extension can do this, so nothing is offered elsewhere. */
  const b64u = buf => b64(buf).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64u = s => unb64(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  async function bioAvailable() {
    try {
      if (!window.isSecureContext || !window.PublicKeyCredential) return false;
      if (PublicKeyCredential.getClientCapabilities) { const c = await PublicKeyCredential.getClientCapabilities(); if (c && c['extension:prf'] === false) return false; }
      return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    } catch (e) { return false; }
  }
  async function prfGet(idB64, salt) {
    const a = await navigator.credentials.get({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), rpId: location.hostname, allowCredentials: [{ type: 'public-key', id: unb64u(idB64) }], userVerification: 'required', timeout: 60000, extensions: { prf: { eval: { first: salt } } } } });
    const r = a && a.getClientExtensionResults().prf;
    if (!r || !r.results || !r.results.first) throw new Error('This browser can\'t unlock with fingerprint or face.');
    return new Uint8Array(r.results.first);
  }
  async function addBio() {
    const r = lockRec(); if (!r || !LK.raw) throw new Error('Unlock first.');
    const salt = crypto.getRandomValues(new Uint8Array(32));
    const cred = await navigator.credentials.create({ publicKey: {
      rp: { name: 'Wealth tracker', id: location.hostname },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'Wealth app lock', displayName: 'Wealth app lock' },
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
      timeout: 60000, extensions: { prf: { eval: { first: salt } } } } });
    const ext = cred.getClientExtensionResults().prf;
    if (!ext || ext.enabled === false) throw new Error('This phone\'s browser can\'t use fingerprint or face to unlock the data. Keep using your PIN or passphrase.');
    const id = b64u(cred.rawId);
    const out = ext.results && ext.results.first ? new Uint8Array(ext.results.first) : await prfGet(id, salt);
    write(LSL, { ...lockRec(), bio: { id, salt: b64(salt), wrap: await wrapRaw(LK.raw, await prfKek(out)) } });
  }
  async function unlockBio() {
    const r = lockRec(); if (!r || !r.bio) throw new Error('Fingerprint unlock isn\'t set up.');
    const out = await prfGet(r.bio.id, unb64(r.bio.salt));
    let raw; try { raw = await unwrapRaw(r.bio.wrap, await prfKek(out)); } catch (e) { throw new Error('That passkey doesn\'t match. Use your PIN or passphrase.'); }
    localStorage.removeItem(LST);
    await enter(raw); return true;
  }
  function removeBio() { const r = lockRec(); if (r && r.bio) { const { bio, ...rest } = r; write(LSL, rest); } }
  const lockInfo = () => { const r = lockRec(); return r ? { kind: r.kind, len: C.num(r.len), bio: !!r.bio } : null; };

  root.WT.store = { LS, load, save, emptyState, meta, setMeta, keys, setKeys, persist, encrypt, decrypt, isEncrypted, backupText, readBackup, Sync, canon,
    LK, lockOn, isLocked, lockInfo, unlock, unlockBio, setupLock, changePass, removeLock, checkPass, lock, holdFor, resumeHold, flush, reread, waitLeft, bioAvailable, addBio, removeBio };
})(typeof self !== 'undefined' ? self : this);
