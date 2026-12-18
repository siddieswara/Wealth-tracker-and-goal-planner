/* Wealth tracker: saving on this device, optional encrypted sync through your own private
   GitHub repository, and backups. */
(function (root) {
  'use strict';
  const C = root.WT.calc;
  const LS = 'wt1', LSS = 'wt-sync', LSM = 'wt-meta', LSK = 'wt-keys';
  const read = k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } };

  /* ---------- state on this device ---------- */
  function emptyState() { return { cfg: { ...C.CFG0 }, holdings: {}, goals: {}, snaps: {}, paid: {}, tomb: {} }; }
  function load() {
    const raw = read(LS);
    if (!raw) return emptyState();
    try { const s = C.sanitizeState(raw); s.cfg = s.cfg || { ...C.CFG0 }; return s; } catch (e) { return emptyState(); }
  }
  const save = s => write(LS, { v: 4, cfg: s.cfg, holdings: s.holdings, goals: s.goals, snaps: s.snaps, paid: s.paid, tomb: s.tomb });
  const meta = () => read(LSM) || {};
  const setMeta = o => write(LSM, { ...meta(), ...o });
  // Secrets that never go into a backup or the sync file.
  const keys = () => read(LSK) || {};
  const setKeys = o => write(LSK, { ...keys(), ...o });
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
    load() { this.cfg = read(LSS); },
    saveCfg(c) { this.cfg = c; if (c) write(LSS, c); else localStorage.removeItem(LSS); },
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
    async push(st, sha) {
      const body0 = { app: 'wealth-tracker', v: 4, ...st };
      const content = this.cfg.pass ? await encrypt(body0, this.cfg.pass) : body0;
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
        let done = false;
        for (let i = 0; i < 4 && !done; i++) {
          const remote = await this.pull(), local = pick(get());
          const merged = remote ? C.merge(local, remote.data) : local;
          if (canon(merged) !== canon(local)) set(merged);
          // Re-encrypt a plain file once a passphrase is set, even if nothing else changed.
          const needEnc = remote && !remote.wasEnc && !!this.cfg.pass;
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

  root.WT.store = { LS, load, save, emptyState, meta, setMeta, keys, setKeys, persist, encrypt, decrypt, isEncrypted, backupText, readBackup, Sync, canon };
})(typeof self !== 'undefined' ? self : this);
