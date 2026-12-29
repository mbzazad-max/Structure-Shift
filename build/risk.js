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
/* Short-term risk 0 to 1 for local bottoms (29 Dec 2026, under test, not proven): the mean rank within the last 365 days, today included, of
   the gap to the 50-day average, RSI(14) and the distance from the highest close of 60 days. Under 0.1 = Low.
   Market type = Dip Buy's vote: close over the 200-day SMA, that SMA higher than 30 days ago, close over last year's last close; 2 or 3 = bull.
   Bull sign: first close under 0.1, re-armed once the score is over 0.5. Bear sign: after a Low, the first close 10% over the 30-day lowest close.
   Every sign uses only prices known at its close. */
function short(X) {
  const K = CFG.short, c = X.map(r => r[1]), n = c.length, nul = () => new Array(n).fill(null);
  const sma = w => { let s = 0; return c.map((v, i) => { s += v; if (i >= w) s -= c[i - w]; return i >= w - 1 ? s / w : null; }); };
  const ext = (w, f) => c.map((v, i) => i >= w - 1 ? f(...c.slice(i - w + 1, i + 1)) : null);
  const m50 = sma(K.sma), hi = ext(K.high, Math.max), lo = ext(K.low_days, Math.min), m200 = sma(K.vote.sma), rsi = nul();
  let u = null, d = null; for (let i = 1; i < n; i++) { const x = c[i] - c[i - 1], a = Math.max(x, 0), b = Math.max(-x, 0); u = u === null ? a : u + (a - u) / K.rsi; d = d === null ? b : d + (b - d) / K.rsi; rsi[i] = d ? 100 - 100 / (1 + u / d) : 100; }
  const parts = [c.map((v, i) => m50[i] ? Math.log(v / m50[i]) : null), rsi, c.map((v, i) => hi[i] ? Math.log(v / hi[i]) : null)];
  const rank = (a, i) => { if (i < K.window || a[i - K.window + 1] === null) return null; let below = 0, same = 0; for (let j = i - K.window + 1; j <= i; j++) { if (a[j] < a[i]) below++; else if (a[j] === a[i]) same++; } return (below + (same + 1) / 2) / K.window; };
  const from = X.findIndex(r => r[0] >= sec(K.from)), S = nul(), P = nul(), bull = nul(), yearEnd = {}, yr = X.map(r => new Date(r[0] * 1000).getUTCFullYear());
  yr.forEach((y, i) => { yearEnd[y] = c[i]; });
  for (let i = from; i < n; i++) { P[i] = parts.map(a => rank(a, i)); S[i] = (P[i][0] + P[i][1] + P[i][2]) / 3;
    bull[i] = (c[i] > m200[i]) + (m200[i] > m200[i - K.vote.slope]) + (c[i] > yearEnd[yr[i] - 1]) >= K.vote.bull; }
  const signs = []; let armed = true, used = true, seen = false, low = null;
  for (let i = from; i < n; i++) {
    if (S[i] > K.rearm) armed = true;
    if (armed && S[i] < K.low) { armed = false; if (bull[i]) signs.push([i, 'bull']); }
    if (c[i] === lo[i]) { low = c[i]; used = false; }
    if (S[i] < K.low) seen = true;
    if (!used && seen && c[i] >= low * (1 + K.bounce)) { used = true; seen = false; if (!bull[i]) signs.push([i, 'bear']); }
  }
  // +target or -target first on daily closes within max_days: 1, 0 or null (not decided)
  const first = i => { for (let j = i + 1; j < Math.min(n, i + 1 + K.max_days); j++) { const r = c[j] / c[i] - 1; if (r >= K.target) return 1; if (r <= -K.target) return 0; } return null; };
  const rate = a => { const f = a.map(first).filter(x => x !== null); return { n: a.length, scored: f.length, hit: f.length ? round(f.reduce((s, x) => s + x, 0) / f.length * 100, 0) : null }; };
  const all = [...Array(n - from).keys()].map(k => k + from), pick = g => signs.filter(s => s[1] === g).map(s => s[0]), e = n - 1;
  return { S, bull, signs, out: { risk: round(S[e], 3), low: K.low, parts: P[e].map(x => round(x, 3)), bull: bull[e], vote: [c[e] > m200[e], m200[e] > m200[e - K.vote.slope], c[e] > yearEnd[yr[e] - 1]], since: X[(() => { let i = e; while (i > from && bull[i - 1] === bull[e]) i--; return i; })()][0],
    // what gives the next sign, if the market type stays the same
    next: bull[e] ? { wait: armed ? 'low' : 'rearm' } : !used && seen ? { wait: 'bounce', price: round(low * (1 + K.bounce), 0) } : { wait: used ? 'newlow' : 'low' },
    ago: Object.fromEntries([7, 30, 90].map(k => [k, round(S[e - k], 3)])), from: K.from, per_year: round(signs.length / ((n - from) / 365.25), 1), unseen_from: K.unseen_from,
    record: ['bull', 'bear'].map(g => ({ type: g, ...rate(pick(g)), any: rate(all.filter(i => bull[i] === (g === 'bull'))).hit })), unseen: rate(signs.filter(s => X[s[0]][0] >= sec(K.unseen_from)).map(s => s[0])),
    signs: signs.map(([i, g]) => { const w = c.slice(i + 1, i + 31); return { t: X[i][0], price: round(c[i], 2), type: g, result: first(i), worst: w.length ? round(Math.min(0, Math.min(...w) / c[i] - 1) * 100, 0) : null, full: w.length === 30 }; }),
    hist: all.map(i => [X[i][0], round(S[i], 3), bull[i] ? 1 : 0]) } };
}
function build(X) {
  const { H, L } = score(X), h = H.at(-1);
  return { t: h[0], price: h[2], risk: round(h[1], 3), zone: zone(h[1]), trend: round(h[3], 3), stretch: round(h[4], 3), avg: round(averages(X).at(-1), 0),
    ago: Object.fromEntries([30, 90, 365].map(n => [n, round(H[H.length - 1 - n][1], 3)])), zones: CFG.zones, levels: CFG.levels.map(l => [l, round(priceAt(X, L, l), 0)]),
    sign_from: CFG.sign_from, record: record(H), first_low: firstLow(H), money_test: CFG.money_test, short: short(X).out, hist: H.map(r => [r[0], round(r[1], 3), +r[2].toPrecision(7)]) };
}
module.exports = { CFG, load, qline, score, priceAt, zone, record, firstLow, short, build };
if (require.main === module) {
  try { const D = build(load(path.resolve(process.argv[2]))); fs.writeFileSync(OUT, JSON.stringify(D)); console.log(`BTC risk ${D.risk} (${D.zone}) at ${D.price}, ${D.hist.length} days`); }
  catch (e) { console.log('::warning::BTC risk level not rebuilt, last good reading kept: ' + e.message); if (!fs.existsSync(OUT)) process.exit(1); }
}
