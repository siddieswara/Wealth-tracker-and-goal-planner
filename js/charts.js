/* Wealth tracker: small SVG charts with no library. Colours come from CSS, so they follow
   the light or dark theme. */
(function (root) {
  'use strict';
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* opt: series [{v:[numbers], cls, area}], xLabel(i), yFmt(v), tip(i) -> text, tipEl, ticks */
  function line(svg, opt) {
    const W = svg.clientWidth || svg.parentNode.clientWidth || 600, H = svg.clientHeight || 240;
    const all = opt.series.flatMap(s => s.v), n = Math.max(...opt.series.map(s => s.v.length)) - 1;
    if (n < 1 || !all.length) { svg.innerHTML = ''; return; }
    const narrow = W < 480, pr = 12, pt = 18, pb = 26;
    let mx = Math.max(...all, 0), mn = Math.min(...all, 0); const pad = (mx - mn) * 0.06 || 1; mx += pad; if (mn < 0) mn -= pad;
    const yl = [0, 1, 2, 3, 4].map(k => String(opt.yFmt(mn + (mx - mn) * k / 4)));
    const pl = Math.max(34, Math.ceil(Math.max(...yl.map(t => t.length)) * (narrow ? 6.4 : 7)) + 12);
    const x = i => pl + (W - pl - pr) * i / n, y = v => pt + (H - pt - pb) * (1 - (v - mn) / ((mx - mn) || 1));
    const path = v => v.map((t, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(t).toFixed(1)).join('');
    let g = '';
    for (let k = 0; k <= 4; k++) { const v = mn + (mx - mn) * k / 4; g += `<line class="grid" x1="${pl}" x2="${W - pr}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text class="ax" x="${pl - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${esc(yl[k])}</text>`; }
    const want = opt.ticks || (narrow ? 3 : 5), st = Math.max(1, Math.round(n / want));
    for (let i = 0; i <= n; i += st) if (i === 0 || n - i >= st * 0.6) g += `<text class="ax" x="${x(i).toFixed(1)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : 'middle'}">${esc(opt.xLabel(i))}</text>`;
    g += `<text class="ax" x="${x(n).toFixed(1)}" y="${H - 8}" text-anchor="end">${esc(opt.xLabel(n))}</text>`;
    if (mn < 0) g += `<line class="zero" x1="${pl}" x2="${W - pr}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}"/>`;
    opt.series.forEach(s => {
      if (s.area) g += `<path class="area ${s.cls || ''}" d="${path(s.v)}L${x(s.v.length - 1).toFixed(1)} ${y(Math.max(mn, 0)).toFixed(1)}L${x(0)} ${y(Math.max(mn, 0)).toFixed(1)}Z"/>`;
      g += `<path class="ln ${s.cls || ''}" d="${path(s.v)}"/>`;
    });
    const m = opt.series[0].v, last = m.length - 1;
    if (opt.dots) g += m.map((t, i) => `<circle class="dot" cx="${x(i).toFixed(1)}" cy="${y(t).toFixed(1)}" r="3"/>`).join('');
    g += `<circle class="end" cx="${x(last).toFixed(1)}" cy="${y(m[last]).toFixed(1)}" r="4"/>`;
    g += `<line class="cursor" x1="0" x2="0" y1="${pt}" y2="${H - pb}" opacity="0"/><circle class="hdot" r="5" opacity="0"/>`;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.innerHTML = g;
    const cur = svg.querySelector('.cursor'), hd = svg.querySelector('.hdot');
    const mv = e => {
      const r = svg.getBoundingClientRect(), i = Math.max(0, Math.min(last, Math.round((e.clientX - r.left - pl) / (r.width - pl - pr) * n)));
      cur.setAttribute('x1', x(i)); cur.setAttribute('x2', x(i)); cur.setAttribute('opacity', '1');
      hd.setAttribute('cx', x(i)); hd.setAttribute('cy', y(m[i])); hd.setAttribute('opacity', '1');
      if (opt.tipEl) opt.tipEl.textContent = opt.tip(i);
    };
    svg.onpointermove = mv; svg.onpointerdown = mv;
    svg.onpointerleave = () => { cur.setAttribute('opacity', '0'); hd.setAttribute('opacity', '0'); if (opt.tipEl) opt.tipEl.textContent = opt.restTip || ''; };
    if (opt.tipEl) opt.tipEl.textContent = opt.restTip || '';
  }

  /* parts: [{label, value, cls}] -> a ring. */
  function donut(svg, parts, center) {
    const tot = parts.reduce((a, p) => a + Math.max(0, p.value), 0), R = 52, r = 36, cx = 60, cy = 60;
    if (!tot) { svg.innerHTML = ''; return; }
    let a0 = -Math.PI / 2, g = '';
    parts.forEach(p => {
      const f = Math.max(0, p.value) / tot; if (f <= 0) return;
      if (f > 0.9999) { g += `<circle class="${p.cls}" cx="${cx}" cy="${cy}" r="${(R + r) / 2}" fill="none" stroke-width="${R - r}"/>`; return; }
      const a1 = a0 + f * 2 * Math.PI, big = f > 0.5 ? 1 : 0;
      const P = (rad, a) => `${(cx + rad * Math.cos(a)).toFixed(2)} ${(cy + rad * Math.sin(a)).toFixed(2)}`;
      g += `<path class="${p.cls}" d="M${P(R, a0)}A${R} ${R} 0 ${big} 1 ${P(R, a1)}L${P(r, a1)}A${r} ${r} 0 ${big} 0 ${P(r, a0)}Z"><title>${esc(p.label)}</title></path>`;
      a0 = a1;
    });
    if (center) g += `<text class="dc" x="${cx}" y="${cy + 5}" text-anchor="middle">${esc(center)}</text>`;
    svg.setAttribute('viewBox', '0 0 120 120'); svg.innerHTML = g;
  }

  root.WT.charts = { line, donut, esc };
})(typeof self !== 'undefined' ? self : this);
