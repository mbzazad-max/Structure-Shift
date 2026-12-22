#!/usr/bin/env node
/* Stocks & Metals Fear & Greed on 1D and 1W, the #stocks tab (owner request 22 Dec 2026: "can u add stock & metals to a new
   tab, everything should be same as .../fear-greed/#altfg except cfgi stuff"; "the logic should be same unless u think need
   to change something for stocks & metals").
   usage: node build/stocks.js <market-data checkout> <stock-data checkout>
          (writes public/btc-valuation/stocks.json = latest readings, stocks/<SYM>.json = history and backtest)

   Same signals, percentile ranks, zones and backtest as build/cfgi.js. What differs, and why (config/valuation.json `stocks`):
   - Windows are in trading days (252 a year, not 365), so each covers the same calendar time as on the coins.
   - A week is Monday to Friday, complete once its Friday bar or any later week's bar is in (holiday weeks have fewer days).
   - Dominance becomes Strength: the asset against `vs` (US stocks vs S&P 500, S&P 500 vs gold, gold vs S&P 500, silver vs gold).
   - No order book, search, social or whale signal: that data exists only for crypto. Weights are the coins', scaled to 100%.
   Data: Market-Data tv/ (S&P 500, gold, silver) and repo stock-data (shares). Closed candles only. */
'use strict';
const fs = require('fs'), path = require('path');
const C = require('./cfgi.js'), ROOT = path.resolve(__dirname, '..');
const G = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'valuation.json'), 'utf8')).stocks, ZONES = C.CFG.zones;
const DAY = C.DAY, WEEK = 7 * DAY, MON = 4 * DAY, KEYS = C.KEYS.filter(k => G.weights[k]);   // KEYS = the six signals used here
const weekOf = t => Math.floor((t - MON) / WEEK) * WEEK + MON;
const r1 = x => x == null ? null : Math.round(x * 10) / 10;

// rows [t, o, h, l, c, v], from either repo (unix seconds or YYYY-MM-DD in the first column)
function readRows(f) {
  const out = [];
  for (const line of fs.readFileSync(f, 'utf8').trim().split('\n').slice(1)) {
    const p = line.split(','), t = /^\d{4}-\d\d-\d\d/.test(p[0]) ? Date.parse(p[0].slice(0, 10) + 'T00:00:00Z') / 1000 : +p[0];
    const r = [t, +p[1], +p[2], +p[3], +p[4], +p[5] || 0];
    if (p.length >= 5 && r.every(Number.isFinite) && r[4] > 0) out.push(r);
  }
  return out;
}
const toBars = R => ({ t: R.map(r => r[0]), o: R.map(r => r[1]), h: R.map(r => r[2]), l: R.map(r => r[3]), c: R.map(r => r[4]), v: R.map(r => r[5]) });

// Daily candles of one asset, or null. stock-data files: base file first, then the _wYYYYMMDD top-ups by date (newest wins)
function daily(A, md, sd, now) {
  let files;
  if (A.tv) files = [path.join(md, 'data', 'tv', A.tv + '_1D.csv')].filter(f => fs.existsSync(f));
  else { const rank = f => +(f.match(/_w(\d{8})\.csv$/) || [0, 0])[1];
    files = (sd && fs.existsSync(sd) ? fs.readdirSync(sd) : []).filter(f => f.startsWith(A.stock + ', 1D') && f.endsWith('.csv')).sort((a, b) => rank(a) - rank(b)).map(f => path.join(sd, f)); }
  const m = new Map(), from = A.from ? Date.parse(A.from + 'T00:00:00Z') / 1000 : -Infinity;
  for (const f of files) for (const r of readRows(f)) if (r[0] >= from && r[0] + DAY <= now) m.set(r[0], r);
  return m.size ? toBars([...m.values()].sort((a, b) => a[0] - b[0])) : null;
}
// Complete Monday-Friday weeks. older = weekly rows used before the first full week of the daily candles
function weeks(D, older) {
  const R = []; let cur = null, w = null;
  D.t.forEach((t, i) => { const k = weekOf(t);
    if (k !== w) { if (cur) R.push(cur); w = k; cur = [k, D.o[i], D.h[i], D.l[i], D.c[i], 0]; }
    cur[2] = Math.max(cur[2], D.h[i]); cur[3] = Math.min(cur[3], D.l[i]); cur[4] = D.c[i]; cur[5] += D.v[i]; });
  if (cur && D.t[D.t.length - 1] >= w + 4 * DAY) R.push(cur);
  if (R.length && D.t[0] > R[0][0]) R.shift();   // the daily file starts mid-week
  const pre = older && R.length ? older.map(r => [weekOf(r[0]), ...r.slice(1)]).filter(r => r[0] < R[0][0]) : [];
  return toBars([...pre, ...R]);
}
// Strength: move of asset / benchmark over the Impulse window (benchmark bar at most 4 days old on 1D, the same week on 1W)
function strength(B, V, n, maxAge) {
  if (!V) return null;
  const al = C.alignTo(B.t, { t: V.t, v: V.c }, maxAge), r = B.c.map((x, i) => al[i] ? x / al[i] : null);
  return r.map((x, i) => i >= n && x != null && r[i - n] != null ? x / r[i - n] - 1 : null);
}
function signalsOf(B, V, tf) {
  const P = G.tf[tf], S = C.signals(B, P, { dom: strength(B, V, P.impulse, tf === '1D' ? 4 * DAY : 0) });
  if (!B.v.some(x => x > 0)) S.volume = S.volume.map(() => null);   // gold and silver: no volume in the feed
  return S;
}

function build(md, sd, now = Math.floor(Date.now() / 1000)) {
  const D = {}, W = {}, out = { assets: {}, short: [], missing: [] };
  for (const A of G.assets) { D[A.sym] = daily(A, md, sd, now); if (!D[A.sym]) continue;
    const wf = A.weekly && path.join(sd, A.weekly); W[A.sym] = weeks(D[A.sym], wf && fs.existsSync(wf) ? readRows(wf) : null); }
  for (const A of G.assets) {
    if (!D[A.sym]) { out.missing.push(A.sym); continue; }
    if (D[A.sym].c.length < G.min_days) { out.short.push({ sym: A.sym, days: D[A.sym].c.length }); continue; }
    const res = {};
    for (const tf of ['1D', '1W']) {
      const src = tf === '1D' ? D : W, B = src[A.sym], P = G.tf[tf], n = B.c.length, i = n - 1, S = signalsOf(B, A.vs && src[A.vs], tf);
      const score = B.c.map((_, k) => r1(C.combine(S, G.weights, k))), zn = C.zone(score[i], ZONES);
      const wsum = KEYS.reduce((s, k) => s + (S[k][i] == null ? 0 : G.weights[k]), 0), first = score.findIndex(x => x != null);
      let streak = 0; for (let k = i; k >= 0 && C.zone(score[k], ZONES) === zn; k--) streak++;
      const at = k => k >= 0 ? score[k] : null, hist = [];
      if (first >= 0) for (let k = first; k < n; k++) hist.push([B.t[k], score[k], +B.c[k].toPrecision(6)]);
      res[tf] = { t: n ? B.t[i] : null, close: n ? B.c[i] : null, score: at(i) ?? null, prev: at(i - 1), wk: at(i - P.back), zone: zn, streak,
        signals: KEYS.map(k => ({ key: k, score: r1(S[k][i]), prev: r1(S[k][i - 1]), weight: G.weights[k], used: S[k][i] != null ? +(G.weights[k] / wsum).toFixed(4) : 0 })),
        coverage: +wsum.toFixed(2), hist, backtest: C.backtest(B.t, B.c, score, P.horizons, ZONES) };
    }
    out.assets[A.sym] = res;
  }
  return out;
}

module.exports = { build, daily, weeks, signalsOf, readRows, KEYS, G, ZONES };

if (require.main === module) {
  const MD = path.resolve(process.argv[2] || 'md'), SD = path.resolve(process.argv[3] || 'sd'), DIR = path.join(ROOT, 'public', 'btc-valuation'), SUB = path.join(DIR, 'stocks');
  const R = build(MD, SD), OUT = path.join(DIR, 'stocks.json');
  const old = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : null;
  if (R.missing.length) console.error('::warning::Stocks & Metals F&G: no candles for ' + R.missing.join(', ') + '; last good readings kept.');
  if (!Object.keys(R.assets).length) process.exit(0);
  const put = (f, o) => { const b = JSON.stringify(o); if (fs.existsSync(f) && fs.readFileSync(f, 'utf8') === b) return 0; fs.writeFileSync(f, b); return 1; };
  fs.mkdirSync(SUB, { recursive: true });
  let changed = 0; const summary = {};
  for (const { sym } of G.assets) {
    const x = R.assets[sym];
    if (!x) { if (R.missing.includes(sym) && old && old.assets[sym]) summary[sym] = old.assets[sym]; continue; }
    const det = {}, sm = {};
    for (const tf of ['1D', '1W']) { const { hist, backtest, ...rest } = x[tf]; det[tf] = { hist, backtest };
      sm[tf] = Object.assign(rest, { spark: hist.slice(tf === '1D' ? -63 : -52).map(h => h[1] == null ? null : Math.round(h[1])) }); }
    changed += put(path.join(SUB, sym + '.json'), det); summary[sym] = sm;
  }
  // across the board: in how many did Extreme fear / Extreme greed beat that asset's own average next return (longest horizon)
  const cross = {}; for (const tf of ['1D', '1W']) { let n = 0, ef = 0, eg = 0;
    for (const x of Object.values(R.assets)) { const B = x[tf].backtest, k = 2 + 2 * (B.h.length - 1), all = B.rows[5][k];
      if (all == null || B.rows[0][k] == null || B.rows[4][k] == null) continue; n++; if (B.rows[0][k] > all) ef++; if (B.rows[4][k] > all) eg++; }
    cross[tf] = { coins: n, ef_better: ef, eg_better: eg, h: G.tf[tf].horizons[G.tf[tf].horizons.length - 1] }; }
  const doc = { about: 'Stocks & Metals Fear & Greed, 0-100 per asset on 1D and 1W (low = fear, high = greed). See build/stocks.js; history per asset in stocks/<SYM>.json.',
    weights: G.weights, zones: ZONES, tf: G.tf, labels: G.labels, sources: G.sources, majors: G.cards, short: R.short, cross, min_days: G.min_days,
    meta: Object.fromEntries(G.assets.map(a => [a.sym, { name: a.name, cur: a.cur ?? '$' }])), built_from: 'Market-Data and stock-data closed candles', assets: summary };
  changed += put(OUT, doc);
  console.log(changed ? `Stocks & Metals F&G: ${Object.keys(summary).length} assets; too short: ${R.short.map(x => x.sym).join(', ') || 'none'}. ` +
    Object.entries(summary).map(([s, x]) => `${s} ${x['1D'].score}/${x['1W'].score}`).join(', ') : 'Stocks & Metals F&G: unchanged.');
}
