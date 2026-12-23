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
const PAIRS = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'valuation.json'), 'utf8')).pairs.map(p => p.sym), BTC = MD && V.loadBtc(MD), eq = (a, b) => Math.abs(a / b - 1) < 1e-9;
let labelled = 0;
for (const s of PAIRS) { const X = doc.coins[s]; ok(X, s + ': missing'); if (!X) continue;
  for (const k of ['usd', 'btc']) { const x = X[k];
    ok(x.label === V.label(V.side(x.periods[doc.rule]), x.mood[x.mood_tf].zone), s + ' ' + k + ': label does not follow the rule');
    ok(x.mood_tf === (x.mood['1W'].score == null ? '1D' : '1W'), s + ' ' + k + ': wrong mood timeframe'); if (x.label) labelled++;
    for (const [p, v] of Object.entries(x.periods)) { ok(!!v === x.days >= doc.periods[p], s + ' ' + k + ' ' + p + ': reading without full history, or missing'); if (v) ok(v.lo <= x.price * (1 + 1e-9) && v.hi >= x.price * (1 - 1e-9) && v.lo > 0, s + ' ' + k + ' ' + p + ': price outside lowest / highest'); }
    ok(x.structure && x.structure['1D'], s + ' ' + k + ': no structure'); }
  if (!MD) continue;
  const f = (p, tf) => V.readCsv(path.join(MD, 'data', 'binance', s + p + '_' + tf + '.csv'));
  // Binance's own candles: the coin in dollars, and ETH against BTC
  const own = fs.existsSync(path.join(MD, 'data', 'binance', s + 'BTC_4H.csv')), H1 = { usd: f('USDT', '1H') }, DD = { usd: f('USDT', '1D') };
  if (own) { H1.btc = f('BTC', '1H'); DD.btc = f('BTC', '4H'); }
  // days before the Binance listing come from another exchange; they must stop where Binance starts
  const id = (V.CFG.older || {})[s], of = id && path.join(MD, 'data', 'tv', id + '_1D.csv');
  if (id && fs.existsSync(of)) { const O = V.readCsv(of), t0 = DD.usd.t[0], n = O.t.findIndex(t => t >= t0), M = {}, at = new Map(O.t.map((t, i) => [t, i]));
    const gap = DD.usd.t.map((t, i) => at.has(t) ? Math.abs(O.c[at.get(t)] / DD.usd.c[i] - 1) : 0); ok(Math.max(...gap) < 0.02, s + ': ' + id + ' closes differ from Binance by over 2%');
    ok(X.usd.older && X.usd.older.until === t0 && X.btc.older && X.usd.first === O.t[0], s + ': older prices not used, or not stated');
    for (const k of ['t', 'o', 'h', 'l', 'c', 'v']) M[k] = O[k].slice(0, n).concat(DD.usd[k]); DD.usd = M; }
  else ok(!X.usd.older, s + ': older prices stated but not there');
  for (const k of Object.keys(DD)) { const day = Math.floor(X[k].t / DAY) * DAY;
    for (const [p, n] of Object.entries(doc.periods)) { let lo = Infinity, hi = 0;
      for (const [Q, a, b] of [[DD[k], day - n * DAY, day], [H1[k], day, X[k].t + 1]]) Q.t.forEach((t, i) => { if (t >= a && t < b) { lo = Math.min(lo, Q.l[i]); hi = Math.max(hi, Q.h[i]); } });
      const v = X[k].periods[p]; if (!v) continue; ok(v && v.lo === lo && v.hi === hi, `${s} ${k} ${p}: ${v && v.lo} / ${v && v.hi} is not ${lo} / ${hi}`); } }
  ok(own || eq(X.btc.price, H1.usd.c.at(-1) / BTC['1H'].c[BTC['1H'].t.indexOf(H1.usd.t.at(-1))]), s + ': price against BTC is not coin / BTC');
  if (!['ETH', 'SOL', 'SHIB'].includes(s)) continue;
  const B = V.inBtc(MD, s, DD.usd, BTC), cut = 60, S = {}; for (const k of ['t', 'o', 'h', 'l', 'c', 'v']) S[k] = B[k].slice(0, -cut);
  const full = V.replay(B, V.moodBtc(CF.toWeek(B), '1W')), part = V.replay(S, V.moodBtc(CF.toWeek(S), '1W'));
  ok(part.length > 300 && part.every((r, i) => JSON.stringify(r) === JSON.stringify(full[i])), s + ' btc: past readings change when later days are added (look-ahead)'); }
ok(labelled > 0 || MD == null, 'no coin has any label');
console.log(fail ? fail + ' check(s) failed' : `Value reading OK: ${PAIRS.length} coins, ${labelled} labels; rule, lowest and highest prices and no look-ahead checked.`);
process.exit(fail ? 1 : 0);
