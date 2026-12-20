/* CFGI-style Fear & Greed checks (workflow, after build/cfgi.js; locally: node tests/cfgi.js <market-data checkout>).
   1. No look-ahead: every signal at a bar is the same when the candles (and the order book, whale and search series) after
      that bar are cut off (10 cuts per asset and timeframe).
   2. cfgi.json + cfgi/<SYM>.json: weights sum to 1, every score and signal 0-100 with the right zone, history oldest first;
      BTC, ETH, SOL, BNB on 1D and 1W; every other board coin with enough history on 1D (1W once it has ~3 years). */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..'), MD = process.argv[2] && path.resolve(process.argv[2]);
const C = require(path.join(ROOT, 'build', 'cfgi.js')), CFG = C.CFG;
let fail = 0, n = 0; const bad = m => { fail++; console.error('FAIL ' + m); };
const wsum = Object.values(CFG.weights).reduce((s, x) => s + x, 0); if (Math.abs(wsum - 1) > 1e-9) bad('weights sum to ' + wsum);
if (MD) for (const A of C.ASSETS.filter(a => CFG.assets.some(m => m.sym === a.sym))) {   // look-ahead check on the four majors (slow part)
  const f = path.join(MD, 'data', A.coin + '_1D.csv'); if (!fs.existsSync(f)) continue;
  const L = fs.readFileSync(f, 'utf8').trim().split('\n').slice(1).map(l => l.split(',').map(Number));
  const D = { t: L.map(r => r[0]), o: L.map(r => r[1]), h: L.map(r => r[2]), l: L.map(r => r[3]), c: L.map(r => r[4]), v: L.map(r => r[5]) };
  for (const tf of ['1D', '1W']) {
    const B = tf === '1D' ? D : C.toWeek(D), P = CFG.tf[tf], SE = CFG.sentiment || {};
    // order book, whale and search series from Market-Data data/sentiment/, aligned the way build/cfgi.js aligns them
    const al = M => tf === '1D' ? C.onDays(B.t, M, SE.carry_days || 0) : C.onWeeks(B.t, M, SE.week_min_days || 7);
    const ser = k => SE[k] ? C.daySeries(path.join(MD, 'data', SE[k].file.replace('{SYM}', A.sym)), SE[k].col) : null;
    const sr = ser('search'), ext = { depth: al(ser('orderbook')), whale: al(ser('whale')), search: al(tf === '1D' ? sr && C.dayMean(sr, SE.search.mean_days) : sr) };
    const full = C.signals(B, P, ext);
    for (let k = 0; k < 10; k++) { const i = Math.floor(B.c.length * (0.55 + 0.045 * k)), s = {}, ec = {};
      for (const x of 'tohlcv') s[x] = B[x].slice(0, i + 1);
      for (const x in ext) ec[x] = ext[x] && ext[x].slice(0, i + 1);
      const cut = C.signals(s, P, ec); n++;
      for (const key of C.KEYS) { const a = full[key][i], b = cut[key][i]; if (!(a == null && b == null) && Math.abs(a - b) > 1e-9) { bad(`${A.sym} ${tf} ${key} bar ${i}: differs when later candles are cut`); break; } } }
  }
}
const DIR = path.join(ROOT, 'public', 'btc-valuation'), G = JSON.parse(fs.readFileSync(path.join(DIR, 'cfgi.json'), 'utf8'));
const majors = new Set(CFG.assets.map(a => a.sym)); let nc = 0;
for (const A of C.ASSETS) { const S = G.assets[A.sym];
  if (!S) { if (majors.has(A.sym) || !G.short.some(x => x.sym === A.sym)) bad(A.sym + ' missing (and not listed as too short)'); continue; }
  nc++; const det = JSON.parse(fs.readFileSync(path.join(DIR, 'cfgi', A.sym + '.json'), 'utf8'));
  for (const tf of ['1D', '1W']) { const x = S[tf];
    if (x.score == null) { if (majors.has(A.sym) || tf === '1D') bad(`${A.sym} ${tf}: no score`); continue; }
    if (!(x.score >= 0 && x.score <= 100) || x.zone !== C.zone(x.score, CFG.zones)) bad(`${A.sym} ${tf}: bad score/zone`);
    for (const s of x.signals) if (s.score != null && !(s.score >= 0 && s.score <= 100)) bad(`${A.sym} ${tf} ${s.key}: out of 0-100`);
    if (Math.abs(x.signals.reduce((s, g) => s + g.used, 0) - 1) > 1e-3) bad(`${A.sym} ${tf}: used weights do not sum to 1`);
    const H = det[tf].hist; let prev = 0; for (const h of H) { if (h[0] <= prev) { bad(`${A.sym} ${tf}: history not oldest first`); break; } prev = h[0]; }
    if (!H.length || H[H.length - 1][1] !== x.score) bad(`${A.sym} ${tf}: history does not end at the latest score`);
    if (majors.has(A.sym) && H.length < (tf === '1D' ? 365 : 52)) bad(`${A.sym} ${tf}: history shorter than a year`); } }
console.log(fail ? fail + ' check(s) failed' : `CFGI-style F&G OK: ${n} cut-off checks show no look-ahead; ${nc} coins; ` + CFG.assets.map(a => `${a.sym} ${G.assets[a.sym]['1D'].score}/${G.assets[a.sym]['1W'].score}`).join(', ') + ' (1D/1W).');
process.exit(fail ? 1 : 0);
