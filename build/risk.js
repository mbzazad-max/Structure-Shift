#!/usr/bin/env node
/* BTC risk level 0 to 1, the #risk tab (owner request 29 Dec 2026).
   usage: node build/risk.js <market-data checkout>   (writes public/btc-valuation/risk.json; keeps the last good file on any failure)

   Risk = average of two parts, each cut to 0..1. Own formula; Benjamin Cowen's is private, so the numbers are not his.
   A: ln(close) between a low and a high line against ln(days since 3 Jan 2009).
   B: ln(close / 350-day average) between two lines on the same time axis (350 days = 50 weeks).
   The lines are 1% and 99% quantile regressions, so they may converge (smaller peaks each cycle). They are refitted at the start of
   every month from earlier days only, one day in seven, so a past reading never uses later prices and never changes.
   Data: Market-Data BTCUSDT 1D, closed candles; before Binance the frozen config/btc_early.csv (Coin Metrics to 2015, Coinbase after). */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..'), OUT = path.join(ROOT, 'public', 'btc-valuation', 'risk.json');
const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'valuation.json'), 'utf8')).risk;
const DAY = 86400, GEN = Date.UTC(2009, 0, 3) / 1000, sec = s => Date.parse(s + 'T00:00:00Z') / 1000;
const clip = x => Math.max(0, Math.min(1, x)), round = (x, n) => Math.round(x * 10 ** n) / 10 ** n;
const lnT = t => Math.log(Math.round((t - GEN) / DAY));

function load(md) {
  const rd = (f, col) => fs.readFileSync(f, 'utf8').trim().split('\n').slice(1).map(l => { const p = l.split(','); return [+p[0], +p[col]]; });
  const N = rd(path.join(md, 'data', CFG.series + '_1D.csv'), 4), E = rd(path.join(ROOT, CFG.early), 1).filter(r => r[0] < N[0][0]), X = E.concat(N);
  X.forEach((r, i) => { if (!(r[1] > 0) || (i && r[0] - X[i - 1][0] !== DAY)) throw new Error('BTC daily closes: gap or bad price at ' + new Date(r[0] * 1000).toISOString().slice(0, 10)); });
  return X;
}
/* Line y = a + b x with a share q of the points under it (least total check loss). For a given slope the best a is the q-quantile
   of y - b x, and the loss is convex in the slope, so a golden-section search finds the slope. */
function qline(x, y, q) {
  const n = x.length, k = Math.min(n - 1, Math.max(0, Math.ceil(q * n) - 1)), r = new Float64Array(n), mx = x.reduce((s, v) => s + v, 0) / n;
  const at = b => { for (let i = 0; i < n; i++) r[i] = y[i] - b * (x[i] - mx); r.sort(); const a = r[k]; let s = 0; for (let i = 0; i < n; i++) { const d = r[i] - a; s += d > 0 ? q * d : (q - 1) * d; } return [s, a]; };
  const g = (Math.sqrt(5) - 1) / 2; let lo = -40, hi = 40, c = hi - g * (hi - lo), d = lo + g * (hi - lo), fc = at(c)[0], fd = at(d)[0];
  while (hi - lo > 1e-6) { if (fc < fd) { hi = d; d = c; fd = fc; c = hi - g * (hi - lo); fc = at(c)[0]; } else { lo = c; c = d; fc = fd; d = lo + g * (hi - lo); fd = at(d)[0]; } }
  const b = (lo + hi) / 2; return [at(b)[1] - b * mx, b];
}
const place = (v, t, L) => { const lo = L[0][0] + L[0][1] * t, hi = L[1][0] + L[1][1] * t; return clip((v - lo) / (hi - lo)); };
// lines from the first `end` days
function lines(X, avg, end) {
  const ta = [], a = [], tb = [], b = [];
  for (let i = (end - 1) % 7; i < end; i += 7) { const t = lnT(X[i][0]), y = Math.log(X[i][1]); ta.push(t); a.push(y); if (avg[i]) { tb.push(t); b.push(y - Math.log(avg[i])); } }
  return { a: [qline(ta, a, CFG.q), qline(ta, a, 1 - CFG.q)], b: [qline(tb, b, CFG.q), qline(tb, b, 1 - CFG.q)] };
}
function averages(X) { let s = 0; return X.map((r, i) => { s += r[1]; if (i >= CFG.ma) s -= X[i - CFG.ma][1]; return i >= CFG.ma - 1 ? s / CFG.ma : null; }); }
function score(X, from = CFG.from) {
  const avg = averages(X), t0 = sec(from), H = []; let month = null, L = null;
  X.forEach((r, i) => { if (r[0] < t0) return; const d = new Date(r[0] * 1000), m = d.getUTCFullYear() * 12 + d.getUTCMonth();
    if (m !== month) { L = lines(X, avg, i - (d.getUTCDate() - 1)); month = m; }
    const t = lnT(r[0]), y = Math.log(r[1]), A = place(y, t, L.a), B = place(y - Math.log(avg[i]), t, L.b);
    H.push([r[0], (A + B) / 2, r[1], A, B]); });
  return { H, L };
}
// the last day's close that would have given `level` (that close also counts in the 350-day average)
function priceAt(X, L, level) {
  const t = lnT(X.at(-1)[0]), past = X.slice(-CFG.ma, -1).reduce((s, r) => s + r[1], 0);
  const f = p => (place(Math.log(p), t, L.a) + place(Math.log(p / ((past + p) / CFG.ma)), t, L.b)) / 2;
  let lo = 100, hi = 1e8; for (let i = 0; i < 80; i++) { const m = Math.sqrt(lo * hi); if (f(m) < level) lo = m; else hi = m; } return hi;
}
const zone = v => { let z = CFG.zones[0][1]; for (const [a, n] of CFG.zones) if (v >= a) z = n; return z; };
const med = a => { const s = [...a].sort((x, y) => x - y), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
/* BTC one year after each zone, days since sign_from. visits = separate stretches (over 90 days apart): days next to each other are not independent. */
function record(H) {
  const from = sec(CFG.sign_from), R = {}; for (const [, n] of CFG.zones) R[n] = { f: [], visits: 0, last: -Infinity };
  H.forEach((h, i) => { if (h[0] < from || i + 365 >= H.length) return; const z = R[zone(h[1])]; z.f.push(H[i + 365][2] / h[2] - 1); if (h[0] - z.last > 90 * DAY) z.visits++; z.last = h[0]; });
  return CFG.zones.map(([, n]) => { const { f, visits } = R[n]; return { zone: n, days: f.length, visits, median: f.length ? round(med(f) * 100, 0) : null, up: f.length ? round(f.filter(x => x > 0).length / f.length * 100, 0) : null }; });
}
/* First close under the Low limit after 90 days without one: how much further it fell within a year (so far, if a year has not passed). */
function firstLow(H) {
  const lim = CFG.zones[1][0], o = []; let last = -Infinity;
  H.forEach((h, i) => { if (h[1] >= lim) return; if (h[0] - last > 90 * DAY) { const w = H.slice(i, i + 366), y = H[i + 365]; o.push({ t: h[0], price: h[2], fall: round((Math.min(...w.map(r => r[2])) / h[2] - 1) * 100, 0), year: y ? round((y[2] / h[2] - 1) * 100, 0) : null }); } last = h[0]; });
  return o;
}
function build(X) {
  const { H, L } = score(X), h = H.at(-1);
  return { t: h[0], price: h[2], risk: round(h[1], 3), zone: zone(h[1]), trend: round(h[3], 3), stretch: round(h[4], 3), avg: round(averages(X).at(-1), 0),
    ago: Object.fromEntries([30, 90, 365].map(n => [n, round(H[H.length - 1 - n][1], 3)])), zones: CFG.zones, levels: CFG.levels.map(l => [l, round(priceAt(X, L, l), 0)]),
    sign_from: CFG.sign_from, record: record(H), first_low: firstLow(H), money_test: CFG.money_test, hist: H.map(r => [r[0], round(r[1], 3), +r[2].toPrecision(7)]) };
}
module.exports = { CFG, load, qline, score, priceAt, zone, record, firstLow, build };
if (require.main === module) {
  try { const D = build(load(path.resolve(process.argv[2]))); fs.writeFileSync(OUT, JSON.stringify(D)); console.log(`BTC risk ${D.risk} (${D.zone}) at ${D.price}, ${D.hist.length} days`); }
  catch (e) { console.log('::warning::BTC risk level not rebuilt, last good reading kept: ' + e.message); if (!fs.existsSync(OUT)) process.exit(1); }
}
