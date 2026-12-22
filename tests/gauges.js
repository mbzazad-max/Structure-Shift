/* Market gauges F&G + regime checks (workflow, after build/gauges.js; locally: node tests/gauges.js <market-data checkout>).
   1. No look-ahead: a gauge's score at a bar is the same when the days after it are cut off (USDT.D+USDC.D and TOTAL3ES, 1D and 1W).
   2. gauges.json: every gauge 0-100 with the right zone; USDT.D+USDC.D present on 1D and 1W (owner: "make sure u don't miss");
      stablecoin dominance inverted; regime named on 1D and 1W from the Risk / Alts axes. */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..'), MD = process.argv[2] && path.resolve(process.argv[2]);
const C = require(path.join(ROOT, 'build', 'cfgi.js')), Gm = require(path.join(ROOT, 'build', 'gauges.js'));
let fail = 0, n = 0; const bad = m => { fail++; console.error('FAIL ' + m); };
if (MD) for (const g of Gm.G.list.filter(x => ['USDT.D+USDC.D', 'TOTAL3ES'].includes(x.id))) {
  const D = g.sum ? Gm.sumOf(Gm.daily(MD, g.sum[0]), Gm.daily(MD, g.sum[1])) : Gm.daily(MD, g.id), btc = Gm.daily(MD, 'BTC');
  for (const tf of ['1D', '1W']) {
    const W = B => tf === '1D' ? B : C.toWeek(B), opt = B => ({ dom: g.dom ? W(B) : null, volume: g.kind === 'cap', invert: !!g.invert });
    const full = Gm.score(W(D), tf, opt(btc)).sc, B = W(D);
    for (let k = 0; k < 6; k++) { const i = Math.floor(B.c.length * (0.6 + 0.06 * k)), tcut = B.t[i], cut = {};
      for (const x of 'tohlcv') cut[x] = D[x].filter((_, j) => D.t[j] < tcut + (tf === '1D' ? 86400 : 7 * 86400));
      const bc = {}; for (const x of 'tohlcv') bc[x] = btc[x].filter((_, j) => btc.t[j] < tcut + (tf === '1D' ? 86400 : 7 * 86400));
      const s = Gm.score(W(cut), tf, opt(bc)).sc, j = W(cut).t.indexOf(tcut); n++;
      if (j < 0 || !((full[i] == null && s[j] == null) || Math.abs(full[i] - s[j]) < 1e-9)) bad(`${g.id} ${tf} bar ${i}: differs when later days are cut`); }
  }
}
const DIR = path.join(ROOT, 'public', 'btc-valuation'), J = JSON.parse(fs.readFileSync(path.join(DIR, 'gauges.json'), 'utf8'));
for (const g of Gm.G.list) { const x = J.gauges[g.id]; if (!x) { bad(g.id + ' missing'); continue; }
  for (const tf of ['1D', '1W']) { const r = x[tf]; if (r.score == null) { if (tf === '1D' || g.id !== 'STABLE.C') bad(`${g.id} ${tf}: no score`); continue; }
    if (!(r.score >= 0 && r.score <= 100) || r.zone !== C.zone(r.score, C.CFG.zones)) bad(`${g.id} ${tf}: bad score/zone`);
    if (Math.abs(r.signals.reduce((s, q) => s + q.used, 0) - 1) > 1e-3) bad(`${g.id} ${tf}: used weights do not sum to 1`);
    const f = path.join(DIR, 'gauges', g.id.replace(/[^A-Za-z0-9.]/g, '_') + '.json'), H = JSON.parse(fs.readFileSync(f, 'utf8'))[tf].hist;
    if (!H.length || H[H.length - 1][1] !== r.score) bad(`${g.id} ${tf}: history does not end at the latest score`); } }
if (!J.list.find(g => g.id === 'USDT.D+USDC.D' && g.invert)) bad('USDT.D+USDC.D not listed as inverted');
for (const tf of ['1D', '1W']) { const R = J.regime[tf]; if (!R || !R.name || !J.regimes.includes(R.name)) { bad(tf + ' regime missing'); continue; }
  for (const k of ['level_rows', 'level_recent']) { const lv = R.bt[k] || [], all = lv.find(r => r.label === 'All'), sum = lv.filter(r => r !== all).reduce((s, r) => s + r.n, 0);
    // n is the largest count over BTC / alts / ratio, whose histories differ by a few bars, so allow 2%
    if (!all || lv.length !== 4 || sum < all.n || sum > all.n * 1.02) bad(`${tf} ${k}: Risk 25 / 75 rows missing or not adding up`); }
  if (Gm.regimeName(R.risk, R.alts) !== R.name) bad(tf + ' regime name does not match its axes'); }
console.log(fail ? fail + ' check(s) failed' : `Market gauges OK: ${n} cut-off checks show no look-ahead; ${Object.keys(J.gauges).length} gauges; regime 1D ${J.regime['1D'].name}, 1W ${J.regime['1W'].name}.`);
process.exit(fail ? 1 : 0);
