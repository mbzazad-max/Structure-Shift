/* Cheap / expensive reading checks (run by the workflow after build/value.js; locally: node tests/value.js <market-data checkout>).
   1. The rule: label only near the 1-year lowest / highest price and with the weekly mood on the same side.
   2. value.json: lowest and highest prices recomputed here from the candle files, and the label follows from what is stored.
   3. No look-ahead: the replay of a shortened history gives the same past readings. */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..'), MD = process.argv[2] && path.resolve(process.argv[2]);
const V = require('../build/value.js'), CF = require('../build/cfgi.js'), DAY = 86400;
let fail = 0; const ok = (c, m) => { if (!c) { fail++; console.error('FAIL ' + m); } };
const L = (pos, z) => V.label(V.side({ pos }), z), N = V.CFG.near;
ok(L(0, 'Fear') === 'Cheap' && L(N, 'Extreme fear') === 'Cheap', 'near the lowest + fear = Cheap');
ok(L(100, 'Greed') === 'Expensive' && L(100 - N, 'Extreme greed') === 'Expensive', 'near the highest + greed = Expensive');
ok(L(5, 'Greed') === null && L(95, 'Fear') === null && L(5, 'Neutral') === null && L(N + 1, 'Fear') === null && L(99 - N, 'Greed') === null, 'no label otherwise');
const T = V.versus({ t: [0, 1], l: [8, 9], h: [12, 11] }, 2, 2, 7, null); ok(T.lo === 7 && T.above === 0 && T.pos === 0, 'a new low is the lowest');
const doc = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'btc-valuation', 'value.json'), 'utf8'));
for (const s of V.CFG.coins) { const X = doc.coins[s]; ok(X, s + ': missing'); if (!X) continue;
  for (const k of ['usd', 'btc']) { const x = X[k];
    ok(x.label === V.label(V.side(x.periods[doc.rule]), x.mood['1W'].zone), s + ' ' + k + ': label does not follow the rule');
    ok(x.structure && x.structure['1D'] && x.structure['1W'], s + ' ' + k + ': no structure'); }
  if (!MD) continue;
  const f = (p, tf) => V.readCsv(path.join(MD, 'data', 'binance', s + p + '_' + tf + '.csv'));
  const H1 = { usd: f('USDT', '1H'), btc: f('BTC', '1H') }, DD = { usd: f('USDT', '1D'), btc: f('BTC', '4H') };
  for (const k of ['usd', 'btc']) { const day = Math.floor(X[k].t / DAY) * DAY;
    for (const [p, n] of Object.entries(doc.periods)) { let lo = Infinity, hi = 0;
      for (const [Q, a, b] of [[DD[k], day - n * DAY, day], [H1[k], day, X[k].t + 1]]) Q.t.forEach((t, i) => { if (t >= a && t < b) { lo = Math.min(lo, Q.l[i]); hi = Math.max(hi, Q.h[i]); } });
      const v = X[k].periods[p]; ok(v && v.lo === lo && v.hi === hi, `${s} ${k} ${p}: ${v && v.lo} / ${v && v.hi} is not ${lo} / ${hi}`); } }
  const B = CF.extendDaily(null, f('BTC', '4H')), cut = 60, S = {}; for (const k of ['t', 'o', 'h', 'l', 'c', 'v']) S[k] = B[k].slice(0, -cut);
  const full = V.replay(B, V.moodBtc(CF.toWeek(B), '1W')), part = V.replay(S, V.moodBtc(CF.toWeek(S), '1W'));
  ok(part.length > 1000 && part.every((r, i) => JSON.stringify(r) === JSON.stringify(full[i])), s + ' btc: past readings change when later days are added (look-ahead)'); }
console.log(fail ? fail + ' check(s) failed' : `Value reading OK: ${V.CFG.coins.join(', ')}; rule, lowest and highest prices and no look-ahead checked.`);
process.exit(fail ? 1 : 0);
