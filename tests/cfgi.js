/* CFGI-style Fear & Greed checks (workflow, after build/cfgi.js; locally: node tests/cfgi.js <market-data checkout>).
   1. No look-ahead: every signal at a bar is the same when the candles after that bar are cut off (10 cuts per asset and timeframe).
   2. cfgi.json: weights sum to 1, every score and signal 0-100 with the right zone, history oldest first, all four assets on 1D and 1W. */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..'), MD = process.argv[2] && path.resolve(process.argv[2]);
const C = require(path.join(ROOT, 'build', 'cfgi.js')), CFG = C.CFG;
let fail = 0, n = 0; const bad = m => { fail++; console.error('FAIL ' + m); };
const wsum = Object.values(CFG.weights).reduce((s, x) => s + x, 0); if (Math.abs(wsum - 1) > 1e-9) bad('weights sum to ' + wsum);
if (MD) for (const A of CFG.assets) {
  const f = path.join(MD, 'data', 'binance', A.sym + 'USDT_1D.csv'); if (!fs.existsSync(f)) continue;
  const L = fs.readFileSync(f, 'utf8').trim().split('\n').slice(1).map(l => l.split(',').map(Number));
  const D = { t: L.map(r => r[0]), o: L.map(r => r[1]), h: L.map(r => r[2]), l: L.map(r => r[3]), c: L.map(r => r[4]), v: L.map(r => r[5]) };
  for (const tf of ['1D', '1W']) {
    const B = tf === '1D' ? D : C.toWeek(D), P = CFG.tf[tf], full = C.signals(B, P, {});
    for (let k = 0; k < 10; k++) { const i = Math.floor(B.c.length * (0.55 + 0.045 * k)), s = {};
      for (const x of 'tohlcv') s[x] = B[x].slice(0, i + 1);
      const cut = C.signals(s, P, {}); n++;
      for (const key of C.KEYS) { const a = full[key][i], b = cut[key][i]; if (!(a == null && b == null) && Math.abs(a - b) > 1e-9) { bad(`${A.sym} ${tf} ${key} bar ${i}: differs when later candles are cut`); break; } } }
  }
}
const G = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'btc-valuation', 'cfgi.json'), 'utf8'));
for (const A of CFG.assets) for (const tf of ['1D', '1W']) { const x = G.assets[A.sym] && G.assets[A.sym][tf];
  if (!x) { bad(A.sym + ' ' + tf + ' missing'); continue; }
  if (!(x.score >= 0 && x.score <= 100) || x.zone !== C.zone(x.score, CFG.zones)) bad(`${A.sym} ${tf}: bad score/zone`);
  for (const s of x.signals) if (s.score != null && !(s.score >= 0 && s.score <= 100)) bad(`${A.sym} ${tf} ${s.key}: out of 0-100`);
  if (Math.abs(x.signals.reduce((s, g) => s + g.used, 0) - 1) > 1e-3) bad(`${A.sym} ${tf}: used weights do not sum to 1`);
  let prev = 0; for (const h of x.hist) { if (h[0] <= prev) { bad(`${A.sym} ${tf}: history not oldest first`); break; } prev = h[0]; }
  if (x.hist.length < (tf === '1D' ? 365 : 52)) bad(`${A.sym} ${tf}: history shorter than a year`); }
console.log(fail ? fail + ' check(s) failed' : `CFGI-style F&G OK: ${n} cut-off checks show no look-ahead; ` + CFG.assets.map(a => `${a.sym} ${G.assets[a.sym]['1D'].score}/${G.assets[a.sym]['1W'].score}`).join(', ') + ' (1D/1W).');
process.exit(fail ? 1 : 0);
