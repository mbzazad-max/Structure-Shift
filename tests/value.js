/* Cheap / expensive reading checks (run by the workflow after build/value.js; locally: node tests/value.js <market-data checkout>).
   1. The rule: label only when 6M and 1Y agree and the weekly mood is on the same side.
   2. value.json: typical prices recomputed here from the candle files, and the label follows from what is stored.
   3. No look-ahead: the replay of a shortened history gives the same past readings. */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..'), MD = process.argv[2] && path.resolve(process.argv[2]);
const V = require('../build/value.js'), CF = require('../build/cfgi.js'), DAY = 86400;
let fail = 0; const ok = (c, m) => { if (!c) { fail++; console.error('FAIL ' + m); } };
const P = (a, b) => ({ '6M': { pct: a }, '1Y': { pct: b } }), L = (a, b, z) => V.label(V.side(P(a, b), ['6M', '1Y']), z);
ok(L(-5, -9, 'Fear') === 'Cheap' && L(-5, -9, 'Extreme fear') === 'Cheap', 'below typical + fear = Cheap');
ok(L(5, 9, 'Greed') === 'Expensive' && L(5, 9, 'Extreme greed') === 'Expensive', 'above typical + greed = Expensive');
ok(L(-5, -9, 'Greed') === null && L(5, 9, 'Fear') === null && L(-5, -9, 'Neutral') === null && L(-5, 9, 'Fear') === null, 'no label when they disagree');
const doc = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'btc-valuation', 'value.json'), 'utf8'));
for (const s of V.CFG.coins) { const X = doc.coins[s]; ok(X, s + ': missing'); if (!X) continue;
  for (const k of ['usd', 'btc']) { const x = X[k];
    ok(x.label === V.label(V.side(x.periods, doc.agree), x.mood['1W'].zone), s + ' ' + k + ': label does not follow the rule');
    ok(x.structure && x.structure['1D'] && x.structure['1W'], s + ' ' + k + ': no structure'); }
  if (!MD) continue;
  const f = (p, tf) => V.readCsv(path.join(MD, 'data', 'binance', s + p + '_' + tf + '.csv'));
  const U = f('USDT', '1D'), day = Math.floor(X.usd.t / DAY) * DAY;
  for (const [p, n] of Object.entries(doc.periods)) { const c = U.c.filter((_, i) => U.t[i] < day).slice(-n).sort((a, b) => a - b), m = (c[(n - 1) >> 1] + c[n >> 1]) / 2;
    ok(c.length === n && Math.abs(X.usd.periods[p].typical / m - 1) < 1e-9, s + ' usd ' + p + ': typical ' + X.usd.periods[p].typical + ' is not ' + m); }
  const B = CF.extendDaily(null, f('BTC', '4H')), cut = 60, S = {}; for (const k of ['t', 'o', 'h', 'l', 'c', 'v']) S[k] = B[k].slice(0, -cut);
  const full = V.replay(B, V.moodBtc(CF.toWeek(B), '1W')), part = V.replay(S, V.moodBtc(CF.toWeek(S), '1W'));
  ok(part.length > 1000 && part.every((r, i) => JSON.stringify(r) === JSON.stringify(full[i])), s + ' btc: past readings change when later days are added (look-ahead)'); }
console.log(fail ? fail + ' check(s) failed' : `Value reading OK: ${V.CFG.coins.join(', ')}; rule, typical prices and no look-ahead checked.`);
process.exit(fail ? 1 : 0);
