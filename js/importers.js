/* Wealth tracker: reading files you export from your bank, broker and the CAS.
   Pure parsing only. Nothing here touches the network; files never leave the device. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.WT = root.WT || {}; root.WT.imp = api; }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- CSV ---------- */
  function parseCSV(text) {
    text = String(text || '').replace(/^\ufeff/, '');
    const first = text.split(/\r?\n/).find(l => l.trim()) || '';
    const counts = [',', ';', '\t', '|'].map(d => [d, (first.match(new RegExp('\\' + d, 'g')) || []).length]).sort((a, b) => b[1] - a[1]);
    const d = counts[0][1] ? counts[0][0] : ',';
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
      if (ch === '"' && cell.trim() === '') { q = true; cell = ''; }
      else if (ch === d) { row.push(cell.trim()); cell = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell.trim()); rows.push(row); }
    return rows.filter(r => r.some(c => c !== ''));
  }

  /* "1,23,456.78", "(1,234.00)", "₹ 1,234 Dr", "-12.5", "1.2 Cr" -> numbers. Empty -> null. */
  function parseAmount(v) {
    if (v == null) return null;
    let s = String(v).trim(); if (!s || s === '-' || s === '--') return null;
    let neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    if (/\bdr\.?$/i.test(s)) { neg = true; s = s.replace(/\bdr\.?$/i, ''); } else s = s.replace(/\bcr\.?$/i, '');
    s = s.replace(/[₹$€£]|rs\.?|inr|usd/gi, '').replace(/[,\s]/g, '');
    if (s.startsWith('-')) { neg = !neg; s = s.slice(1); } else if (s.startsWith('+')) s = s.slice(1);
    if (!/^\d*\.?\d+$/.test(s)) return null;
    const n = parseFloat(s); return neg ? -n : n;
  }

  const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };
  /* Day-first dates, as Indian banks print them. Returns 'YYYY-MM-DD' or null. */
  function parseDate(v) {
    const s = String(v || '').trim(); let m, y, mo, d;
    if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) [y, mo, d] = [+m[1], +m[2] - 1, +m[3]];
    else if ((m = s.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2,4})\b/))) [d, mo, y] = [+m[1], +m[2] - 1, +m[3]];
    else if ((m = s.match(/^(\d{1,2})[-/. ]([A-Za-z]{3,4})[a-z]*[-/., ]+(\d{2,4})\b/))) { const k = m[2].toLowerCase(); if (!(k in MON) && !(k.slice(0, 3) in MON)) return null; [d, mo, y] = [+m[1], MON[k] ?? MON[k.slice(0, 3)], +m[3]]; }
    else if ((m = s.match(/^([A-Za-z]{3})[a-z]* (\d{1,2}),? (\d{4})/))) { const k = m[1].toLowerCase(); if (!(k in MON)) return null; [d, mo, y] = [+m[2], MON[k], +m[3]]; }
    else return null;
    if (y < 100) y += 2000;
    if (mo < 0 || mo > 11 || d < 1 || d > 31) return null;
    const dt = new Date(Date.UTC(y, mo, d)); if (dt.getUTCDate() !== d) return null;
    return dt.toISOString().slice(0, 10);
  }

  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim();
  // Index of the header row: the first row that matches at least `need` of the patterns.
  function findHeader(rows, pats, need) {
    for (let i = 0; i < Math.min(rows.length, 40); i++) {
      const cells = rows[i].map(norm); let hit = 0;
      for (const p of pats) if (cells.some(c => p.test(c))) hit++;
      if (hit >= need) return i;
    }
    return -1;
  }
  const col = (head, re, not) => head.findIndex(h => re.test(h) && !(not && not.test(h)));

  /* ---------- bank statement ---------- */
  function bankStatement(text) {
    const rows = parseCSV(text);
    const hi = findHeader(rows, [/\b(txn |transaction |value )?date\b/, /withdraw|debit|\bdr\b|paid out|amount/, /deposit|credit|\bcr\b|paid in|balance/], 2);
    if (hi < 0) throw new Error('Couldn\'t find the column headings (Date, Withdrawal/Debit, Deposit/Credit). Export the statement as CSV from your bank\'s website.');
    const head = rows[hi].map(norm);
    const iD = col(head, /date/, /value date/) >= 0 ? col(head, /date/, /value date/) : col(head, /date/);
    const iDesc = col(head, /narration|description|particulars|details|remarks|transaction/, /date|id|ref/);
    const iDr = col(head, /withdraw|debit|\bdr\b|paid out/, /\bcr\b|credit|type|deposit/);
    const iCr = col(head, /deposit|credit|\bcr\b|paid in/, /\bdr\b|debit|type|withdraw/);
    const iAmt = iDr < 0 && iCr < 0 ? col(head, /amount/) : -1;
    const iType = iAmt >= 0 ? col(head, /type|dr cr|cr dr|debit credit|credit debit/) : -1;
    const iBal = col(head, /balance/);
    if (iD < 0 || (iDr < 0 && iCr < 0 && iAmt < 0)) throw new Error('This file has no date or amount columns I recognise.');
    const out = [];
    for (const r of rows.slice(hi + 1)) {
      const d = parseDate(r[iD]); if (!d) continue;
      let dr = iDr >= 0 ? Math.abs(parseAmount(r[iDr]) || 0) : 0, cr = iCr >= 0 ? Math.abs(parseAmount(r[iCr]) || 0) : 0;
      if (iAmt >= 0) {
        const a = parseAmount(r[iAmt]) || 0, t = norm(r[iType]);
        if (/^(d|dr|debit)/.test(t)) dr = Math.abs(a); else if (/^(c|cr|credit)/.test(t)) cr = Math.abs(a); else if (a < 0) dr = -a; else cr = a;
      }
      if (!dr && !cr) continue;
      out.push({ d, desc: iDesc >= 0 ? r[iDesc] || '' : '', dr, cr, bal: iBal >= 0 ? parseAmount(r[iBal]) : null });
    }
    if (!out.length) throw new Error('No transactions found in this file.');
    return summarizeBank(out);
  }
  const median = a => { const s = a.slice().sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };
  function summarizeBank(tx) {
    const sorted = tx.map((t, i) => ({ ...t, i })).sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : a.i - b.i);
    const months = {};
    sorted.forEach(t => { const k = t.d.slice(0, 7), m = months[k] || (months[k] = { in: 0, out: 0, salary: 0 }); m.in += t.cr; m.out += t.dr; if (t.cr && /sal(ary)?\b|payroll|\bsal\//i.test(t.desc)) m.salary += t.cr; });
    const keys = Object.keys(months).sort();
    // A month only partly covered by the file would drag the averages down.
    const full = keys.length > 2 ? keys.slice(1, -1) : keys;
    const sal = full.map(k => months[k].salary).filter(x => x > 0);
    const withBal = sorted.filter(t => t.bal != null);
    return {
      tx: sorted, months, from: sorted[0].d, to: sorted[sorted.length - 1].d,
      balance: withBal.length ? withBal[withBal.length - 1].bal : null,
      income: sal.length ? median(sal) : median(full.map(k => months[k].in)), incomeIsSalary: sal.length > 0,
      spend: median(full.map(k => months[k].out)), monthsUsed: full.length
    };
  }

  /* ---------- broker or fund platform holdings ---------- */
  function holdingsCSV(text) {
    const rows = parseCSV(text);
    const hi = findHeader(rows, [/symbol|instrument|stock|scrip|scheme|fund|security|^name$|company/, /qty|quantity|units|shares/, /avg|average|ltp|price|nav|value|invested/], 3);
    if (hi < 0) throw new Error('Couldn\'t find columns like Symbol, Quantity and Average price. Export your holdings as CSV from your broker.');
    const head = rows[hi].map(norm);
    const c = {
      sym: col(head, /^(symbol|trading symbol|tradingsymbol|instrument|scrip( code| name)?|stock symbol|ticker)$/),
      name: col(head, /scheme|fund name|stock name|company|security name|^name$|instrument name/),
      isin: col(head, /\bisin\b/),
      qty: col(head, /^(qty|quantity|quantity available|net qty|shares|units|balance units|unit balance|total quantity|holding qty)/),
      avg: col(head, /(avg|average)\b.*(price|cost|nav)|^avg cost|average buy price|buy average|cost price/),
      ltp: col(head, /^(ltp|last price|last traded price|cmp|close|closing price|previous closing price|current price|market price|nav|current nav|latest nav)$/),
      inv: col(head, /invested|buy value|cost value|investment amount|amount invested|total cost/),
      val: col(head, /cur(rent)? ?val|market value|closing value|present value|current value|value at market/)
    };
    if (c.qty < 0 || (c.sym < 0 && c.name < 0)) throw new Error('This file needs a quantity column and a symbol or name column.');
    const isMF = /scheme|fund|nav|units/.test(head.join(' ')) && c.sym < 0;
    const out = [];
    for (const r of rows.slice(hi + 1)) {
      const qty = parseAmount(r[c.qty]); if (!qty || qty <= 0) continue;
      const sym = c.sym >= 0 ? String(r[c.sym] || '').trim().replace(/-(EQ|BE|BZ)$/i, '') : '';
      const name = c.name >= 0 ? String(r[c.name] || '').trim() : sym;
      if (!sym && !name) continue;
      if (/^total/i.test(sym || name)) continue;
      const avg = c.avg >= 0 ? parseAmount(r[c.avg]) : null, ltp = c.ltp >= 0 ? parseAmount(r[c.ltp]) : null;
      let inv = c.inv >= 0 ? parseAmount(r[c.inv]) : null, val = c.val >= 0 ? parseAmount(r[c.val]) : null;
      if (inv == null && avg != null) inv = avg * qty;
      if (val == null && ltp != null) val = ltp * qty;
      out.push({ kind: isMF ? 'mf' : 'stock', sym, name: name || sym, isin: c.isin >= 0 ? String(r[c.isin] || '').trim() : '', qty, avg, price: ltp ?? (val != null ? val / qty : null), invested: inv, value: val });
    }
    if (!out.length) throw new Error('No holdings with a quantity found in this file.');
    return out;
  }

  /* ---------- CAS (consolidated account statement) from CAMS / KFintech / MF Central ----------
     Works on the text of a "Detailed" statement, one line per printed row. */
  // Groups pdf.js text items into printed lines (top to bottom, left to right).
  function linesFromItems(items) {
    const rows = [];
    items.filter(it => it.str && it.str.trim()).forEach(it => {
      const x = it.transform[4], y = it.transform[5];
      let r = rows.find(r => Math.abs(r.y - y) < 2.5); if (!r) rows.push(r = { y, parts: [] });
      r.parts.push({ x, s: it.str, w: it.width || 0 });
    });
    rows.sort((a, b) => b.y - a.y);
    return rows.map(r => { r.parts.sort((a, b) => a.x - b.x); let line = '', end = -1e9; r.parts.forEach(p => { line += (line && p.x - end > 1 ? ' ' : '') + p.s; end = p.x + p.w; }); return line.replace(/\s+/g, ' ').trim(); });
  }
  const NUM = '\\(?-?[\\d,]+\\.\\d+\\)?';
  const TXN = new RegExp(`^(\\d{2}-[A-Za-z]{3}-\\d{4})\\s+(.*?)\\s+(${NUM})\\s+(${NUM})\\s+(${NUM})\\s+(${NUM})$`);
  const TAX = new RegExp(`^(\\d{2}-[A-Za-z]{3}-\\d{4})\\s+(.*?)\\s+(${NUM})$`);
  function casText(lines) {
    const res = { period: null, schemes: [], warnings: [] };
    let amc = '', folio = '', s = null, pending = '';
    const finish = () => { if (s) res.schemes.push(s); s = null; };
    for (let i = 0; i < lines.length; i++) {
      const L = String(lines[i] || '').trim(); if (!L) continue;
      let m;
      if (!res.period && (m = L.match(/(\d{2}-[A-Za-z]{3}-\d{4})\s+To\s+(\d{2}-[A-Za-z]{3}-\d{4})/i))) { res.period = { from: parseDate(m[1]), to: parseDate(m[2]) }; continue; }
      if (/^[A-Z][A-Za-z.&' ]+Mutual Fund$/.test(L)) { amc = L; continue; }
      if ((m = L.match(/Folio No\s*:\s*([\w/ -]+?)(?:\s{2,}|\s+(?:PAN|KYC|Nominee)|$)/i))) { folio = m[1].replace(/\s+/g, ' ').trim(); continue; }
      if (/ISIN\s*:/i.test(L) || (pending && /ISIN\s*:/i.test(pending + ' ' + L))) {
        const full = (pending ? pending + ' ' : '') + L; pending = '';
        m = full.match(/^(?:[A-Z0-9]+-)?\s*(.+?)\s*-?\s*ISIN\s*:\s*([A-Z0-9]{12})/i);
        if (!m) { pending = full; continue; }
        finish();
        s = { amc, folio, name: m[1].replace(/\s*-\s*$/, '').replace(/\s+/g, ' ').trim(), isin: m[2].toUpperCase(), registrar: (full.match(/Registrar\s*:\s*(\w+)/i) || [])[1] || '', txns: [], units: null, nav: null, navDate: null, cost: null, value: null };
        continue;
      }
      // A scheme name that wraps onto two lines: keep it until the ISIN line arrives.
      if (!s && /^[A-Z0-9]+-[A-Za-z]/.test(L) && !/ISIN/.test(L)) { pending = L; continue; }
      if (!s) continue;
      if ((m = L.match(/Opening Unit Balance\s*:\s*([\d,.]+)/i))) { s.opening = parseAmount(m[1]) || 0; continue; }
      if ((m = L.match(/Closing Unit Balance\s*:\s*([\d,.]+)/i))) {
        s.units = parseAmount(m[1]);
        const nv = L.match(/NAV on (\d{2}-[A-Za-z]{3}-\d{4})\s*:\s*(?:INR|Rs\.?)?\s*([\d,.]+)/i); if (nv) { s.navDate = parseDate(nv[1]); s.nav = parseAmount(nv[2]); }
        const cv = L.match(/(?:Total )?Cost Value\s*:\s*(?:INR|Rs\.?)?\s*([\d,.]+)/i); if (cv) s.cost = parseAmount(cv[1]);
        const mv = L.match(/Market Value on (\d{2}-[A-Za-z]{3}-\d{4})\s*:\s*(?:INR|Rs\.?)?\s*([\d,.]+)/i); if (mv) { s.value = parseAmount(mv[2]); s.navDate = s.navDate || parseDate(mv[1]); }
        // The cost and market value sometimes print on the next line.
        const nx = String(lines[i + 1] || '');
        if (s.cost == null && (m = nx.match(/Cost Value\s*:\s*(?:INR|Rs\.?)?\s*([\d,.]+)/i))) s.cost = parseAmount(m[1]);
        if (s.value == null && (m = nx.match(/Market Value on (\d{2}-[A-Za-z]{3}-\d{4})\s*:\s*(?:INR|Rs\.?)?\s*([\d,.]+)/i))) { s.value = parseAmount(m[2]); s.navDate = s.navDate || parseDate(m[1]); }
        continue;
      }
      if ((m = L.match(TXN))) {
        s.txns.push({ d: parseDate(m[1]), desc: m[2], amt: parseAmount(m[3]), units: parseAmount(m[4]), price: parseAmount(m[5]), bal: parseAmount(m[6]) });
        continue;
      }
      if ((m = L.match(TAX)) && /stamp|stt|tds|tax/i.test(m[2])) { s.txns.push({ d: parseDate(m[1]), desc: m[2].replace(/\*/g, '').trim(), amt: parseAmount(m[3]), units: 0, tax: true }); continue; }
    }
    finish();
    res.schemes.forEach(x => {
      if (x.value == null && x.units != null && x.nav != null) x.value = Math.round(x.units * x.nav * 100) / 100;
      if (x.units == null && x.txns.length) { const last = x.txns.filter(t => t.bal != null).pop(); if (last) x.units = last.bal; }
      const sumUnits = x.txns.reduce((a, t) => a + (t.units || 0), 0) + (x.opening || 0);
      if (x.units != null && x.txns.some(t => t.units) && Math.abs(sumUnits - x.units) > 0.01) x.unitsCheck = Math.round(sumUnits * 1000) / 1000;
      x.fullHistory = !x.opening;
    });
    if (!res.schemes.length) res.warnings.push('No schemes found. This works with the "Detailed" CAS from CAMS, KFintech or MF Central, not the summary version or the NSDL/CDSL demat CAS.');
    return res;
  }
  /* Money put in (+) and taken out (-) of a scheme, for XIRR. Stamp duty is part of what
     you paid, so it counts as money in. Only meaningful when the statement starts from zero. */
  function casFlows(s) {
    return s.txns.filter(t => t.amt && t.d).map(t => ({ d: t.d, amt: t.amt }));
  }

  return { parseCSV, parseAmount, parseDate, findHeader, bankStatement, summarizeBank, holdingsCSV, linesFromItems, casText, casFlows };
});
