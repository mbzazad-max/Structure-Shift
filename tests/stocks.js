/* Stocks & Metals Fear & Greed checks (workflow, after build/stocks.js; locally: node tests/stocks.js <market-data> <stock-data>).
   1. No look-ahead: every signal at a bar is the same when all later candles, the benchmark's too, are cut off
      (10 cuts per asset and timeframe).
   2. Weeks: Mondays only, oldest first, close = the week's last daily close, an unfinished week is left out.
   3. stocks.json + stocks/<SYM>.json: weights sum to 1, scores 0-100 with the right zone, history ends at the latest score. */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..'), [MD, SD] = process.argv.slice(2, 4).map(p => path.resolve(p));
const T = require(path.join(ROOT, 'build', 'stocks.js')), C = require(path.join(ROOT, 'build', 'cfgi.js')), G = T.G, DAY = 86400;
let fail = 0, n = 0; const bad = m => { fail++; console.error('FAIL ' + m); };
if (Math.abs(Object.values(G.weights).reduce((s, x) => s + x, 0) - 1) > 1e-9) bad('weights do not sum to 1');
const upTo = (B, t) => { const k = B.t.filter(x => x <= t).length, o = {}; for (const x of 'tohlcv') o[x] = B[x].slice(0, k); return o; };

// a week with a holiday Friday counts once the next week starts; an open week does not count
const mk = days => ({ t: days.map(d => Date.parse(d + 'T00:00:00Z') / 1000), ...Object.fromEntries([...'ohlcv'].map(k => [k, days.map((_, i) => i + 1)])) });
const w1 = T.weeks(mk(['2026-03-30', '2026-03-31', '2026-04-01', '2026-04-02', '2026-04-06', '2026-04-07']));   // Good Friday 3 Apr 2026
if (w1.t.length !== 1 || w1.c[0] !== 4 || w1.v[0] !== 10) bad('holiday week / open week handled wrongly');
if (T.weeks(mk(['2026-04-06', '2026-04-10'])).t.length !== 1) bad('a week with its Friday bar should be complete');

if (MD && SD) { const now = Math.floor(Date.now() / 1000), D = {};
  for (const A of G.assets) D[A.sym] = T.daily(A, MD, SD, now);
  for (const A of G.assets) { const X = D[A.sym]; if (!X || X.c.length < G.min_days) continue;
    for (const tf of ['1D', '1W']) {
      const B = tf === '1D' ? X : T.weeks(X), V0 = A.vs && D[A.vs], V = V0 && (tf === '1D' ? V0 : T.weeks(V0));
      if (tf === '1W') B.t.forEach((t, i) => { if (new Date(t * 1000).getUTCDay() !== 1 || (i && t <= B.t[i - 1])) bad(`${A.sym}: week ${i} not a Monday in order`);
        const last = X.t.filter(x => x >= t && x < t + 7 * DAY).pop(); if (X.c[X.t.indexOf(last)] !== B.c[i]) bad(`${A.sym}: week ${i} close is not its last daily close`); });
      const full = T.signalsOf(B, V, tf);
      for (let k = 0; k < 10; k++) { const i = Math.floor(B.c.length * (0.55 + 0.045 * k)), cut = T.signalsOf(upTo(B, B.t[i]), V && upTo(V, B.t[i]), tf); n++;
        for (const key of T.KEYS) { const a = full[key][i], b = cut[key][i]; if ((a == null) !== (b == null) || Math.abs(a - b) > 1e-9) { bad(`${A.sym} ${tf} ${key} bar ${i}: differs when later candles are cut`); break; } } } } } }

const DIR = path.join(ROOT, 'public', 'btc-valuation'), J = JSON.parse(fs.readFileSync(path.join(DIR, 'stocks.json'), 'utf8'));
for (const A of G.assets) { const S = J.assets[A.sym];
  if (!S) { if (!J.short.some(x => x.sym === A.sym)) console.error(`::warning::Stocks & Metals F&G: ${A.sym} has no reading`); continue; }
  const det = JSON.parse(fs.readFileSync(path.join(DIR, 'stocks', A.sym + '.json'), 'utf8'));
  for (const tf of ['1D', '1W']) { const x = S[tf], H = det[tf].hist;
    if (x.score == null) { if (tf === '1D') bad(`${A.sym} 1D: no score`); continue; }
    if (!(x.score >= 0 && x.score <= 100) || x.zone !== C.zone(x.score, T.ZONES)) bad(`${A.sym} ${tf}: bad score/zone`);
    for (const s of x.signals) if (s.score != null && !(s.score >= 0 && s.score <= 100)) bad(`${A.sym} ${tf} ${s.key}: out of 0-100`);
    if (Math.abs(x.signals.reduce((s, g) => s + g.used, 0) - 1) > 1e-3) bad(`${A.sym} ${tf}: used weights do not sum to 1`);
    if (H.some((h, i) => i && h[0] <= H[i - 1][0])) bad(`${A.sym} ${tf}: history not oldest first`);
    if (H[H.length - 1][1] !== x.score) bad(`${A.sym} ${tf}: history does not end at the latest score`); } }
console.log(fail ? fail + ' check(s) failed' : `Stocks & Metals F&G OK: ${n} cut-off checks show no look-ahead; ${Object.keys(J.assets).length} assets.`);
process.exit(fail ? 1 : 0);
