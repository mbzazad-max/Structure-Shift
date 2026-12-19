/* Alt Fear & Greed checks (workflow, after build/altfg.js; locally: node tests/altfg.js <market-data checkout>).
   1. The per-bar structure walk in build/altfg.js ends in the same direction as public/ms.js structure(), on the full series
      and on 10 random truncations per pair (no look-ahead), for 4H and 1D.
   2. fg.json: board and per-coin scores 0-100 with the right zone, weights sum to 1, history oldest first with every part in 0-100. */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..'), MD = process.argv[2] && path.resolve(process.argv[2]);
const A = require(path.join(ROOT, 'build', 'altfg.js')), MS = require(path.join(ROOT, 'public', 'ms.js'));
const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'valuation.json'), 'utf8')), F = CFG.altfg;
let fail = 0, n = 0; const bad = m => { fail++; console.error('FAIL ' + m); };
if (MD) for (const tf of ['4H', '1D']) { const btc = A.readCsv(MD, CFG.btc + '/' + tf);
  for (const p of CFG.pairs) { const R = A.ratio(btc, A.readCsv(MD, p.coin + '/' + tf), CFG.estimator.w); if (!R || R.c.length < 60) continue;
    const d = A.dirs(R, tf); n++; if (d[d.length - 1] !== MS.structure(R, tf).dir) bad(p.sym + ' ' + tf + ': walk end differs from MS.structure');
    for (let k = 0; k < 10; k++) { const i = 40 + Math.floor((R.c.length - 41) * (k + 0.5) / 10), s = {}; for (const f of 'tohlcv') s[f] = R[f].slice(0, i + 1);
      n++; if (MS.structure(s, tf).dir !== d[i]) bad(p.sym + ' ' + tf + ' bar ' + i + ': walk differs from MS.structure on the truncated series'); } } }
const G = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'btc-valuation', 'fg.json'), 'utf8'));
const wsum = F.w.valuation + F.w.breadth + F.w.speed; if (Math.abs(wsum - 1) > 1e-9) bad('weights sum to ' + wsum);
if (!(G.now.score >= 0 && G.now.score <= 100) || G.now.zone !== A.zone(G.now.score, F.cut)) bad('now: bad score/zone');
let prev = 0; for (const h of G.hist) { if (h[0] <= prev) bad('history not oldest first at ' + h[0]); prev = h[0];
  for (const k of [1, 2, 3, 4]) if (!(h[k] >= 0 && h[k] <= 100)) { bad('history part out of 0-100 at ' + h[0]); break; } }
if (G.hist.length < 365) bad('history shorter than a year');
for (const c of G.coins || []) { const want = Math.max(0, Math.min(100, 50 - 50 * c.z / 3));
  if (!(c.score >= 0 && c.score <= 100) || Math.abs(c.score - want) > 0.2 || c.zone !== A.coinZone(c.z) || !(c.fair > 0)) bad(c.sym + ': per-coin score/zone/fair value wrong'); }
if (!G.coins || G.coins.length < CFG.pairs.length - 3) bad('per-coin scores missing for more than 3 pairs');
console.log(fail ? fail + ' check(s) failed' : `Alt F&G OK: ${n} structure walks match the engine, ${G.hist.length} days, now ${G.now.score} ${G.now.zone}.`);
process.exit(fail ? 1 : 0);
