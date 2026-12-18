/* Wealth tracker: the screens. Money math lives in calc.js; this file only draws and
   reacts. Every value from data goes through esc() before it reaches the page. */
(function () {
  'use strict';
  const C = WT.calc, I = WT.imp, P = WT.prices, ST = WT.store, CH = WT.charts, Sync = ST.Sync;
  const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = CH.esc, num = C.num;

  /* ---------- state ---------- */
  let S = ST.load();
  const UI = (() => { try { return JSON.parse(localStorage.getItem('wt-ui')) || {}; } catch (e) { return {}; } })();
  const saveUI = () => { try { localStorage.setItem('wt-ui', JSON.stringify(UI)); } catch (e) { } };
  let syncedOnce = false, installEvt = null, priceBusy = false;

  const cur = () => C.ym(new Date());
  const base = () => S.cfg.base || 'INR';
  const money = (n, c = base()) => C.money(n, c), short = (n, c = base()) => C.short(n, c), pct = C.pct;
  const fmt = { money: x => money(x), short: x => short(x), pct };
  const keyLabel = k => { const [y, m] = k.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'short', year: 'numeric' }); };
  // Month m of a projection ends in calendar month (this month + m - 1).
  const simLabel = m => m <= 0 ? 'Now' : keyLabel(C.addMonths(cur(), m - 1));
  const dateLabel = t => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
  const ago = t => { if (!t) return 'never'; const s = (Date.now() - t) / 1000; if (s < 90) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago'; if (s < 86400) return Math.round(s / 3600) + ' h ago'; return Math.round(s / 86400) + ' days ago'; };
  const live = () => ({ mf: false, fx: false, gold: false, stock: false, ...(S.cfg.live || {}) });
  const anyLive = () => Object.values(live()).some(Boolean);
  const GCLS = Object.fromEntries(C.GROUPS.map((g, i) => [g, 'k' + i]));
  const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const hs = () => C.holdingsOf(S);
  const figures = () => C.figures(S, new Date());

  /* ---------- saving ---------- */
  function persist() { if (ST.isLocked()) return; if (!ST.save(S)) toast('This browser refused to save. Download a backup now.'); Sync.later(); scheduleSnap(); }
  function put(col, id, data, quiet) {
    if (ST.isLocked()) return;
    data = { ...data, _t: Date.now() };
    if (col === 'cfg') S.cfg = data; else S[col][id] = data;
    delete S.tomb[col + '/' + id];
    persist(); if (!quiet) render();
  }
  function del(col, id, quiet) { if (ST.isLocked()) return; delete S[col][id]; S.tomb[col + '/' + id] = Date.now(); persist(); if (!quiet) render(); }
  // History records itself: the latest net worth of each month is kept. On a synced device
  // it waits for the first sync, so a stale copy never overwrites a newer month.
  let snapT = null;
  function scheduleSnap() {
    clearTimeout(snapT);
    snapT = setTimeout(() => {
      if (ST.isLocked() || (Sync.on() && !syncedOnce)) return;
      if (!Object.keys(S.holdings).length) return;
      const F = figures(); if (F.missingFx.length) return;
      const k = cur(), s = C.snapshot(F, S.cfg), prev = S.snaps[k];
      if (prev && Math.abs(num(prev.nw) - s.nw) < 0.5 && prev.cur === s.cur) return;
      S.snaps[k] = { ...s, _t: Date.now() }; delete S.tomb['snaps/' + k];
      ST.save(S); Sync.later();
    }, 1200);
  }

  /* ---------- toast, banner ---------- */
  let undoFn = null;
  function toast(msg, undo) {
    $('#tmsg').textContent = msg; undoFn = undo || null; $('#tundo').style.display = undo ? '' : 'none';
    const t = $('#toast'); t.style.display = 'flex'; clearTimeout(toast.t); toast.t = setTimeout(() => { t.style.display = 'none'; undoFn = null; }, 6000);
  }
  $('#tundo').onclick = () => { if (undoFn) undoFn(); $('#toast').style.display = 'none'; };
  function banner(t) { const b = $('#banner'); b.textContent = t || ''; b.hidden = !t; }
  const buzz = () => { try { navigator.vibrate && navigator.vibrate(12); } catch (e) { } };

  /* ---------- tabs and the back button ---------- */
  const TABS = ['home', 'holdings', 'goals', 'plan', 'more'];
  function showTab(t, push) {
    if (!TABS.includes(t)) t = 'home';
    UI.tab = t; saveUI();
    TABS.forEach(x => { $('#tab-' + x).hidden = x !== t; });
    $$('.tabbar button').forEach(b => b.toggleAttribute('aria-current', b.dataset.tab === t) || b.dataset.tab === t && b.setAttribute('aria-current', 'page'));
    $('#title').textContent = $('#tab-' + t).dataset.title;
    if (push) history.pushState({ tab: t }, '', '#' + t);
    window.scrollTo(0, 0);
    render();
  }
  $$('.tabbar button').forEach(b => b.onclick = () => { if (UI.tab !== b.dataset.tab) showTab(b.dataset.tab, true); else window.scrollTo({ top: 0, behavior: 'smooth' }); });
  addEventListener('popstate', e => {
    const dlg = $('#sheet');
    if (dlg.open) { sheetBack = true; dlg.close(); return; }
    showTab((e.state && e.state.tab) || location.hash.slice(1) || 'home', false);
  });

  /* ---------- sheets (dialogs) ---------- */
  const dlg = $('#sheet'), sf = $('#sheetForm');
  let sheetBack = false;
  function openSheet(title, body, foot, onsub, after) {
    sf.innerHTML = `<div class="sh"><h2 id="sheetTitle">${esc(title)}</h2><button type="button" class="ib" data-close aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div><div class="sb">${body}</div>${foot ? `<div class="sf">${foot}</div>` : ''}`;
    sf.onsubmit = e => { e.preventDefault(); onsub && onsub(e.submitter ? e.submitter.value : 'ok'); };
    if (!dlg.open) { dlg.showModal(); history.pushState({ tab: UI.tab, sheet: 1 }, ''); }
    sf.querySelector('.sb').scrollTop = 0;
    after && after(sf);
  }
  function closeSheet() { if (!dlg.open) return; dlg.close(); }
  dlg.addEventListener('close', () => { if (!sheetBack && history.state && history.state.sheet) history.back(); sheetBack = false; });
  sf.addEventListener('click', e => { if (e.target.closest('[data-close]')) closeSheet(); });
  dlg.addEventListener('click', e => { if (e.target === dlg) closeSheet(); });
  const field = (lbl, name, val, type = 'text', extra = '') => `<label>${esc(lbl)}<input name="${name}" type="${type}" value="${esc(val ?? '')}" ${type === 'number' ? 'inputmode="decimal" step="any"' : ''} ${extra}></label>`;
  const cb = (lbl, name, on, extra = '') => `<label class="cb"><input type="checkbox" name="${name}" ${on ? 'checked' : ''} ${extra}> ${esc(lbl)}</label>`;
  const sel = (lbl, name, opts, val) => `<label>${esc(lbl)}<select name="${name}">${opts.map(o => { const [v, t] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}" ${v === val ? 'selected' : ''}>${esc(t)}</option>`; }).join('')}</select></label>`;

  /* ---------- this month's payments ---------- */
  const payKey = (m, id) => m + '_' + id;
  const planned = () => hs().filter(h => h.bm > 0 && C.activeIn(h, cur())).sort((a, b) => (a.debt - b.debt) || ((!!b.ef) - (!!a.ef)) || (b.bm - a.bm));
  const paidNow = () => new Set(Object.values(S.paid).filter(p => p && p.m === cur()).map(p => p.h));
  function monthStat(m) { const ps = Object.values(S.paid).filter(p => p && p.m === m), of = Math.max(0, ...ps.map(p => num(p.of))); return { n: ps.length, of, full: of > 0 && ps.length >= of }; }
  function streak() {
    const pl = planned(), now = pl.length > 0 && pl.every(h => S.paid[payKey(cur(), h.id)]); let n = now ? 1 : 0;
    for (let o = -1; o > -600; o--) { if (monthStat(C.addMonths(cur(), o)).full) n++; else break; }
    return { n, now };
  }
  function togglePay(id, on) {
    const h = S.holdings[id]; if (!h) return; const k = payKey(cur(), id), debt = C.groupOf(h.kind, S.cfg) === 'Debt';
    if (on) {
      if (S.paid[k]) return;
      const dn = new Date(), today = new Date(dn - dn.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
      const r = C.applyTick(h, S.cfg, cur(), planned().length, today), nh = r.holding, rec = { ...r.paid, h: id };
      put('holdings', id, nh, true); put('paid', k, rec, true); buzz();
      toast(debt ? `${h.name}: ${money(rec.principal, h.cur || base())} off the loan, ${money(rec.interest, h.cur || base())} interest` : `${h.name}: ${money(num(h.monthly), h.cur || base())} added`);
    } else {
      const rec = S.paid[k]; if (!rec) return;
      const nh = C.undoTick(h, rec, S.cfg);
      put('holdings', id, nh, true); del('paid', k, true);
    }
    render();
  }

  /* ---------- HOME ---------- */
  function renderHome() {
    const el = $('#tab-home'), F = figures();
    if (!F.hs.length) {
      el.innerHTML = `<div class="hero"><div class="lbl">Welcome</div><div class="big" style="font-size:30px">Your money, in one place</div><p class="sub">Private. Stays on this phone.</p></div>
      <div class="card"><h3>1. Your basics</h3><p class="muted">Currency, pay and monthly essentials.</p><button class="btn pri" data-go="more:settings">Open settings</button></div>
      <div class="card"><h3>2. What you own and owe</h3><p class="muted">Import a CAS or broker file, or add by hand.</p><div class="row"><button class="btn yel" data-go="more:import">Import a statement</button><button class="btn" data-act="addHolding">Add by hand</button></div></div>
      <div class="card"><h3>3. Goals</h3><p class="muted">A target and a date. See if you're on track.</p><button class="btn" data-act="addGoal">Add a goal</button></div>
      <div class="card"><h3>Moving from the old version?</h3><p class="muted">Restore your old backup file.</p><button class="btn" data-go="more:backup">Restore a backup</button></div>`;
      return;
    }
    const snaps = Object.entries(S.snaps).filter(([k, v]) => C.isMonthKey(k) && (v.cur || base()) === base()).sort((a, b) => a[0] < b[0] ? -1 : 1);
    const prev = snaps.filter(([k]) => k < cur()).pop();
    const chg = prev ? F.nw - num(prev[1].nw) : null;
    const series = snaps.filter(([k]) => k < cur()).slice(-35).map(([k, v]) => [k, num(v.nw)]); series.push([cur(), F.nw]);
    const st = streak(), pl = planned(), done = pl.filter(h => S.paid[payKey(cur(), h.id)]);
    const ns = C.nextStep(S, F, { fmt, label: m => `around ${simLabel(m)}`, skip: paidNow(), pending: pl.filter(h => !S.paid[payKey(cur(), h.id)]), stale: F.hs.some(h => !h.link && (!h.updated || Date.now() - h.updated > 35 * C.DAY)) });
    const ck = C.checks(S, F, { fmt, syncOn: Sync.on(), lastBackup: ST.meta().backup, now: Date.now() });
    const issues = ck.filter(c => c.lvl !== 'ok'), shown = UI.allChecks ? ck : issues.slice(0, 4);
    const loanEnd = F.debts.filter(h => h.bv > 0).map(h => C.amortize(h.bv, h.rate, h.bm).months);
    const debtFree = loanEnd.length ? (loanEnd.some(m => m < 0) ? -1 : Math.max(...loanEnd)) : null;
    const by = UI.allocBy === 'region' ? C.breakdown(F.assets, h => h.region) : C.breakdown(F.assets, h => h.grp);
    const regCls = ['k0', 'k2', 'k3', 'k5', 'k1', 'k6', 'k4', 'k7'];
    const parts = by.map(([k, v], i) => ({ label: k, value: v, cls: UI.allocBy === 'region' ? regCls[i % 8] : (GCLS[k] || 'k6') }));
    const askLive = !S.cfg.liveAsked && !anyLive() && F.hs.some(h => ['mf', 'stock', 'gold'].includes(h.tag) || h.cur !== base());
    const dots = []; for (let o = -11; o <= 0; o++) { const k = C.addMonths(cur(), o); let c = ''; if (o === 0) c = st.now ? 'on' : done.length ? 'part' : ''; else { const m = monthStat(k); c = m.full ? 'on' : m.n ? 'part' : ''; } dots.push(`<span class="${c}" title="${esc(keyLabel(k))}"></span>`); }
    const meta = ST.meta();
    el.innerHTML = `
    <div class="hero"><div class="lbl">Net worth</div><div class="big">${esc(money(F.nw))}</div>
      <div class="sub">${chg != null ? `<span class="chg ${chg >= 0 ? 'pos' : 'neg'}">${chg >= 0 ? '▲' : '▼'} ${esc(short(Math.abs(chg)))}${num(prev[1].nw) ? ` (${esc(pct(Math.abs(chg / num(prev[1].nw) * 100)))})` : ''}</span> since ${esc(keyLabel(prev[0]))} · ` : ''}${esc(short(F.A))} assets${F.D ? ` · ${esc(short(F.D))} owed` : ''}</div>
      ${series.length > 1 ? `<svg id="homeChart" role="img" aria-label="Net worth by month"></svg><div class="tip" id="homeTip"></div>` : `<p class="sub" style="padding:8px 0 10px">Chart appears after your first month.</p>`}
    </div>
    ${askLive ? `<div class="card next"><span class="lbl">Save typing</span><b>Get fund NAVs, gold and exchange rates automatically?</b><p>Your amounts are never sent.</p><div class="row" style="margin-top:10px"><button class="btn pri" data-go="more:live">Choose sources</button><button class="btn ghost" data-act="noLive">Not now</button></div></div>` : ''}
    ${ns ? `<div class="card next"><span class="lbl">Your next step</span><b>${esc(ns.title)}</b><p>${esc(ns.body)}</p></div>` : ''}
    <div class="tiles">
      <button class="tile" data-go="holdings"><span>Gain on what you put in</span><b class="${F.gain >= 0 ? '' : 'neg'}">${F.inv ? esc((F.gain >= 0 ? '+' : '') + short(F.gain)) : '—'}</b><i>${F.inv ? `${esc((F.gain >= 0 ? '+' : '') + pct(F.gainPct))} on ${esc(short(F.inv))}${F.approxInv ? ', approx.' : ''}` : 'Add amounts invested'}</i></button>
      <button class="tile" data-go="plan"><span>Saving each month</span><b>${esc(short(F.into))}</b><i>${num(S.cfg.income) ? `${esc(pct(F.fromPay / num(S.cfg.income) * 100))} of take-home pay` : 'Set your pay in Settings'}</i></button>
      <button class="tile" data-go="holdings"><span>Emergency fund</span><b>${F.cover != null ? esc(F.cover.toFixed(1)) + ' mo' : esc(short(F.ef))}</b><i>${F.cover != null ? `${esc(short(F.ef))} of ${esc(short(num(S.cfg.essentials) * (num(S.cfg.coverTarget) || 6)))} target` : 'Set essentials in Settings'}</i></button>
      <button class="tile" data-go="plan"><span>Loans</span><b>${F.D ? esc(short(F.D)) : 'None'}</b><i>${F.D ? (debtFree == null ? '' : debtFree < 0 ? 'Payments too small to clear' : `Debt-free ${esc(simLabel(debtFree))}`) : 'Nothing owed'}</i></button>
    </div>
    ${pl.length ? `<div class="card"><h3><span>This month</span><span class="small">${done.length} of ${pl.length} paid</span></h3>
      ${pl.map(h => { const on = !!S.paid[payKey(cur(), h.id)]; return `<label class="pay${on ? ' done' : ''}"><input type="checkbox" data-pay="${esc(h.id)}" ${on ? 'checked' : ''}><span>${esc(h.name)}${h.debt ? ' EMI' : ''}</span><span class="amt">${esc(money(num(h.monthly), h.cur))}</span></label>`; }).join('')}
      <div class="between" style="margin-top:10px"><span class="small"><b style="color:var(--ink)">${st.n} month${st.n === 1 ? '' : 's'}</b> in a row with every payment made</span></div>
      <div class="dots" aria-label="Last 12 months">${dots.join('')}</div></div>` : ''}
    <div class="cols">
      ${parts.length ? `<div class="card"><h3><span>Where your money is</span></h3><div class="chips" style="margin:2px 0 10px"><button class="chip" data-alloc="class" aria-pressed="${UI.allocBy !== 'region'}">Asset class</button><button class="chip" data-alloc="region" aria-pressed="${UI.allocBy === 'region'}">Region</button></div>
        <div class="alloc"><svg id="donut" role="img" aria-label="Allocation"></svg><div class="legend">${parts.map(p => `<div class="${p.cls}"><i></i><span>${esc(p.label)}</span><b>${esc(pct(p.value / F.A * 100))}</b></div>`).join('')}</div></div></div>` : ''}
      <div class="card"><h3><span>Health checks</span>${issues.length ? `<span class="small">${issues.length} to look at</span>` : ''}</h3>
        ${shown.length ? shown.map(c => `<div class="chk ${c.lvl}"><div><strong>${esc(c.title)}</strong><p>${esc(c.body)}</p></div></div>`).join('') : '<p class="muted">Nothing needs fixing.</p>'}
        ${ck.length > shown.length || UI.allChecks ? `<button class="btn ghost sm" data-act="allChecks">${UI.allChecks ? 'Show fewer' : `Show all ${ck.length}`}</button>` : ''}</div>
    </div>
    <p class="small" style="text-align:center;margin-top:16px">${anyLive() ? `Prices ${esc(ago(meta.prices))} · ` : ''}${Sync.on() ? `Synced ${esc(ago(meta.synced))}` : 'Saved on this device'}</p>`;
    if (series.length > 1) CH.line($('#homeChart'), { series: [{ v: series.map(x => x[1]), area: true }], xLabel: i => keyLabel(series[i][0]), yFmt: v => short(v), tipEl: $('#homeTip'), tip: i => `${keyLabel(series[i][0])}: ${money(series[i][1])}`, ticks: 3 });
    if (parts.length) CH.donut($('#donut'), parts, F.assets.length + ' held');
  }

  /* ---------- HOLDINGS ---------- */
  function holdingSub(h) {
    const bits = [];
    if (h.link && num(h.units) > 0) {
      if (h.link.src === 'gold') bits.push(`${+num(h.units).toFixed(3)} g ${num(h.link.carat) || 24}K`);
      else bits.push(`${+num(h.units).toFixed(3)} ${h.link.src === 'mf' ? 'units' : 'shares'}${num(h.price) ? ' × ' + money(num(h.price), h.cur) : ''}`);
    } else bits.push(h.kind);
    if (h.platform) bits.push(h.platform);
    if (h.debt && h.bm) bits.push(`EMI ${money(num(h.monthly), h.cur)}`);
    else if (h.bm) bits.push(`${money(num(h.monthly), h.cur)}/mo`);
    return bits.join(' · ');
  }
  function holdingRow(h) {
    const g = h.bi != null ? h.bv - h.bi : null, gp = g != null && h.bi ? g / h.bi * 100 : null;
    const stale = !h.updated || Date.now() - h.updated > 45 * C.DAY;
    const initials = String(h.name).trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase() || '?';
    return `<button class="item${h.mine ? '' : ' off'}" data-hold="${esc(h.id)}"><span class="av ${GCLS[h.grp] || 'k6'}">${esc(initials)}</span>
      <span><span class="t">${esc(h.name)}</span><span class="s">${esc(holdingSub(h))}${h.ef ? ' · Emergency fund' : ''}</span></span>
      <span class="v">${esc(money(h.bv))}<small class="${h.debt ? 'muted' : gp == null ? 'muted' : g >= 0 ? 'pos' : 'neg'}">${h.debt ? 'owed' : gp == null ? (stale ? 'old value' : 'no cost') : esc((g >= 0 ? '+' : '') + pct(gp))}${h.link && !stale ? ' · live' : stale && !h.debt && gp != null ? ' · old' : ''}</small></span></button>`;
  }
  function buildHoldings() {
    const el = $('#tab-holdings');
    el.innerHTML = `<div id="hSum"></div>
      <div class="row" style="margin:4px 0 8px"><button class="btn yel sm" data-act="update">Update values</button><button class="btn sm" data-go="more:import">Import</button>${''}<button class="btn sm" data-act="refresh">Refresh prices</button></div>
      <div class="search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input type="search" id="hq" placeholder="Search holdings" aria-label="Search holdings" autocomplete="off"></div>
      <div id="hList"></div><button class="fab" data-act="addHolding"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Add</button>`;
    $('#hq').addEventListener('input', renderHoldings);
  }
  function renderHoldings() {
    if (!$('#hList')) buildHoldings();
    const F = figures(), q = ($('#hq').value || '').trim().toLowerCase();
    $('#hSum').innerHTML = F.hs.length ? `<div class="card"><div class="sumrow"><div><span>Value</span><b>${esc(short(F.A))}</b></div><div><span>Invested</span><b>${F.inv ? esc(short(F.inv)) : '—'}</b></div><div><span>Gain</span><b class="${F.gain >= 0 ? 'pos' : 'neg'}">${F.inv ? esc((F.gain >= 0 ? '+' : '') + short(F.gain)) : '—'}</b></div></div>${F.unknownInv.length ? `<p class="small" style="margin:8px 0 0">${F.unknownInv.length} holding${F.unknownInv.length > 1 ? 's have' : ' has'} no amount invested, so ${F.unknownInv.length > 1 ? 'they are' : 'it is'} left out of the gain.</p>` : ''}</div>` : '';
    const match = h => !q || [h.name, h.kind, h.platform, h.notes, h.grp].some(x => String(x || '').toLowerCase().includes(q));
    const sorted = arr => arr.filter(match).sort((a, b) => b.bv - a.bv);
    const groups = C.breakdown(F.assets, h => h.grp).map(([g]) => g);
    let html = '';
    groups.forEach(g => { const arr = sorted(F.assets.filter(h => h.grp === g)); if (arr.length) html += `<div class="grp"><span>${esc(g)}</span><span>${esc(short(arr.reduce((a, h) => a + h.bv, 0)))}</span></div><div class="list">${arr.map(holdingRow).join('')}</div>`; });
    const zero = sorted(F.assets.filter(h => !(h.bv > 0))); if (zero.length) html += `<div class="grp"><span>Nothing in yet</span><span></span></div><div class="list">${zero.map(holdingRow).join('')}</div>`;
    const dl = sorted(F.debts); if (dl.length) html += `<div class="grp"><span>Loans</span><span>${esc(short(F.D))}</span></div><div class="list">${dl.map(holdingRow).join('')}</div>`;
    const ot = sorted(F.hs.filter(h => !h.mine)); if (ot.length) html += `<div class="grp"><span>Set aside for others, not counted</span><span>${esc(short(F.other))}</span></div><div class="list">${ot.map(holdingRow).join('')}</div>`;
    $('#hList').innerHTML = F.hs.length ? (html || '<div class="empty">Nothing matches.</div>') : '<div class="empty">No holdings yet. Import a statement or tap Add.</div>';
  }
  function holdingDetail(id) {
    const raw = S.holdings[id]; if (!raw) return;
    const h = C.normHolding(id, raw, S.cfg), F = figures(), g = h.bi != null ? h.bv - h.bi : null;
    const x = C.holdingXirr(raw), goals = Object.entries(S.goals).filter(([, gg]) => !gg.allMine && C.goalAlloc(gg)[id] > 0);
    const facts = [];
    const add = (k, v) => facts.push(`<span>${esc(k)}</span><b>${esc(v)}</b>`);
    if (h.debt) {
      const a = C.amortize(num(raw.value), raw.rate, raw.monthly), t = C.emiTick(num(raw.value), raw.rate, raw.monthly);
      add('EMI', money(num(raw.monthly), h.cur)); add('Interest rate', pct(num(raw.rate)) + ' a year');
      add('Interest this month', money(t.interest, h.cur)); add('Principal this month', money(t.principal, h.cur));
      add('Cleared', a.months < 0 ? 'Never at this EMI' : a.months === 0 ? 'Now' : simLabel(a.months)); if (a.months > 0) add('Interest still to pay', money(a.interest, h.cur));
    } else {
      add('Put in', h.bi != null ? money(h.bi) + (h.biApprox ? ' (at today\'s rate)' : '') : 'Not set');
      if (g != null) add('Gain', `${g >= 0 ? '+' : ''}${money(g)} (${pct(g / h.bi * 100)})`);
      if (x != null) add('Annual return (XIRR)', pct(x * 100));
      if (h.link && num(h.units)) { add(h.link.src === 'gold' ? 'Weight' : 'Units', `${+num(h.units).toFixed(4)}${h.link.src === 'gold' ? ' g, ' + (num(h.link.carat) || 24) + ' carat' : ''}`); if (num(raw.price)) add(h.link.src === 'gold' ? 'Gold price per g' : 'Price', `${money(num(raw.price), h.cur)}${raw.priceAt ? ' on ' + dateLabel(raw.priceAt) : ''}`); }
      if (num(raw.monthly)) add('Monthly', money(num(raw.monthly), h.cur) + (h.ends ? ' until ' + keyLabel(h.ends) : ''));
      if (h.link && h.link.src === 'daily') add('Interest', `${pct(num(raw.rate))} a year, added daily. Estimated since ${raw.asOf ? esc(raw.asOf) : 'today'}`);
      else add('Expected return', raw.rate === '' || raw.rate == null ? 'Not set' : pct(num(raw.rate)) + ' a year');
    }
    if (h.cur !== base()) add('In ' + h.cur, money(num(raw.value), h.cur));
    add('Value last updated', raw.updated ? dateLabel(raw.updated) : 'Never');
    const src = h.link ? (h.link.src === 'mf' ? `Priced from AMFI NAVs, fund code ${h.link.code}` : h.link.src === 'stock' ? `Priced by Alpha Vantage as ${h.link.sym}` : 'Priced from the gold spot price') : '';
    openSheet(h.name, `<div><div class="small">${esc(h.kind)}${h.platform ? ' · ' + esc(h.platform) : ''}</div><div class="dv">${esc(money(h.bv))}</div>${h.mine ? '' : '<span class="tag">Not counted in your net worth</span>'}${h.ef ? '<span class="tag y">Emergency fund</span>' : ''}${src ? `<span class="tag live">${esc(src)}</span>` : ''}</div>
      <div class="facts">${facts.join('')}</div>
      ${goals.length ? `<div><h3>Funds these goals</h3>${goals.map(([gid, gg]) => `<div class="between small"><span>${esc(gg.name)}</span><b>${esc(Math.round(C.goalAlloc(gg)[id]))}%</b></div>`).join('')}</div>` : ''}
      ${raw.notes ? `<p class="small">${esc(raw.notes)}</p>` : ''}
      ${Array.isArray(raw.txns) && raw.txns.length ? `<details><summary>Transactions (${raw.txns.length})</summary><table class="imp">${raw.txns.slice(-60).reverse().map(t => `<tr><td>${esc(t.d)}</td><td class="n">${esc(money(num(t.amt), h.cur))}</td></tr>`).join('')}</table></details>` : ''}`,
      `<button class="btn pri" value="edit">Edit</button>${h.link ? '' : '<button class="btn" value="confirm">Value is right</button>'}<button class="btn danger" value="del">Delete</button>`, v => {
        if (v === 'edit') return editHolding(id);
        if (v === 'confirm') { put('holdings', id, { ...raw, updated: Date.now() }); closeSheet(); return toast('Marked as up to date'); }
        if (v === 'del') { closeSheet(); del('holdings', id); toast(`Deleted ${raw.name}`, () => put('holdings', id, raw)); }
      });
  }
  const RATE_HINT = { 'Cash': '3.5', 'Fixed income': '7', 'Equity': '12', 'Retirement': '8', 'Real assets': '8', 'Alternative': '8', 'Other': '6', 'Debt': '9' };
  function editHolding(id, preset) {
    const old = id ? S.holdings[id] : null;
    const h = old ? { ...old } : { name: '', kind: 'Equity mutual fund', region: 'India', cur: base(), platform: '', invested: '', value: '', monthly: '', rate: '', mine: true, fromPay: true, ef: false, notes: '', ...(preset || {}) };
    const mode = h.link ? h.link.src : 'manual';
    const tn = C.typeList(S.cfg).map(t => t.name); if (h.kind && !tn.includes(h.kind)) tn.push(h.kind);
    const curs = [...new Set([...C.CURS, base(), h.cur || base()])];
    const lv = live();
    openSheet(id ? 'Edit holding' : 'Add holding', `
      ${field('Name', 'name', h.name, 'text', 'required placeholder="e.g. Savings account, Nifty 50 index fund, Home loan" autocomplete="off"')}
      <div class="g2">${sel('Type', 'kind', tn, h.kind)}${sel('Region', 'region', [...new Set([...C.REGIONS, C.regionOf(h)])], C.regionOf(h))}</div>
      <div data-asset><label>How is it valued?</label><div class="seg" role="radiogroup">${[['manual', 'I type it'], ['mf', 'Fund NAV'], ['stock', 'Stock price'], ['gold', 'Gold price'], ['daily', 'Daily interest']].map(([v, t]) => `<label><input type="radio" name="mode" value="${v}" ${mode === v ? 'checked' : ''}>${t}</label>`).join('')}</div></div>
      <div data-mode="mf" class="pane" style="padding:0">
        <label>Find the fund<input name="mfq" type="search" placeholder="e.g. Parag Parikh Flexi Cap Direct" autocomplete="off"></label><div class="results" id="mfRes"></div>
        <div class="g2">${field('AMFI scheme code', 'code', h.link && h.link.src === 'mf' ? h.link.code : '', 'text', 'inputmode="numeric" autocomplete="off"')}${field('Units you hold', 'units_mf', mode === 'mf' ? h.units : '', 'number', 'min="0"')}</div></div>
      <div data-mode="stock" class="g2">${field('Symbol', 'sym', h.link && h.link.src === 'stock' ? h.link.sym : '', 'text', 'placeholder="e.g. RELIANCE.BSE" autocapitalize="characters" autocomplete="off"')}${field('Quantity', 'units_stock', mode === 'stock' ? h.units : '', 'number', 'min="0"')}<p class="small" style="grid-column:1/-1">Indian shares end in .BSE, e.g. TCS.BSE</p></div>
      <div data-mode="daily"><p class="small">An estimate: interest is added daily at this rate, the way slice atom pays it (6% a year on Dec 18, 2026). Correct the balance from the Slice app now and then.</p></div>
      <div data-mode="gold" class="g2">${field('Grams', 'units_gold', mode === 'gold' ? h.units : '', 'number', 'min="0"')}${sel('Purity', 'carat', [['24', '24 carat (99.9%)'], ['22', '22 carat (91.6%)'], ['18', '18 carat (75%)']], String(h.link && h.link.carat || 24))}<p class="small" style="grid-column:1/-1">Gold ETFs and funds: use Fund or Stock.</p></div>
      <div class="g2">${sel('Currency', 'cur', curs, h.cur || base())}${field('Platform or app', 'platform', h.platform, 'text', 'autocomplete="off"')}</div>
      <div class="g2">${field(C.groupOf(h.kind, S.cfg) === 'Debt' ? 'Amount owed now' : 'Value now', 'value', h.value, 'number', 'min="0"')}<span data-asset>${field('Total you put in', 'invested', h.invested === 0 ? '' : h.invested, 'number', 'min="0" placeholder="Leave blank if unknown"')}</span></div>
      <div data-fx>${field('What it cost you in ' + base() + ' (optional)', 'investedBase', h.investedBase, 'number', 'min="0" placeholder="Makes the gain include currency moves"')}</div>
      <div class="g2">${field(C.groupOf(h.kind, S.cfg) === 'Debt' ? 'EMI each month' : 'Monthly amount (SIP, RD…)', 'monthly', h.monthly, 'number', 'min="0"')}${field(C.groupOf(h.kind, S.cfg) === 'Debt' ? 'Interest rate (% a year)' : 'Expected return (% a year)', 'rate', h.rate, 'number', `placeholder="e.g. ${RATE_HINT[C.groupOf(h.kind, S.cfg)] || 8}"`)}</div>
      ${field('Last monthly payment (blank = ongoing)', 'ends', C.endsOf(h), 'month')}
      <div data-asset>${cb('Counts in my net worth', 'mine', h.mine !== false)}${cb('Paid from my take-home pay', 'fromPay', h.fromPay !== false)}${cb('Part of my emergency fund', 'ef', h.ef)}</div>
      <label>Notes<textarea name="notes" rows="2">${esc(h.notes)}</textarea></label>`,
      `<button class="btn pri" value="ok">Save</button><button class="btn" type="button" data-close>Cancel</button>`, () => {
        const f = sf.elements, name = f.name.value.trim();
        if (!name) { f.name.focus(); return toast('Give it a name'); }
        const debt = C.groupOf(f.kind.value, S.cfg) === 'Debt', md = debt ? 'manual' : (sf.querySelector('[name=mode]:checked') || {}).value || 'manual';
        const d = { ...(old || {}), name, kind: f.kind.value, region: f.region.value, cur: f.cur.value, platform: f.platform.value.trim(), value: num(f.value.value), invested: f.invested.value === '' || debt ? '' : num(f.invested.value),
          monthly: num(f.monthly.value), rate: f.rate.value === '' ? '' : num(f.rate.value), ends: f.ends.value || '', mine: debt ? true : f.mine.checked, fromPay: debt ? true : f.fromPay.checked, ef: !debt && f.ef.checked, notes: f.notes.value.trim() };
        delete d.monthsLeft;
        d.investedBase = f.cur.value !== base() && f.investedBase.value !== '' ? num(f.investedBase.value) : undefined; if (d.investedBase === undefined) delete d.investedBase;
        const prevLink = old && old.link ? JSON.stringify(old.link) : '';
        if (md === 'mf') { if (!/^\d{3,8}$/.test(f.code.value.trim())) { f.code.focus(); return toast('Pick the fund or type its AMFI code'); } d.link = { src: 'mf', code: f.code.value.trim() }; d.units = num(f.units_mf.value); }
        else if (md === 'stock') { const sym = f.sym.value.trim().toUpperCase(); if (!/^[A-Z0-9.&_-]{1,20}$/.test(sym)) { f.sym.focus(); return toast('Enter the stock symbol'); } d.link = { src: 'stock', sym }; d.units = num(f.units_stock.value); }
        else if (md === 'gold') { d.link = { src: 'gold', carat: num(f.carat.value) || 24 }; d.units = num(f.units_gold.value); }
        else if (md === 'daily') { d.link = { src: 'daily' }; delete d.units; delete d.price; delete d.priceAt; }
        else { delete d.link; delete d.units; delete d.price; delete d.priceAt; delete d.asOf; }
        if (d.link && JSON.stringify(d.link) !== prevLink) { delete d.price; delete d.priceAt; }
        if (d.link && num(d.price) > 0 && md !== 'gold') d.value = C.round2(d.units * num(d.price));
        if (!old || num(old.value) !== d.value || !old.updated) d.updated = Date.now();
        // A fund, share or gold priced from the market keeps itself up to date: its price source is switched on.
        if (['mf', 'stock', 'gold'].includes(md) && !live()[md]) put('cfg', 'main', { ...S.cfg, live: { ...live(), [md]: true }, liveAsked: true }, true);
        if (d.cur !== base() && d.link && !live().fx) put('cfg', 'main', { ...S.cfg, live: { ...live(), fx: true }, liveAsked: true }, true);
        if (md === 'daily') { d.asOf = todayISO(); if (f.rate.value === '') d.rate = 6; }
        const nid = id || uid('h');
        put('holdings', nid, d); closeSheet();
        if (md === 'stock' && !ST.keys().av) { toast('Add a free Alpha Vantage key under More, Live prices, so it updates'); return; }
        if (d.cur !== base() && !num((S.cfg.rates || {})[d.cur]) && !live().fx) toast(`Set the ${d.cur} exchange rate in Settings`);
        else if (d.link && !num(d.price) && live()[md]) refreshPrices({ quiet: true });
        else toast(id ? 'Saved' : `Added ${name}`);
      }, form => {
        const sync = () => {
          const debt = C.groupOf(form.elements.kind.value, S.cfg) === 'Debt', md = debt ? 'manual' : (form.querySelector('[name=mode]:checked') || {}).value;
          $$('[data-asset]', form).forEach(e => e.hidden = debt);
          $$('[data-mode]', form).forEach(e => e.hidden = e.dataset.mode !== md);
          $$('[data-fx]', form).forEach(e => e.hidden = debt || form.elements.cur.value === base());
          const kv = form.elements.value.closest('label'); kv.firstChild.textContent = debt ? 'Amount owed now' : md === 'daily' ? 'Balance now' : md !== 'manual' ? 'Value now (updates with the price)' : 'Value now';
          form.elements.monthly.closest('label').firstChild.textContent = debt ? 'EMI each month' : 'Monthly amount (SIP, RD…)';
          form.elements.rate.closest('label').firstChild.textContent = debt || md === 'daily' ? 'Interest rate (% a year)' : 'Expected return (% a year)';
          form.elements.rate.placeholder = 'e.g. ' + (RATE_HINT[C.groupOf(form.elements.kind.value, S.cfg)] || 8);
        };
        form.addEventListener('change', e => { if (['kind', 'mode', 'cur'].includes(e.target.name)) sync(); }); sync();
        const q = form.elements.mfq;
        if (q) {
          let t = null;
          q.addEventListener('input', () => {
            clearTimeout(t); const v = q.value.trim(); if (v.length < 3) { $('#mfRes').innerHTML = ''; return; }
            t = setTimeout(async () => {
              $('#mfRes').innerHTML = '<span class="small">Searching…</span>';
              try {
                const list = await P.mfSearch(v);
                $('#mfRes').innerHTML = list.length ? list.map(x => `<button type="button" data-code="${esc(x.code)}" data-name="${esc(x.name)}">${esc(x.name)}<br><span class="small">Code ${esc(x.code)}</span></button>`).join('') : '<span class="small">No funds found.</span>';
              } catch (e) { $('#mfRes').innerHTML = `<span class="small">Search failed: ${esc(e.message)}. Type the AMFI code instead.</span>`; }
            }, 350);
          });
          $('#mfRes').addEventListener('click', e => {
            const b = e.target.closest('[data-code]'); if (!b) return;
            form.elements.code.value = b.dataset.code; if (!form.elements.name.value.trim()) form.elements.name.value = b.dataset.name;
            $$('#mfRes button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
          });
        }
      });
  }
  function updateValues() {
    const all = hs().sort((a, b) => (a.debt - b.debt) || (b.bv - a.bv)), manual = all.filter(h => !h.link), linked = all.filter(h => h.link);
    const rates = live().fx ? [] : [...new Set(all.map(h => h.cur).filter(c => c !== base()))];
    openSheet('Update values', `<p class="small" style="margin:0">Type today's values. Tick "Still right" if unchanged.</p>
      ${linked.length ? `<p class="small" style="margin:0">${linked.length} auto-priced, not shown.</p>` : ''}
      ${manual.map(h => `<div class="uv"><label style="color:var(--ink)" for="u_${esc(h.id)}">${esc(h.name)}<span class="small">${h.debt ? 'Owed · ' : ''}${esc(h.cur)}${h.updated ? ' · ' + esc(dateLabel(h.updated)) : ''}</span></label><input id="u_${esc(h.id)}" name="u_${esc(h.id)}" type="number" inputmode="decimal" step="any" value="${esc(num(S.holdings[h.id].value))}">${cb('Still right', 'k_' + h.id, false)}</div>`).join('')}
      ${rates.map(c => `<div class="uv"><label style="color:var(--ink)" for="r_${esc(c)}">1 ${esc(c)} in ${esc(base())}</label><input id="r_${esc(c)}" name="r_${esc(c)}" type="number" inputmode="decimal" step="any" value="${esc((S.cfg.rates || {})[c] ?? '')}"></div>`).join('')}
      ${manual.length ? '' : '<p class="muted">Nothing to update by hand.</p>'}`,
      `<button class="btn pri" value="ok">Save</button><button class="btn" type="button" data-close>Cancel</button>`, () => {
        const f = sf.elements; let n = 0, k = 0;
        if (rates.length) { const r = { ...(S.cfg.rates || {}) }; let ch = false; rates.forEach(c => { const x = num(f['r_' + c].value); if (x > 0 && x !== num(r[c])) { r[c] = x; ch = true; } }); if (ch) put('cfg', 'main', { ...S.cfg, rates: r }, true); }
        manual.forEach(h => {
          const src = S.holdings[h.id]; if (!src) return; const nv = num(f['u_' + h.id].value);
          if (nv !== num(src.value)) { n++; put('holdings', h.id, { ...src, value: nv, updated: Date.now() }, true); }
          else if (f['k_' + h.id].checked) { k++; put('holdings', h.id, { ...src, updated: Date.now() }, true); }
        });
        closeSheet(); render(); toast(`${n} value${n === 1 ? '' : 's'} changed${k ? `, ${k} confirmed` : ''}`);
      });
  }

  /* ---------- GOALS ---------- */
  function renderGoals() {
    const el = $('#tab-goals'), gs = Object.entries(S.goals).map(([id, g]) => ({ id, ...g })).sort((a, b) => num(a.order) - num(b.order));
    const H = hs(), use = C.allocUse(gs), over = Object.entries(use).filter(([id, p]) => p > 100.5 && S.holdings[id]);
    const ctx = { cur: cur(), inflation: S.cfg.inflation, skip: paidNow() };
    const card = g => {
      const p = C.goalPlan(g, H, ctx), etaTxt = p.eta < 0 ? 'Not within 50 years' : p.eta === 0 ? 'Reached' : simLabel(p.eta);
      let v, pill;
      if (!p.linked) { v = `<div class="verdict bad">No holdings fund this goal yet.</div>`; pill = ['bad', 'Not funded']; }
      else if (p.eta === 0) { v = `<div class="verdict ok">Reached. Time to set the next one.</div>`; pill = ['ok', 'Reached']; }
      else if (p.passed) { v = `<div class="verdict bad">The deadline has passed. Pick a new date.</div>`; pill = ['bad', 'Past date']; }
      else if (!g.by) { v = `<div class="verdict ${p.eta < 0 ? 'bad' : ''}">At today's pace you get there ${p.eta < 0 ? 'not within 50 years' : 'around ' + esc(etaTxt)}. Give it a deadline to know if that's soon enough.</div>`; pill = ['', 'No deadline']; }
      else if (p.onTrack) { v = `<div class="verdict ok">On track: about ${esc(short(p.projected))} by ${esc(keyLabel(g.by))}, reached around ${esc(etaTxt)}.</div>`; pill = ['ok', 'On track']; }
      else { v = `<div class="verdict bad">Behind: about ${esc(short(p.projected))} by ${esc(keyLabel(g.by))}, ${esc(short(p.need - p.projected))} short. Put in ${esc(money(p.extraNeeded))} more a month (${esc(money(p.monthly + p.extraNeeded))} in total) to make it, or move the date to ${p.eta < 0 ? 'beyond 50 years' : esc(etaTxt)}.</div>`; pill = ['bad', 'Behind']; }
      const lp = p.lumpOn && p.need ? Math.min(100, (p.now + num(g.lumpAmt)) / (p.need || p.targetNow) * 100) : null;
      const tgt = p.need != null ? p.need : p.targetNow;
      return `<article class="card goal"><h3><span>${esc(g.name)}</span><span class="pill ${pill[0]}">${esc(pill[1])}</span></h3>
        <div class="bar" role="progressbar" aria-valuenow="${Math.round(p.progress * 100)}" aria-valuemin="0" aria-valuemax="100"><div style="width:${(p.progress * 100).toFixed(1)}%"></div>${lp != null ? `<u style="left:calc(${lp.toFixed(1)}% - 2px)" title="With the expected lump sum"></u>` : ''}</div>
        <div class="small">${esc(money(p.now))} of ${esc(money(tgt))}${p.real && p.need != null ? ` (${esc(short(p.target))} in today's money)` : ''}, ${Math.round(p.progress * 100)}%</div>
        <div class="kv"><div>Deadline<b>${esc(g.by ? keyLabel(g.by) : 'None')}</b></div><div>At today's pace<b>${esc(etaTxt)}</b></div><div>Going in each month<b>${esc(money(p.monthly))}</b></div><div>Needed each month<b>${p.extraNeeded == null ? '—' : esc(money(p.monthly + p.extraNeeded))}</b></div></div>
        ${num(g.lumpAmt) > 0 ? cb(`Count ${g.lumpLabel || 'the lump sum'} of ${money(num(g.lumpAmt))}${C.isMonthKey(g.lumpMonth) ? ' in ' + keyLabel(g.lumpMonth) : ''}`, 'lump', g.lumpOn, `data-lump="${esc(g.id)}"`) : ''}
        ${v}
        <div class="between" style="margin-top:10px"><span class="small">${g.allMine ? 'Funded by your whole net worth' : esc(p.parts.map(h => `${h.name} ${Math.round(h.share * 100)}%`).join(', '))}</span><button class="btn sm" data-goal="${esc(g.id)}">Edit</button></div></article>`;
    };
    el.innerHTML = (over.length ? `<div class="card" style="border-left:5px solid var(--bad)"><h3>Some holdings are promised twice</h3><p class="small" style="margin:0">${over.map(([id, p]) => `${esc(S.holdings[id].name)}: ${Math.round(p)}%`).join(', ')}. Lower the shares in your goals so the total is 100% or less, or these goals look better funded than they are.</p></div>` : '')
      + (gs.length ? `<div class="cols">${gs.map(card).join('')}</div>` : `<div class="empty">No goals yet.<br><br><button class="btn pri" data-act="addGoal">Add a goal</button></div>`)
      + `<button class="fab" data-act="addGoal"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Goal</button>`;
  }
  function editGoal(id) {
    const old = id ? S.goals[id] : null;
    const g = old ? { ...old } : { name: '', target: '', by: C.addMonths(cur(), 60), real: true, alloc: {}, allMine: false, lumpAmt: '', lumpMonth: '', lumpLabel: '', lumpOn: false, order: Object.keys(S.goals).length };
    const al = C.goalAlloc(g), use = C.allocUse(Object.entries(S.goals).filter(([k]) => k !== id).map(([, x]) => x));
    const assets = hs().filter(h => !h.debt && h.mine).sort((a, b) => b.bv - a.bv);
    openSheet(id ? 'Edit goal' : 'Add goal', `
      ${field('Goal', 'name', g.name, 'text', 'required placeholder="e.g. House deposit, Child\'s education, Retire" autocomplete="off"')}
      <div class="g2">${field('Target (' + base() + ')', 'target', g.target, 'number', 'min="0" required')}${field('Deadline', 'by', g.by, 'month')}</div>
      ${cb(`Target is in today's money (grows with ${num(S.cfg.inflation)}% inflation)`, 'real', g.real !== false && (old ? !!old.real : true))}<p class="small" id="realNote" style="margin:-6px 0 0"></p>
      <fieldset><legend>Paid for by</legend>
        <div class="seg"><label><input type="radio" name="fund" value="some" ${g.allMine ? '' : 'checked'}>Chosen holdings</label><label><input type="radio" name="fund" value="all" ${g.allMine ? 'checked' : ''}>Whole net worth</label></div>
        <div id="allocBox">${assets.length ? assets.map(h => { const free = Math.max(0, 100 - (use[h.id] || 0)); return `<div class="al"><label class="cb" for="a_${esc(h.id)}" style="min-height:0">${esc(h.name)}<span class="small" style="display:block">${esc(short(h.bv))} · ${Math.round(free)}% free</span></label><input id="a_${esc(h.id)}" name="a_${esc(h.id)}" type="number" inputmode="decimal" min="0" max="100" step="1" placeholder="0%" value="${al[h.id] ? esc(Math.round(al[h.id] * 100) / 100) : ''}"></div>`; }).join('') + '<p class="small" style="margin:0">Type the % of each holding set aside for this goal.</p>' : '<span class="small">Add holdings first.</span>'}</div>
        <p class="small" id="allNote" style="margin:0">Everything you own minus loans.</p>
      </fieldset>
      <fieldset><legend>One-time money you expect (optional)</legend><div class="g2">${field('Amount', 'lumpAmt', g.lumpAmt, 'number', 'min="0"')}${field('Expected in', 'lumpMonth', g.lumpMonth, 'month')}</div>${field('What it is', 'lumpLabel', g.lumpLabel, 'text', 'placeholder="e.g. bonus, maturing FD"')}</fieldset>`,
      `<button class="btn pri" value="ok">Save</button><button class="btn" type="button" data-close>Cancel</button>${id ? '<button class="btn danger" value="del">Delete</button>' : ''}`, v => {
        if (v === 'del') { closeSheet(); del('goals', id); return toast('Goal deleted', () => put('goals', id, old)); }
        const f = sf.elements; if (!f.name.value.trim()) { f.name.focus(); return toast('Give the goal a name'); }
        if (!(num(f.target.value) > 0)) { f.target.focus(); return toast('Enter a target amount'); }
        const allMine = f.fund.value === 'all', alloc = {};
        if (!allMine) assets.forEach(h => { const p = C.clamp(num(f['a_' + h.id].value), 0, 100); if (p > 0) alloc[h.id] = p; });
        const d = { ...g, name: f.name.value.trim(), target: num(f.target.value), by: f.by.value, real: f.real.checked, allMine, alloc, holdings: Object.keys(alloc), lumpAmt: num(f.lumpAmt.value), lumpMonth: f.lumpMonth.value, lumpLabel: f.lumpLabel.value.trim() };
        closeSheet(); put('goals', id || uid('g'), d);
        const over = Object.entries(C.allocUse(Object.values(S.goals))).filter(([, p]) => p > 100.5);
        if (over.length) toast('Some holdings are now promised more than 100%. See Goals.');
      }, form => {
        const upd = () => {
          const all = form.elements.fund.value === 'all'; $('#allocBox').hidden = all; $('#allNote').hidden = !all;
          const t = num(form.elements.target.value), by = form.elements.by.value, n = C.isMonthKey(by) ? C.mdiff(by, cur()) + 1 : 0;
          $('#realNote').textContent = form.elements.real.checked && t > 0 && n > 0 ? `That is about ${money(t * Math.pow(1 + num(S.cfg.inflation) / 100, n / 12))} in ${keyLabel(by)}.` : '';
        };
        form.addEventListener('input', upd); form.addEventListener('change', upd); upd();
      });
  }

  /* ---------- PLAN ---------- */
  function buildPlan() {
    const el = $('#tab-plan');
    const hz = [[12, '1Y'], [36, '3Y'], [60, '5Y'], [120, '10Y'], [240, '20Y'], [360, '30Y']];
    el.innerHTML = `<div class="card"><h3 id="projT">Projection</h3><div class="chips" id="hz">${hz.map(([v, t]) => `<button class="chip" data-hz="${v}" aria-pressed="${(UI.hz || 120) === v}">${t}</button>`).join('')}</div>
      <div class="tip" id="projTip" aria-live="polite"></div><svg class="chart" id="projChart" role="img" aria-label="Net worth projection"></svg>
      <div class="ctl"><label>Extra each month<input id="pExtra" type="number" inputmode="decimal" min="0" step="500" value="${esc(UI.extra || '')}" placeholder="0"></label><label>Yearly step-up %<input id="pStep" type="number" inputmode="decimal" min="0" max="50" step="1" value="${esc(UI.step || '')}" placeholder="0"></label></div>
      ${cb("Show in today's money", 'pReal', UI.real, 'id="pReal"')}${cb('Keep saving a loan\'s EMI once it is cleared', 'pRedir', UI.redirect !== false, 'id="pRedir"')}
      <p class="small" style="margin:4px 0 0">Dashed: no growth. Real returns swing year to year.</p></div>
      <div class="cols"><div class="card" id="miles"></div><div class="card" id="loans"></div></div>`;
    $('#hz').addEventListener('click', e => { const b = e.target.closest('[data-hz]'); if (!b) return; UI.hz = +b.dataset.hz; saveUI(); $$('#hz .chip').forEach(x => x.setAttribute('aria-pressed', String(x === b))); renderPlan(); });
    const keep = () => { UI.extra = $('#pExtra').value; UI.step = $('#pStep').value; UI.real = $('#pReal').checked; UI.redirect = $('#pRedir').checked; saveUI(); renderPlan(); };
    ['#pExtra', '#pStep'].forEach(s => $(s).addEventListener('input', keep)); ['#pReal', '#pRedir'].forEach(s => $(s).addEventListener('change', keep));
    $('#loans').addEventListener('input', e => { if (e.target.dataset.pre) loanResult(e.target.dataset.pre); });
  }
  function projOpts(F) { return { cur: cur(), extra: num(UI.extra), er: C.wrate(F.mine.filter(h => !h.debt), 'bm') || C.wrate(F.mine, 'bv'), step: num(UI.step), skip: paidNow(), redirect: UI.redirect !== false, rr: C.wrate(F.mine, 'bv') }; }
  function renderPlan() {
    if (!$('#projChart')) buildPlan();
    const F = figures(), n = UI.hz || 120, infl = num(S.cfg.inflation), real = !!UI.real, mine = F.mine;
    const dfl = arr => real ? arr.map((v, i) => v / Math.pow(1 + infl / 100, i / 12)) : arr;
    const o = projOpts(F), a = dfl(C.sim(mine, n, o)), b = dfl(C.sim(mine, n, { ...o, flat: true }));
    $('#projT').textContent = mine.length ? `${short(a[n])} in ${n / 12} year${n > 12 ? 's' : ''}${real ? " in today's money" : ''}` : 'Projection';
    if (mine.length) CH.line($('#projChart'), { series: [{ v: a, area: true }, { v: b, cls: 'ghost' }], xLabel: i => i === 0 ? 'Now' : simLabel(i), yFmt: v => short(v), tipEl: $('#projTip'), tip: i => `${simLabel(i)}: ${money(a[i])}, of which growth ${money(a[i] - b[i])}`, restTip: a[n] - b[n] > 0 ? `Growth adds ${short(a[n] - b[n])} on top of what you put in.` : '' });
    else $('#projChart').innerHTML = '';
    // Milestones on the same plan, out to 50 years.
    const long = C.sim(mine, 600, o), ess = num(S.cfg.essentials), first = (t, grow) => long.findIndex((v, i) => v >= (grow ? t * Math.pow(1 + infl / 100, i / 12) : t));
    const ms = [1e6, 2.5e6, 5e6, 1e7, 2e7, 5e7, 1e8].map(x => base() === 'INR' ? x : x / 100).filter(x => x > F.nw).slice(0, 3);
    const fi = ess * 12 * 25;
    $('#miles').innerHTML = `<h3>Milestones</h3>${mine.length ? `<div class="ms">${ms.map(x => { const m = first(x); return `<span>${esc(short(x))} net worth</span><b>${m < 0 ? 'Not within 50 years' : esc(simLabel(m))}</b>`; }).join('')}
      ${fi ? (() => { const m = first(fi, true); return `<span>Financial independence (${esc(short(fi))})</span><b>${m < 0 ? 'Not within 50 years' : esc(simLabel(m))}</b>`; })() : '<span>Set essentials to see financial independence</span><b></b>'}</div>` : '<p class="muted">Add holdings to see milestones.</p>'}`;
    if ($('#loans').contains(document.activeElement)) return;
    const loans = F.debts.filter(h => h.bv > 0);
    $('#loans').innerHTML = `<h3>Loans</h3>` + (loans.length ? loans.map(h => {
      const a = C.amortize(num(h.value), h.rate, h.monthly);
      return `<div class="loan" style="margin-bottom:14px"><div class="between"><b>${esc(h.name)}</b><span class="small">${esc(pct(num(h.rate)))} · EMI ${esc(money(num(h.monthly), h.cur))}</span></div>
        <div class="kv"><div>Owed<b>${esc(short(h.bv))}</b></div><div>Cleared<b>${a.months < 0 ? 'Never' : esc(simLabel(a.months))}</b></div><div>Interest left<b>${a.months < 0 ? '—' : esc(short(a.interest * h.fx))}</b></div></div>
        <label>Pay extra each month<input type="number" inputmode="decimal" min="0" step="1000" data-pre="${esc(h.id)}" placeholder="0"></label><p class="small" id="pre_${esc(h.id)}" style="margin:6px 0 0">Try an amount to see what it saves.</p></div>`;
    }).join('') : '<p class="muted">No loans.</p>');
  }
  function loanResult(id) {
    const h = S.holdings[id], inp = $(`[data-pre="${CSS.escape(id)}"]`), out = $('#pre_' + CSS.escape(id)); if (!h || !inp || !out) return;
    const x = num(inp.value); if (!x) { out.textContent = 'Try an amount to see what it saves.'; return; }
    const a = C.amortize(num(h.value), h.rate, h.monthly), b = C.amortize(num(h.value), h.rate, h.monthly, x);
    if (b.months < 0) { out.textContent = 'Still not enough to clear it.'; return; }
    out.textContent = a.months < 0 ? `Clears it ${simLabel(b.months)}.` : `Clears it ${a.months - b.months} months sooner (${simLabel(b.months)}) and saves ${money(a.interest - b.interest, h.cur || base())} of interest.`;
  }

  /* ---------- MORE ---------- */
  function buildMore() {
    const el = $('#tab-more');
    const sec = (id, title, sub, body) => `<details id="m-${id}"><summary><span>${title}<small>${sub}</small></span></summary><div class="pane">${body}</div></details>`;
    const isStandalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    el.innerHTML = `<div class="card menu">
      ${isStandalone ? '' : sec('install', 'Install on your phone', 'Opens full screen and works offline', `<div id="installBox"><p class="muted">${ios ? 'In Safari, tap the Share button, then <b>Add to Home Screen</b>.' : 'In Chrome, open the ⋮ menu and tap <b>Install app</b> or <b>Add to Home screen</b>.'}</p></div>`)}
      ${sec('import', 'Import statements', 'CAS, broker holdings, bank statement', `
        <div><h3>Mutual funds: CAS statement (PDF)</h3><p class="small">Detailed CAS from CAMS, KFintech or MF Central. Read on this phone only.</p><label class="btn">Choose CAS PDF<input type="file" id="casFile" accept="application/pdf,.pdf" hidden></label></div>
        <div class="hr"></div>
        <div><h3>Shares and funds: holdings CSV</h3><p class="small">Zerodha, Groww, Kuvera and most brokers.</p><label class="btn">Choose holdings CSV<input type="file" id="holdFile" accept=".csv,text/csv,text/plain" hidden></label></div>
        <div class="hr"></div>
        <div><h3>Bank statement CSV</h3><p class="small">Sets your balance and suggests pay and spending.</p><label class="btn">Choose bank CSV<input type="file" id="bankFile" accept=".csv,text/csv,text/plain" hidden></label></div>`)}
      ${sec('live', 'Live prices', 'Fund NAVs, gold, exchange rates, stocks', `<form id="liveForm" class="pane" style="padding:0">
        <p class="small">Only codes and symbols are sent, never amounts.</p>
        ${Object.entries(P.SOURCES).map(([k, s]) => `<label class="cb"><input type="checkbox" name="live_${k}"> <span><b>${esc(s.what[0].toUpperCase() + s.what.slice(1))}</b><span class="small" style="display:block">From <a href="${esc(s.site)}" target="_blank" rel="noopener noreferrer">${esc(s.name)}</a>. Sees ${esc(s.sees)}.</span></span></label>`).join('')}
        <div class="g2"><label>Alpha Vantage key (free)<input name="avKey" type="password" autocomplete="off" spellcheck="false" placeholder="Only for stock prices"></label><label>Gold premium over world price %<input name="goldPremium" type="number" inputmode="decimal" step="0.1" min="0"></label></div>
        <p class="small">Free key at alphavantage.co. Kept on this device only.</p>
        <div class="row"><button class="btn pri">Save</button><button class="btn" type="button" data-act="refreshForce">Refresh now</button></div>
        <p class="small" id="liveState"></p>
        <p class="small"><a href="https://www.exchangerate-api.com" target="_blank" rel="noopener noreferrer">Rates By Exchange Rate API</a> · Gold price from <a href="https://xaus.com" target="_blank" rel="noopener noreferrer">xaus.com</a> · NAVs via MFapi.in from AMFI.</p></form>`)}
      ${sec('settings', 'Your numbers', 'Currency, pay, essentials, inflation', `<form id="cfgForm" class="pane" style="padding:0">
        <div class="g2"><label>Main currency<select name="base" id="baseSel"></select></label><label>Monthly take-home pay<input name="income" type="number" inputmode="decimal" min="0"></label>
        <label>Monthly essentials<input name="essentials" type="number" inputmode="decimal" min="0"></label><label>Emergency cover target (months)<input name="coverTarget" type="number" inputmode="numeric" step="1" min="1"></label>
        <label>Inflation (% a year)<input name="inflation" type="number" inputmode="decimal" step="0.1" min="0"></label></div>
        <p class="small">Essentials: rent, EMIs, bills, insurance, fees.</p>
        <div id="fxBox"></div>
        <details><summary style="min-height:44px">Asset types</summary><div style="display:grid;gap:8px"><div id="typeList" style="display:grid;gap:8px"></div><button type="button" class="btn sm" id="addType">Add type</button><span class="small">Debt types subtract from net worth.</span></div></details>
        <div><button class="btn pri">Save</button></div></form>`)}
      ${sec('lock', 'App lock', 'PIN or fingerprint', `<div id="lockBox"></div>`)}
      ${sec('sync', 'Sync between devices', 'Through your own private GitHub repository', `<form id="syncForm" class="pane" style="padding:0" autocomplete="off">
        <p class="small">Use a <b>private</b> repo, never this app's own. Same details on each device.</p>
        <p>Status: <b id="syncState">Off</b></p>
        <div class="g2"><label>Private repository (owner/name)<input name="repo" placeholder="yourname/wealth-data" spellcheck="false" autocapitalize="off"></label><label>File name<input name="path" placeholder="wealth-data.json" spellcheck="false" autocapitalize="off"></label></div>
        <label>GitHub access token<input name="token" type="password" placeholder="github_pat_…" spellcheck="false" autocapitalize="off" autocomplete="off"></label>
        <label>Encryption passphrase<input name="pass" type="password" placeholder="Same on every device" spellcheck="false" autocapitalize="off" autocomplete="new-password"></label>
        <p class="small">Token: fine-grained, that repo only, Contents read and write.</p>
        <div class="row"><button class="btn pri">Save and sync</button><button type="button" class="btn" data-act="syncNow">Sync now</button><button type="button" class="btn danger" data-act="syncOff">Turn off here</button></div></form>`)}
      ${sec('backup', 'Backup and export', 'File backup, restore, Excel', `
                <label>Passphrase for the backup file (optional)<input id="bPass" type="password" autocomplete="new-password" placeholder="Leave blank for a plain file"></label>
        <div class="row"><button class="btn" data-act="dlBackup">Download backup</button><button class="btn" data-act="copyBackup">Copy as text</button><label class="btn">Restore from file<input id="fileB" type="file" accept=".json,application/json,text/plain" hidden></label></div>
        <textarea id="impT" placeholder="Or paste a backup here" aria-label="Backup to restore"></textarea>
        <div class="row"><button class="btn" data-act="restore">Restore pasted backup</button><span class="small" id="impN"></span></div>
        <div class="hr"></div><div class="row"><button class="btn sm" data-act="csvH">Holdings CSV</button><button class="btn sm" data-act="csvS">History CSV</button></div>`)}
      ${sec('history', 'Monthly history', 'Net worth recorded each month', `<div id="histBox"></div>`)}
      ${sec('look', 'Appearance', 'Theme', `<div class="seg" id="themeSeg">${[['', 'Auto'], ['light', 'Light'], ['dark', 'Dark']].map(([v, t]) => `<label><input type="radio" name="theme" value="${v}">${t}</label>`).join('')}</div>`)}
      ${sec('about', 'About and privacy', 'Where your data lives', `<p class="small">Data stays on this device. No accounts, ads or trackers. Clearing browser data erases it, so keep a backup.</p><p class="small">Not investment advice.</p>`)}
    </div>`;
    wireMore();
  }
  function renderMore() {
    if (!$('#cfgForm')) buildMore();
    const cf = $('#cfgForm');
    if (!cf.contains(document.activeElement)) {
      $('#baseSel').innerHTML = [...new Set([...C.CURS, base()])].map(c => `<option ${c === base() ? 'selected' : ''}>${esc(c)}</option>`).join('');
      for (const k of ['income', 'essentials', 'inflation', 'coverTarget']) cf.elements[k].value = S.cfg[k] ?? C.CFG0[k];
      const used = [...new Set(Object.values(S.holdings).map(h => h.cur).filter(c => c && c !== base()))];
      $('#fxBox').innerHTML = used.length ? `<fieldset><legend>Exchange rates${live().fx ? ' (updated automatically)' : ''}</legend><div class="g2">${used.map(c => `<label>1 ${esc(c)} in ${esc(base())}<input name="fx_${esc(c)}" type="number" inputmode="decimal" step="any" min="0" value="${esc((S.cfg.rates || {})[c] ?? '')}"></label>`).join('')}</div>${S.cfg.ratesAt ? `<span class="small">Rates from ${esc(dateLabel(S.cfg.ratesAt))}</span>` : ''}</fieldset>` : '';
      typeDraft = C.typeList(S.cfg).map(t => ({ ...t })); renderTypes();
    }
    const lf = $('#liveForm');
    if (!lf.contains(document.activeElement)) {
      const lv = live(); Object.keys(P.SOURCES).forEach(k => { lf.elements['live_' + k].checked = !!lv[k]; });
      lf.elements.avKey.value = ST.keys().av ? '••••••••' : ''; lf.elements.goldPremium.value = S.cfg.goldPremium ?? 6;
    }
    $('#liveState').textContent = anyLive() ? `Last refreshed ${ago(ST.meta().prices)}.` : 'Off. Nothing is sent to price services.';
    $$('#themeSeg input').forEach(i => { i.checked = (UI.theme || '') === i.value; });
    renderSyncState(); renderLockBox();
    const snaps = Object.entries(S.snaps).filter(([k]) => C.isMonthKey(k)).sort((a, b) => a[0] < b[0] ? 1 : -1);
    $('#histBox').innerHTML = snaps.length ? `<table class="imp">${snaps.slice(0, 60).map(([k, v], i) => { const p = snaps[i + 1], d = p && (p[1].cur || base()) === (v.cur || base()) ? num(v.nw) - num(p[1].nw) : null; return `<tr><td>${esc(keyLabel(k))}</td><td class="n">${esc(money(num(v.nw), v.cur || base()))}${d != null ? `<br><span class="small ${d >= 0 ? 'pos' : 'neg'}">${esc((d >= 0 ? '+' : '') + short(d, v.cur || base()))}</span>` : ''}</td><td class="n"><button class="btn ghost sm" data-delsnap="${esc(k)}" aria-label="Delete ${esc(keyLabel(k))}">×</button></td></tr>`; }).join('')}</table><p class="small">The latest value of each month is kept by itself.</p>` : '<p class="muted">Nothing recorded yet. This fills in by itself each month.</p>';
  }
  let typeDraft = [];
  function renderTypes() {
    $('#typeList').innerHTML = typeDraft.map((t, i) => `<div class="al" style="grid-template-columns:minmax(0,1fr) 9em 44px"><input value="${esc(t.name)}" data-tn="${i}" aria-label="Type name"><select data-tg="${i}" aria-label="Class">${C.GROUPS.map(g => `<option ${g === t.group ? 'selected' : ''}>${g}</option>`).join('')}</select><button type="button" class="ib" data-tr="${i}" aria-label="Remove ${esc(t.name)}">×</button></div>`).join('');
  }
  function renderSyncState(busy) {
    const el = $('#syncState'); if (!el) return;
    const f = $('#syncForm');
    if (!f.contains(document.activeElement)) { f.elements.repo.value = Sync.cfg?.repo || ''; f.elements.path.value = Sync.cfg?.path || ''; f.elements.token.value = Sync.cfg?.token ? '••••••••' : ''; f.elements.pass.value = Sync.cfg?.pass ? '••••••••' : ''; }
    if (!Sync.on()) { el.textContent = 'Off. Data is on this device only.'; el.className = ''; return; }
    if (busy) { el.textContent = busy; el.className = ''; return; }
    if (Sync.err) { el.textContent = 'Not synced. ' + Sync.err; el.className = 'neg'; return; }
    el.textContent = `Synced ${ago(ST.meta().synced)}, encrypted`; el.className = 'pos';
  }
  function wireMore() {
    $('#cfgForm').onsubmit = e => {
      e.preventDefault(); const f = e.target.elements, old = S.cfg.base, nb = f.base.value;
      let r = { ...(S.cfg.rates || {}) };
      for (const el of f) if (el.name && el.name.startsWith('fx_')) { const x = num(el.value); if (x > 0) r[el.name.slice(3)] = x; }
      if (nb !== old) {
        const rb = C.rebaseRates(r, old, nb);
        if (!rb && Object.values(S.holdings).some(h => (h.cur || old) !== nb)) { if (!live().fx) return toast(`Set the ${nb} rate in ${old} first, or turn on live exchange rates`); r = {}; }
        else r = rb || {};
        // Holdings without their own currency were in the old main currency; keep them there.
        Object.entries(S.holdings).forEach(([id, h]) => { if (!h.cur) put('holdings', id, { ...h, cur: old }, true); });
      }
      const ty = typeDraft.map(t => ({ ...t, name: String(t.name).trim(), group: C.GROUPS.includes(t.group) ? t.group : 'Other' })).filter(t => t.name);
      document.activeElement?.blur();
      put('cfg', 'main', { ...S.cfg, base: nb, income: num(f.income.value), essentials: num(f.essentials.value), inflation: num(f.inflation.value), coverTarget: num(f.coverTarget.value) || 6, rates: r, types: ty.length ? ty : C.TYPES0 });
      toast('Saved'); if (nb !== old && live().fx) refreshPrices({ quiet: true, force: true });
    };
    $('#typeList').addEventListener('input', e => { const t = e.target; if (t.dataset.tn != null) typeDraft[+t.dataset.tn].name = t.value; });
    $('#typeList').addEventListener('change', e => { const t = e.target; if (t.dataset.tg != null) typeDraft[+t.dataset.tg].group = t.value; });
    $('#typeList').addEventListener('click', e => { const t = e.target.closest('[data-tr]'); if (t) { typeDraft.splice(+t.dataset.tr, 1); renderTypes(); } });
    $('#addType').onclick = () => { typeDraft.push({ name: 'New type', group: 'Other', tag: '' }); renderTypes(); $('#typeList').lastElementChild.querySelector('input').select(); };
    $('#liveForm').onsubmit = e => {
      e.preventDefault(); const f = e.target.elements, lv = {};
      Object.keys(P.SOURCES).forEach(k => { lv[k] = f['live_' + k].checked; });
      const k = f.avKey.value.trim(); if (k && !/^•+$/.test(k)) ST.setKeys({ av: k }); if (!k) ST.setKeys({ av: '' });
      document.activeElement?.blur();
      put('cfg', 'main', { ...S.cfg, live: lv, liveAsked: true, goldPremium: num(f.goldPremium.value) });
      toast('Saved'); if (Object.values(lv).some(Boolean)) refreshPrices({ force: true });
    };
    $('#syncForm').onsubmit = e => {
      e.preventDefault(); const f = e.target.elements;
      const repo = f.repo.value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/+$/, '');
      const path = f.path.value.trim().replace(/^\/+/, '') || 'wealth-data.json';
      const tok = f.token.value.trim(), token = tok && !/^•+$/.test(tok) ? tok : Sync.cfg?.token;
      const pp = f.pass.value, pass = /^•+$/.test(pp) ? Sync.cfg?.pass || '' : pp;
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) { f.repo.focus(); return toast('Enter the repository as owner/name'); }
      if (!token) { f.token.focus(); return toast('Paste your GitHub token'); }
      if (pass.length < 10) { f.pass.focus(); return toast('Set an encryption passphrase of at least 10 characters'); }
      const own = /\.github\.io$/i.test(location.hostname) && (location.hostname.split('.')[0] + '/' + location.pathname.split('/')[1]).toLowerCase();
      if (own && repo.toLowerCase() === own) { f.repo.focus(); return toast('That is this app\'s own public repo. Use a separate private one.'); }
      Sync.saveCfg({ repo, path, token, pass }); document.activeElement?.blur(); Sync.err = ''; Sync.run();
    };
    $('#fileB').onchange = async e => { const file = e.target.files[0]; if (!file) return; $('#impT').value = await file.text(); e.target.value = ''; restoreBackup(); };
    $('#casFile').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) importCAS(f); };
    $('#holdFile').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (f) importHoldingsCSV(await f.text()); };
    $('#bankFile').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (f) importBank(await f.text()); };
    $('#themeSeg').addEventListener('change', e => { UI.theme = e.target.value; saveUI(); applyTheme(); render(); });
    $('#histBox').addEventListener('click', e => { const b = e.target.closest('[data-delsnap]'); if (!b) return; const k = b.dataset.delsnap, old = S.snaps[k]; del('snaps', k); toast(`Removed ${keyLabel(k)}`, () => put('snaps', k, old)); });
    addEventListener('beforeinstallprompt', () => { }, { once: true });
    if (installEvt) showInstall();
  }
  function showInstall() {
    const box = $('#installBox'); if (!box || !installEvt) return;
    box.innerHTML = '<button class="btn yel" data-act="install">Install the app</button>';
  }
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; showInstall(); });

  /* ---------- backup, restore, CSV ---------- */
  function download(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); }
  const csv = rows => '\ufeff' + rows.map(r => r.map(c => { if (typeof c === 'number') return String(Math.round(c * 100) / 100); let v = String(c ?? ''); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(',')).join('\r\n');
  const dstamp = () => new Date().toISOString().slice(0, 10);
  let impArm = false;
  async function restoreBackup() {
    const txt = $('#impT').value.trim(); if (!txt) return toast('Paste a backup or choose a file first');
    let d; try { d = await ST.readBackup(txt, $('#bPass').value); } catch (e) { $('#impN').textContent = e.message; return; }
    const cnt = Object.keys(d.holdings).length, gc = Object.keys(d.goals).length;
    if (!impArm) { impArm = true; $('#impN').textContent = `This adds or replaces ${cnt} holdings and ${gc} goals. Tap Restore again to confirm.`; setTimeout(() => { impArm = false; }, 10000); return; }
    impArm = false;
    if (d.cfg) { const { _t, ...c } = d.cfg; put('cfg', 'main', { ...S.cfg, ...c }, true); }
    for (const col of C.COLS) for (const [id, v] of Object.entries(d[col] || {})) { const { _t, ...item } = v; put(col, id, item, true); }
    render(); $('#impN').textContent = `Restored ${cnt} holdings and ${gc} goals.`; $('#impT').value = ''; toast('Backup restored');
  }

  /* ---------- live prices ---------- */
  async function refreshPrices(o = {}) {
    if (priceBusy) return; if (!anyLive()) { if (!o.quiet) { toast('Turn on live prices first'); showTab('more', true); openSection('live'); } return; }
    priceBusy = true; $('#refreshBtn').classList.add('spin');
    try {
      const r = await P.refresh(S, { live: live(), avKey: ST.keys().av, force: o.force });
      if (ST.isLocked()) throw new Error('locked');
      // Apply only the new price, to the holding as it is now: a SIP paid meanwhile is kept.
      Object.entries(r.quotes).forEach(([id, q]) => { const h = S.holdings[id]; if (h && h.link && num(h.units) > 0) put('holdings', id, P.priced(h, q, S.cfg), true); });
      if (r.rates) put('cfg', 'main', { ...S.cfg, rates: r.rates, ratesAt: r.ratesAt }, true);
      ST.setMeta({ prices: Date.now() });
      render();
      if (r.errors.length) { banner('Some prices didn\'t update: ' + r.errors.slice(0, 3).join('; ') + (r.errors.length > 3 ? '…' : '')); setTimeout(() => banner(''), 15000); }
      if (!o.quiet || r.errors.length) toast(r.updated ? `${r.updated} price${r.updated > 1 ? 's' : ''} updated` : r.errors.length ? 'Prices not updated' : 'Prices are up to date');
    } catch (e) { if (!ST.isLocked()) toast('Prices not updated: ' + e.message); }
    priceBusy = false; $('#refreshBtn').classList.remove('spin');
  }
  function openSection(id) { const d = $('#m-' + id); if (d) { d.open = true; setTimeout(() => d.scrollIntoView({ block: 'start', behavior: 'smooth' }), 50); } }

  /* ---------- imports ---------- */
  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    return new Promise((res, rej) => {
      const s = document.createElement('script'); s.src = 'vendor/pdfjs/pdf.min.js';
      s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdfjs/pdf.worker.min.js'; res(window.pdfjsLib); };
      s.onerror = () => rej(new Error('Couldn\'t load the PDF reader. Open the app online once so it can be saved for offline use.'));
      document.head.appendChild(s);
    });
  }
  async function casLines(file, password) {
    const lib = await loadPdfJs(), data = new Uint8Array(await file.arrayBuffer());
    // isEvalSupported:false closes the font code path behind CVE-2024-4367 in this pdf.js version.
    const doc = await lib.getDocument({ data, password, isEvalSupported: false, disableFontFace: true, useSystemFonts: false }).promise;
    let lines = [];
    for (let p = 1; p <= doc.numPages; p++) { const tc = await (await doc.getPage(p)).getTextContent(); lines = lines.concat(I.linesFromItems(tc.items)); }
    doc.destroy(); return lines;
  }
  function importCAS(file) {
    const ask = msg => openSheet('Open your CAS', `<p class="small">${esc(msg || 'Usually your PAN in capitals.')}</p><label>PDF password<input name="pw" type="password" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>`,
      `<button class="btn pri" value="ok">Open</button><button class="btn" type="button" data-close>Cancel</button>`, async () => {
        const pw = sf.elements.pw.value; sf.querySelector('.sb').insertAdjacentHTML('beforeend', '<p class="small" id="casWait">Reading the statement…</p>');
        let lines;
        try { lines = await casLines(file, pw); }
        catch (e) { if (e && e.name === 'PasswordException') return ask('That password didn\'t open it. Try again; it is case-sensitive.'); $('#casWait') && ($('#casWait').textContent = 'Couldn\'t read this PDF: ' + (e.message || e)); return; }
        const r = I.casText(lines);
        if (!r.schemes.length) { $('#casWait').textContent = r.warnings[0]; return; }
        reviewCAS(r);
      }, f => f.elements.pw.focus());
    ask();
  }
  const fundKind = n => /liquid|overnight|money market|gilt|debt|bond|corporate|banking (and|&) psu|short (term|duration)|credit risk|ultra short|low duration|floater|medium duration|dynamic bond/i.test(n) ? 'Debt fund / bonds' : /index|nifty|sensex|etf/i.test(n) ? 'Index fund' : 'Equity mutual fund';
  function findExisting(x) {
    return Object.entries(S.holdings).find(([, h]) => (x.isin && h.isin === x.isin && (!x.folio || !h.folio || h.folio === x.folio)) || (x.sym && h.link && h.link.src === 'stock' && h.link.sym.replace(/\.(BSE|NS|BO)$/, '') === x.sym))?.[0] || null;
  }
  function reviewCAS(r) {
    const rows = r.schemes.filter(s => s.units > 0 || s.value > 0);
    openSheet('Review your CAS', `<p class="small">${rows.length} fund${rows.length === 1 ? '' : 's'} with units${r.period ? `, statement from ${esc(r.period.from)} to ${esc(r.period.to)}` : ''}. Untick any you don't want.${r.schemes.length > rows.length ? ` ${r.schemes.length - rows.length} fully redeemed fund${r.schemes.length - rows.length > 1 ? 's are' : ' is'} skipped.` : ''}</p>
      <table class="imp">${rows.map((s, i) => { const ex = findExisting(s); return `<tr><td><label class="cb" style="align-items:flex-start;min-height:0"><input type="checkbox" name="s_${i}" checked><span>${esc(s.name)}<span class="small" style="display:block">${esc(s.amc)} · Folio ${esc(s.folio)} · ${ex ? 'updates existing' : 'new'}${s.unitsCheck != null ? ' · units don\'t add up, check it' : ''}</span></span></label></td><td class="n">${esc(money(num(s.value)))}<br><span class="small">${esc(+num(s.units).toFixed(3))} units</span></td></tr>`; }).join('')}</table>
      ${live().mf ? cb('Link each fund to its daily NAV (looks up fund codes on MFapi.in by name)', 'link', true) : ''}
      <p class="small" id="casMsg"></p>`,
      `<button class="btn pri" value="ok">Import</button><button class="btn" type="button" data-close>Cancel</button>`, async () => {
        const f = sf.elements, pick = rows.filter((s, i) => f['s_' + i].checked), doLink = f.link && f.link.checked, msg = $('#casMsg');
        let linked = 0, n = 0;
        for (const s of pick) {
          let code = null;
          if (doLink) { msg.textContent = `Finding ${s.name}…`; try { const q = s.name.replace(/\s*-\s*(direct|regular).*$/i, '').slice(0, 60); const best = P.bestScheme(s.name, await P.mfSearch(q)); if (best) { code = best.code; linked++; } } catch (e) { } }
          const id = findExisting(s), old = id ? S.holdings[id] : {};
          const navT = s.navDate ? Date.parse(s.navDate) : Date.now();
          const d = { mine: true, fromPay: true, region: 'India', rate: '', monthly: '', ...old, name: old.name || s.name.replace(/\s*-\s*Growth( Option)?$/i, ''), kind: old.kind || fundKind(s.name), cur: 'INR', platform: old.platform || s.amc.replace(/ Mutual Fund$/, '') + ' MF',
            units: num(s.units), price: num(s.nav) || undefined, priceAt: navT, value: num(s.value), invested: s.cost > 0 ? s.cost : old.invested ?? '', isin: s.isin, folio: s.folio, updated: navT };
          if (s.fullHistory && s.txns.length) d.txns = I.casFlows(s); else delete d.txns;
          if (code) d.link = { src: 'mf', code }; else if (!old.link) d.units = num(s.units);
          put('holdings', id || uid('h'), d, true); n++;
        }
        closeSheet(); put('cfg', 'main', { ...S.cfg, liveAsked: S.cfg.liveAsked || false }, false);
        toast(`Imported ${n} fund${n === 1 ? '' : 's'}${doLink ? `, ${linked} linked to daily NAVs` : ''}`);
        if (linked) refreshPrices({ quiet: true });
        showTab('holdings', true);
      });
  }
  function importHoldingsCSV(text) {
    let rows; try { rows = I.holdingsCSV(text); } catch (e) { return toast(e.message); }
    openSheet('Review holdings', `<p class="small">${rows.length} holding${rows.length === 1 ? '' : 's'} found. Untick any to skip.</p>
      <table class="imp">${rows.map((x, i) => `<tr><td><label class="cb" style="align-items:flex-start;min-height:0"><input type="checkbox" name="r_${i}" checked><span>${esc(x.name)}<span class="small" style="display:block">${esc(+x.qty.toFixed(4))} × ${x.price != null ? esc(money(x.price)) : '?'} · ${findExisting(x) ? 'updates existing' : 'new'}</span></span></label></td><td class="n">${x.value != null ? esc(money(x.value)) : '—'}</td></tr>`).join('')}</table>
      ${field('Platform', 'plat', '', 'text', 'placeholder="e.g. Zerodha"')}`,
      `<button class="btn pri" value="ok">Import</button><button class="btn" type="button" data-close>Cancel</button>`, () => {
        const f = sf.elements; let n = 0;
        rows.forEach((x, i) => {
          if (!f['r_' + i].checked) return; const id = findExisting(x), old = id ? S.holdings[id] : {};
          const d = { mine: true, fromPay: true, region: 'India', rate: '', monthly: '', ...old, name: old.name || x.name, cur: old.cur || 'INR', platform: f.plat.value.trim() || old.platform || '',
            units: x.qty, value: x.value != null ? C.round2(x.value) : old.value ?? 0, invested: x.invested ?? old.invested ?? '', updated: Date.now(), isin: x.isin || old.isin };
          if (x.kind === 'mf') { d.kind = old.kind || fundKind(x.name); }
          else { d.kind = old.kind || (/bees|etf/i.test(x.sym + x.name) ? 'ETF' : 'Stocks'); d.link = old.link || { src: 'stock', sym: (x.sym || x.name).toUpperCase().replace(/\s+/g, '') + '.BSE' }; }
          if (x.price) { d.price = x.price; d.priceAt = Date.now(); }
          put('holdings', id || uid('h'), d, true); n++;
        });
        closeSheet(); render(); toast(`Imported ${n} holding${n === 1 ? '' : 's'}`); showTab('holdings', true);
      });
  }
  function importBank(text) {
    let b; try { b = I.bankStatement(text); } catch (e) { return toast(e.message); }
    const cash = hs().filter(h => h.grp === 'Cash' && !h.link);
    openSheet('Bank statement', `<p class="small">${b.tx.length} transactions from ${esc(b.from)} to ${esc(b.to)}${b.monthsUsed ? `; averages use ${b.monthsUsed} full month${b.monthsUsed > 1 ? 's' : ''}` : ''}.</p>
      <div class="facts"><span>${b.incomeIsSalary ? 'Salary per month' : 'Money in per month'}</span><b>${esc(money(b.income))}</b><span>Money out per month</span><b>${esc(money(b.spend))}</b>${b.balance != null ? `<span>Balance on ${esc(b.to)}</span><b>${esc(money(b.balance))}</b>` : ''}</div>
      ${b.income ? cb(`Set take-home pay to ${money(b.income)}`, 'setInc', b.incomeIsSalary) : ''}
      ${b.spend ? cb(`Set monthly essentials to ${money(b.spend)}`, 'setEss', false) : ''}
      <p class="small">Money out includes SIPs and transfers, so essentials are usually lower.</p>
      ${b.balance != null ? `${sel('Update this account\'s balance', 'acct', [['', 'Don\'t update a balance'], ['new', 'Add as a new account'], ...cash.map(h => [h.id, h.name])], cash[0] ? cash[0].id : 'new')}` : ''}`,
      `<button class="btn pri" value="ok">Apply</button><button class="btn" type="button" data-close>Cancel</button>`, () => {
        const f = sf.elements, c = { ...S.cfg }; let ch = false;
        if (f.setInc && f.setInc.checked) { c.income = Math.round(b.income); ch = true; }
        if (f.setEss && f.setEss.checked) { c.essentials = Math.round(b.spend); ch = true; }
        if (ch) put('cfg', 'main', c, true);
        if (f.acct && f.acct.value) {
          if (f.acct.value === 'new') put('holdings', uid('h'), { name: 'Bank account', kind: 'Cash / savings', region: 'India', cur: base(), value: b.balance, invested: '', rate: 3, mine: true, fromPay: true, ef: false, updated: Date.parse(b.to) }, true);
          else { const h = S.holdings[f.acct.value]; if (h) put('holdings', f.acct.value, { ...h, value: b.balance, updated: Date.parse(b.to) }, true); }
        }
        closeSheet(); render(); toast('Bank statement applied');
      });
  }

  /* ---------- actions ---------- */
  document.addEventListener('click', e => {
    const t = e.target.closest('[data-act],[data-go],[data-hold],[data-goal],[data-alloc]'); if (!t) return;
    if (t.dataset.hold) return holdingDetail(t.dataset.hold);
    if (t.dataset.goal) return editGoal(t.dataset.goal);
    if (t.dataset.alloc) { UI.allocBy = t.dataset.alloc; saveUI(); return renderHome(); }
    if (t.dataset.go) { const [tab, secId] = t.dataset.go.split(':'); closeSheet(); showTab(tab, true); if (secId) openSection(secId); return; }
    const a = t.dataset.act;
    if (a === 'addHolding') editHolding(null);
    else if (a === 'addGoal') editGoal(null);
    else if (a === 'update') updateValues();
    else if (a === 'refresh') refreshPrices({ force: true });
    else if (a === 'refreshForce') refreshPrices({ force: true });
    else if (a === 'allChecks') { UI.allChecks = !UI.allChecks; saveUI(); renderHome(); }
    else if (a === 'noLive') put('cfg', 'main', { ...S.cfg, liveAsked: true });
    else if (a === 'lockNow') lockNow();
    else if (a === 'setPin') showSetup(true);
    else if (a === 'usePass') { t.hidden = true; $('#lockOnForm').hidden = false; $('#lockOnForm [name=p1]').focus(); }
    else if (a === 'bioOn') ST.addBio().then(() => { renderLockBox(); toast('Fingerprint or face unlock is on'); }, err => toast(err.name === 'NotAllowedError' ? 'Cancelled' : err.message));
    else if (a === 'bioOff') { ST.removeBio(); renderLockBox(); toast('Fingerprint unlock is off'); }
    else if (a === 'syncNow') { if (!Sync.on()) return toast('Set up sync first'); Sync.run(); }
    else if (a === 'syncOff') { if (!Sync.on()) return; Sync.saveCfg(null); Sync.err = ''; renderSyncState(); toast('Sync is off on this device. Your data is still here.'); }
    else if (a === 'dlBackup') { ST.backupText(S, $('#bPass').value).then(t => { download(`wealth-backup-${dstamp()}.json`, t, 'application/json'); ST.setMeta({ backup: Date.now() }); render(); toast('Backup downloaded'); }); }
    else if (a === 'copyBackup') { ST.backupText(S, $('#bPass').value).then(async t => { try { await navigator.clipboard.writeText(t); ST.setMeta({ backup: Date.now() }); toast('Backup copied'); } catch (err) { $('#impT').value = t; $('#impT').select(); toast('Copy blocked. The backup is in the box below.'); } }); }
    else if (a === 'restore') restoreBackup();
    else if (a === 'install' && installEvt) { installEvt.prompt(); installEvt.userChoice.finally(() => { installEvt = null; }); }
    else if (a === 'csvH') { const rows = [['Name', 'Type', 'Class', 'Region', 'Currency', 'Platform', 'Units', 'Price', 'Invested', 'Value now', `Value in ${base()}`, 'Monthly', 'Return or interest % a year', 'Emergency fund', 'Counts in net worth', 'Last updated', 'Notes']]; hs().forEach(h => rows.push([h.name, h.kind, h.grp, h.region, h.cur, h.platform || '', num(h.units) || '', num(h.price) || '', h.invested === '' ? '' : num(h.invested), num(h.value), h.debt ? -h.bv : h.bv, num(h.monthly), num(h.rate), h.ef ? 'Yes' : 'No', h.mine ? 'Yes' : 'No', h.updated ? new Date(h.updated).toISOString().slice(0, 10) : '', h.notes || ''])); download(`holdings-${dstamp()}.csv`, csv(rows), 'text/csv'); }
    else if (a === 'csvS') { const rows = [['Month', 'Net worth', 'Assets', 'Owed', 'Invested', 'Currency']]; Object.entries(S.snaps).sort((x, y) => x[0] < y[0] ? -1 : 1).forEach(([k, v]) => rows.push([k, num(v.nw), num(v.A), num(v.D), num(v.inv), v.cur || base()])); if (rows.length < 2) return toast('Nothing recorded yet'); download(`history-${dstamp()}.csv`, csv(rows), 'text/csv'); }
  });
  document.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.pay) { t.blur(); togglePay(t.dataset.pay, t.checked); }
    if (t.dataset.lump) { const id = t.dataset.lump; put('goals', id, { ...S.goals[id], lumpOn: t.checked }); }
  });
  $('#refreshBtn').onclick = () => { if (Sync.on()) Sync.run(); if (anyLive()) refreshPrices({ force: true }); else if (!Sync.on()) toast('Nothing to refresh. Turn on live prices or sync under More.'); };
  function applyTheme() {
    const r = document.documentElement; if (UI.theme) r.dataset.theme = UI.theme; else delete r.dataset.theme;
    r.classList.toggle('priv', !!UI.priv); $('#privBtn').setAttribute('aria-pressed', String(!!UI.priv)); $('#privBtn').setAttribute('aria-label', UI.priv ? 'Show amounts' : 'Hide amounts');
  }
  $('#privBtn').onclick = () => { UI.priv = !UI.priv; saveUI(); applyTheme(); };

  /* ---------- render ---------- */
  let lastMonth = cur();
  function render() {
    if (ST.isLocked()) return;
    lastMonth = cur();
    const t = UI.tab || 'home';
    if (t === 'home') renderHome(); else if (t === 'holdings') renderHoldings(); else if (t === 'goals') renderGoals(); else if (t === 'plan') renderPlan(); else renderMore();
  }
  let rT = null; const ro = new ResizeObserver(() => { clearTimeout(rT); rT = setTimeout(() => { if (UI.tab === 'home' || UI.tab === 'plan') render(); }, 120); }); ro.observe($('#main'));

  /* ---------- app lock ---------- */
  const AFTER = [[0, 'Straight away'], [1, 'After 1 minute'], [5, 'After 5 minutes'], [15, 'After 15 minutes'], [30, 'After 30 minutes']];
  const lockAfter = () => UI.lockAfter == null ? 5 : num(UI.lockAfter);
  ST.LK.onError = () => toast('This browser refused to save. Download a backup now.');
  function renderLockBox() {
    const box = $('#lockBox'); if (!box || box.contains(document.activeElement)) return;
    const info = ST.lockInfo();
    if (!info) {
      box.innerHTML = `<p class="small">Off. Anyone with your phone can open the app.</p>
        <div class="row"><button class="btn pri" data-act="setPin">Set a PIN</button><button class="btn" data-act="usePass">Use a passphrase</button></div>
        <form id="lockOnForm" class="pane" style="padding:0" autocomplete="off" hidden>
        <div class="g2"><label>New passphrase<input name="p1" type="password" autocomplete="new-password" spellcheck="false" autocapitalize="off"></label><label>Type it again<input name="p2" type="password" autocomplete="new-password" spellcheck="false" autocapitalize="off"></label></div>
        <p class="small">At least 12 characters. Can't be recovered if forgotten.</p>
        <div><button class="btn pri">Turn on</button></div></form>`;
      const f = $('#lockOnForm');
      f.onsubmit = async e => {
        e.preventDefault(); const a = f.p1.value;
        if (a.trim().length < 12) return toast('Use at least 12 characters');
        if (a !== f.p2.value) return toast('The two entries don\'t match');
        f.querySelector('button').disabled = true;
        try { await ST.setupLock(a, 'pass'); localStorage.setItem('wt-lock-asked', '1'); renderLockBox(); toast('App lock is on'); }
        catch (err) { toast(err.message); f.querySelector('button').disabled = false; }
      };
      return;
    }
    box.innerHTML = `<p class="small"><b style="color:var(--ink)">On.</b> Opens with your ${info.kind === 'pin' ? 'PIN' : 'passphrase'}${info.bio ? ' or fingerprint' : ''}.</p>
      <label>Lock when I leave or reload the app<select id="lockAfterSel">${AFTER.map(([v, t]) => `<option value="${v}" ${v === lockAfter() ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <div class="row"><button class="btn" data-act="lockNow">Lock now</button>${info.bio ? '<button class="btn" data-act="bioOff">Stop using fingerprint</button>' : '<button class="btn" data-act="bioOn" id="bioOnBtn" hidden>Use fingerprint or face too</button>'}</div>
      <details><summary style="min-height:44px">Change or turn off</summary><form id="lockChg" class="pane" style="padding:0" autocomplete="off">
        <label>Current ${info.kind === 'pin' ? 'PIN' : 'passphrase'}<input name="old" type="password" ${info.kind === 'pin' ? 'inputmode="numeric"' : ''} autocomplete="current-password" spellcheck="false" autocapitalize="off"></label>
        <div class="seg"><label><input type="radio" name="kind" value="pin" ${info.kind === 'pin' ? 'checked' : ''}>PIN</label><label><input type="radio" name="kind" value="pass" ${info.kind === 'pass' ? 'checked' : ''}>Passphrase</label></div>
        <div class="g2"><label>New one<input name="p1" type="password" autocomplete="new-password" spellcheck="false" autocapitalize="off"></label><label>Type it again<input name="p2" type="password" autocomplete="new-password" spellcheck="false" autocapitalize="off"></label></div>
        <div class="row"><button class="btn pri" value="change">Change it</button><button class="btn danger" value="off">Turn the lock off</button></div></form></details>`;
    $('#lockAfterSel').onchange = e => { UI.lockAfter = +e.target.value; saveUI(); };
    if (!info.bio) ST.bioAvailable().then(ok => { const b = $('#bioOnBtn'); if (b) b.hidden = !ok; });
    const f = $('#lockChg');
    f.onsubmit = async e => {
      e.preventDefault(); const v = e.submitter && e.submitter.value, pin = f.kind.value === 'pin', a = f.p1.value;
      try {
        if (v === 'off') { await ST.removeLock(f.old.value); document.documentElement.classList.remove('locked'); toast('App lock is off'); }
        else {
          if (pin && !/^\d{6,12}$/.test(a)) return toast('Use 6 to 12 digits');
          if (pin && weakPin(a)) return toast('Too easy to guess');
          if (!pin && a.trim().length < 12) return toast('Use at least 12 characters');
          if (a !== f.p2.value) return toast('The two entries don\'t match');
          await ST.changePass(f.old.value, a, pin ? 'pin' : 'pass'); toast('Changed');
        }
        document.activeElement?.blur(); renderLockBox();
      } catch (err) { toast(err.message); }
    };
  }
  let lockShownAt = 0;
  function showLock(msg) {
    const info = ST.lockInfo(); if (!info) return;
    document.documentElement.classList.add('locked'); $('#lock').hidden = false; lockShownAt = Date.now();
    const pin = info.kind === 'pin', inp = $('#lockIn'); inp.value = ''; inp.inputMode = 'text'; inp.classList.add('pass');
    $('#lockForm').classList.toggle('pin', pin); lockDots();
    $('#lockHint').textContent = info.kind === 'pin' ? 'Enter your PIN' : 'Enter your passphrase';
    $('#lockMsg').textContent = msg || '';
    $('#lockBio').hidden = !info.bio;
    if (!pin) setTimeout(() => inp.focus(), 50);
    waitTick();
  }
  function waitTick() {
    const w = ST.waitLeft(), go = $('#lockGo');
    go.disabled = w > 0; document.querySelectorAll('#lockPad button').forEach(b => { b.disabled = w > 0; });
    if (w > 0) { $('#lockMsg').textContent = `Too many wrong tries. Try again in ${Math.ceil(w / 1000)} seconds.`; setTimeout(waitTick, 1000); }
    else if (/Too many/.test($('#lockMsg').textContent)) $('#lockMsg').textContent = '';
  }
  async function tryUnlock(fn) {
    const msg = $('#lockMsg');
    try { $('#lockGo').disabled = true; msg.textContent = 'Unlocking…'; await fn(); }
    catch (e) {
      $('#lockIn').value = ''; lockDots(); $('#lockForm').classList.remove('shake'); void $('#lockForm').offsetWidth; $('#lockForm').classList.add('shake');
      msg.textContent = e.message === 'wrong' ? `That isn't right.` : e.message === 'wait' ? '' : e.name === 'NotAllowedError' ? 'Cancelled' : e.message;
      $('#lockGo').disabled = false; waitTick(); if (!$('#lockForm').classList.contains('pin')) $('#lockIn').focus(); return;
    }
    msg.textContent = ''; $('#lock').hidden = true; document.documentElement.classList.remove('locked');
    if (!began) begin(); else resume();
  }
  $('#lockForm').onsubmit = e => { e.preventDefault(); const v = $('#lockIn').value; if (v) tryUnlock(() => ST.unlock(v)); };
  $('#lockIn').addEventListener('input', e => { const info = ST.lockInfo(); if (info && info.kind === 'pin' && info.len && e.target.value.length === info.len && !ST.waitLeft()) $('#lockForm').requestSubmit(); });
  $('#lockBio').onclick = () => tryUnlock(() => ST.unlockBio());
  function lockDots() { const info = ST.lockInfo(), n = (info && info.len) || 6, v = $('#lockIn').value.length; $('#lockDots').innerHTML = Array.from({ length: n }, (_, i) => `<i class="${i < v ? 'on' : ''}"></i>`).join(''); }
  function keypad(el, onKey) {
    el.innerHTML = '123456789'.split('').map(d => `<button type="button" data-k="${d}">${d}</button>`).join('') + '<button type="button" class="k0" data-k="0">0</button><button type="button" class="del" data-k="del" aria-label="Delete">⌫</button>';
    el.addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (b && !b.disabled) onKey(b.dataset.k); });
  }
  keypad($('#lockPad'), k => {
    if (ST.waitLeft() || $('#lockMsg').textContent === 'Unlocking…') return;
    const inp = $('#lockIn'), info = ST.lockInfo(); if (!info) return;
    if (k === 'del') inp.value = inp.value.slice(0, -1); else if (inp.value.length < (info.len || 12)) inp.value += k;
    if ($('#lockMsg').textContent && k !== 'del') $('#lockMsg').textContent = '';
    lockDots(); inp.dispatchEvent(new Event('input'));
  });
  document.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = /^\d$/.test(e.key) ? e.key : e.key === 'Backspace' ? 'del' : null; if (!k) return;
    if (!$('#lock').hidden && $('#lockForm').classList.contains('pin')) { e.preventDefault(); $(`#lockPad [data-k="${k}"]`).click(); }
    else if (!$('#setup').hidden && !$('#suPad').hidden) { e.preventDefault(); $(`#suPad [data-k="${k}"]`).click(); }
  });
  const weakPin = p => /^(\d)\1+$/.test(p) || '01234567890'.includes(p) || '09876543210'.includes(p) || /^(\d\d)\1+$|^(\d\d\d)\1$/.test(p);

  /* First-run PIN setup, also opened from More, App lock */
  let SU = {};
  function suDraw() {
    const t = { pin: ['Create a 6-digit PIN', 'Keeps your data private on this phone'], confirm: ['Enter it again', 'To make sure it\'s right'], bio: ['Use fingerprint or face?', 'Unlock without typing your PIN'] }[SU.step];
    $('#suTitle').textContent = t[0]; $('#suSub').textContent = t[1];
    const bio = SU.step === 'bio';
    $('#suDots').hidden = $('#suPad').hidden = bio; $('#suBio').hidden = !bio;
    $('#suSkip').textContent = bio ? 'Not now' : SU.fromSettings ? 'Cancel' : 'Skip for now';
    $('#suDots').innerHTML = Array.from({ length: 6 }, (_, i) => `<i class="${i < SU.cur.length ? 'on' : ''}"></i>`).join('');
  }
  function showSetup(fromSettings) {
    SU = { step: 'pin', first: '', cur: '', fromSettings: !!fromSettings };
    $('#suMsg').textContent = ''; $('#setup').hidden = false; document.documentElement.classList.add('setup'); suDraw();
  }
  function suClose(msg) {
    $('#setup').hidden = true; document.documentElement.classList.remove('setup');
    localStorage.setItem('wt-lock-asked', '1'); renderLockBox(); if (msg) toast(msg);
  }
  function suShake(msg) { $('#suMsg').textContent = msg; const b = $('#suBox'); b.classList.remove('shake'); void b.offsetWidth; b.classList.add('shake'); }
  keypad($('#suPad'), async k => {
    if (SU.busy || SU.step === 'bio') return;
    if (k === 'del') SU.cur = SU.cur.slice(0, -1); else if (SU.cur.length < 6) SU.cur += k;
    if (k !== 'del') $('#suMsg').textContent = '';
    suDraw(); if (SU.cur.length < 6) return;
    SU.busy = true; await new Promise(r => setTimeout(r, 150)); SU.busy = false;
    if (SU.step === 'pin') {
      if (weakPin(SU.cur)) { SU.cur = ''; suDraw(); return suShake('Too easy to guess. Try another.'); }
      SU.first = SU.cur; SU.cur = ''; SU.step = 'confirm'; return suDraw();
    }
    if (SU.cur !== SU.first) { SU = { ...SU, step: 'pin', first: '', cur: '' }; suDraw(); return suShake('Didn\'t match. Try again.'); }
    SU.busy = true; $('#suMsg').textContent = 'Setting up…';
    try { await ST.setupLock(SU.first, 'pin'); } catch (err) { SU = { ...SU, busy: false, step: 'pin', first: '', cur: '' }; suDraw(); return suShake(err.message); }
    SU.busy = false; $('#suMsg').textContent = '';
    if (await ST.bioAvailable()) { SU.step = 'bio'; suDraw(); } else suClose('PIN set');
  });
  $('#suSkip').onclick = () => suClose(SU.step === 'bio' ? 'PIN set' : '');
  $('#suBioOn').onclick = () => ST.addBio().then(() => suClose('PIN and fingerprint set'), err => { $('#suMsg').textContent = err.name === 'NotAllowedError' ? 'Cancelled' : 'Not available on this phone'; });
  let wipeArm = false;
  $('#lockWipe').onclick = () => {
    if (!wipeArm) { wipeArm = true; $('#lockWipe').textContent = 'Tap again to erase everything on this phone'; setTimeout(() => { wipeArm = false; $('#lockWipe').textContent = 'Erase this app\'s data on this phone'; }, 8000); return; }
    ['wt1', 'wt-sync', 'wt-keys', 'wt-lock', 'wt-lock-tries', 'wt-meta', 'wt-lock-asked'].forEach(k => localStorage.removeItem(k)); location.reload();
  };
  async function lockNow() {
    if (!ST.lockOn() || ST.isLocked()) return;
    clearTimeout(snapT); if (dlg.open) { sheetBack = true; dlg.close(); }
    await ST.lock();
    S = ST.emptyState(); Sync.cfg = null; syncedOnce = false;
    TABS.forEach(t => { $('#tab-' + t).innerHTML = ''; });
    $('#toast').style.display = 'none'; banner('');
    showLock();
  }
  function todayISO() { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); }
  // Daily-interest balances (slice atom) grow by the interest of each day since they were last brought up to date.
  function accrueAll() {
    if (ST.isLocked()) return; const t = todayISO(); let n = 0;
    Object.entries(S.holdings).forEach(([id, h]) => { const a = C.accrue(h, t); if (a !== h) { put('holdings', id, a, true); n++; } });
    return n;
  }
  function resume() {
    S = ST.load(); Sync.load(); if (!Sync.on()) syncedOnce = true;
    accrueAll(); render(); scheduleSnap(); Sync.run();
    if (anyLive() && Date.now() - num(ST.meta().prices) > 36e5) refreshPrices({ quiet: true });
  }
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (!ST.lockOn() || ST.isLocked()) return;
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); if (lockAfter() === 0) lockNow(); else ST.holdFor(lockAfter() * 60000); }
    else if (hiddenAt && Date.now() - hiddenAt >= lockAfter() * 60000) lockNow();
  });
  addEventListener('pagehide', () => { if (!ST.lockOn() || ST.isLocked()) return; if (lockAfter() === 0) lockNow(); else ST.holdFor(lockAfter() * 60000); });

  /* ---------- start ---------- */
  let began = false;
  function begin() {
    began = true;
    S = ST.load();
    Sync.load();
    Sync.get = () => S;
    Sync.set = m => { if (ST.isLocked()) return; S = { ...m, cfg: m.cfg || S.cfg }; ST.save(S); render(); };
    Sync.onChange = msg => { if (ST.isLocked()) return; renderSyncState(msg); if (!msg) { if (!Sync.err) { syncedOnce = true; banner(''); scheduleSnap(); } else banner('Sync failed: ' + Sync.err + ' Your changes are still saved on this device.'); } };
    const t = location.hash.slice(1); history.replaceState({ tab: TABS.includes(t) ? t : (UI.tab || 'home') }, '', location.hash || '#' + (UI.tab || 'home'));
    accrueAll();
    showTab(TABS.includes(t) ? t : (UI.tab || 'home'), false);
    if (!Sync.on()) syncedOnce = true;
    scheduleSnap();
    Sync.run();
    if (anyLive() && Date.now() - num(ST.meta().prices) > 36e5) setTimeout(() => refreshPrices({ quiet: true }), 800);
    ST.persist();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || ST.isLocked()) return;
      Sync.run(); if (accrueAll() || cur() !== lastMonth) render();
      if (anyLive() && Date.now() - num(ST.meta().prices) > 36e5) refreshPrices({ quiet: true });
    });
    setInterval(() => { if (cur() !== lastMonth) render(); }, 60000);
    addEventListener('online', () => { if (!ST.isLocked()) Sync.run(); });
    addEventListener('storage', async e => {
      if (![ST.LS, 'wt-sync', 'wt-keys'].includes(e.key) || ST.isLocked()) return;
      await ST.reread(); if (ST.isLocked()) return; S = ST.load(); if (e.key === 'wt-sync') Sync.load(); render();
    });
  }
  function start() {
    applyTheme();
    if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => { });
    if (ST.lockOn()) ST.resumeHold().then(ok => { if (ok) { document.documentElement.classList.remove('locked'); begin(); } else showLock(); });
    else { document.documentElement.classList.remove('locked'); begin(); if (!localStorage.getItem('wt-lock-asked')) showSetup(false); }
  }
  start();
})();
