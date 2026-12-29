/* BTC risk level checks (run by the workflow after build/risk.js; locally: node tests/risk.js <market-data checkout>).
   1. The fitted line really has a share q of the points under it and no nearby line fits better.
   2. No look-ahead: a history cut short gives the same past readings.  3. The price at each level gives that level back.
   4. Known tops and lows still read as in the study (29 Dec 2026).  5. risk.json follows from the candles. */
'use strict';
const fs = require('fs'), path = require('path'), R = require('../build/risk.js');
let fail = 0; const ok = (c, m) => { if (!c) { fail++; console.error('FAIL ' + m); } }, near = (a, b, e) => Math.abs(a - b) <= e;
{ const x = [], y = []; let s = 7; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647; for (let i = 0; i < 600; i++) { x.push(6 + i / 200); y.push(2 * x[i] + rnd() * (3 - i / 300)); }
  const loss = ([a, b], q) => x.reduce((t, v, i) => { const d = y[i] - a - b * v; return t + (d > 0 ? q * d : (q - 1) * d); }, 0);
  for (const q of [.01, .99]) { const L = R.qline(x, y, q), under = x.filter((v, i) => y[i] < L[0] + L[1] * v - 1e-9).length / 600, l0 = loss(L, q);
    ok(near(under, q, .006), `line ${q}: ${under} of points under it`); for (const [da, db] of [[.02, 0], [-.02, 0], [-.15, .02], [.15, -.02]]) ok(loss([L[0] + da, L[1] + db], q) >= l0 - 1e-6, `line ${q}: a nearby line fits better`); } }
const X = R.load(path.resolve(process.argv[2])), { H, L } = R.score(X), at = d => { const t = Date.parse(d) / 1000, h = H.find(r => r[0] === t); return h ? h[1] : NaN; };
for (const cut of [400, 2000]) { const S = R.score(X.slice(0, X.length - cut)).H; ok(S.length === H.length - cut && S.every((r, i) => r[1] === H[i][1]), `look-ahead: readings change when the last ${cut} days are removed`); }
for (const l of [.1, .3, .5, .7, .9]) { const Y = X.slice(0, -1).concat([[X.at(-1)[0], R.priceAt(X, L, l)]]); ok(near(R.score(Y).H.at(-1)[1], l, 1e-6), `price at ${l} does not give ${l}`); }
for (const [d, v] of [['2015-01-14', 0], ['2017-12-16', 1], ['2018-12-15', .04], ['2021-04-13', .93], ['2022-11-21', .02], ['2025-10-06', .6]]) ok(near(at(d), v, .01), `${d}: ${at(d)}, the study had ${v}`);
// Short term: no look-ahead, the signs follow their rules, and the study's 44 signs up to 28 Dec 2026 are unchanged
const T = R.short(X), K = R.CFG.short, day = i => new Date(X[i][0] * 1000).toISOString().slice(0, 10), key = (Q, n) => JSON.stringify(Q.signs.filter(s => s[0] < n));
for (const cut of [250, 1500]) { const n = X.length - cut, Q = R.short(X.slice(0, n)); ok(key(Q, n) === key(T, n) && Q.S.every((v, i) => v === T.S[i]) && Q.bull.every((v, i) => v === T.bull[i]), `short term: readings or signs change when the last ${cut} days are removed`); }
for (const [i, g] of T.signs) { ok(T.bull[i] === (g === 'bull'), `short term: ${g} sign on ${day(i)} in the other market`);
  if (g === 'bull') ok(T.S[i] < K.low, `short term: bull sign on ${day(i)} is not Low`); else ok(X[i][1] >= Math.min(...X.slice(i - K.low_days + 1, i + 1).map(r => r[1])) * (1 + K.bounce) - 1e-9, `short term: bear sign on ${day(i)} is under 10% off the low`); }
const old = T.signs.filter(s => day(s[0]) <= '2026-12-28'); ok(old.length === 44 && old.filter(s => s[1] === 'bull').length === 20 && day(old[43][0]) === '2026-12-07', `short term: ${old.length} signs to 28 Dec 2026, the study had 44`);
const D = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'btc-valuation', 'risk.json'), 'utf8')), h = H.at(-1);
ok(D.t === h[0] && D.price === h[2] && near(D.risk, h[1], .001) && D.zone === R.zone(h[1]), 'risk.json is not the last closed day');
ok(D.hist.length === H.length && D.hist.every(r => r[1] >= 0 && r[1] <= 1), 'history incomplete or outside 0 to 1');
ok(D.levels.every((l, i) => !i || l[1] > D.levels[i - 1][1]), 'price levels do not rise');
ok(D.short.hist.at(-1)[0] === D.t && D.short.signs.length === T.signs.length && D.hist.length > D.short.hist.length, 'risk.json: short term incomplete');
console.log(fail ? fail + ' checks failed' : `BTC risk level: all checks passed (${D.risk} ${D.zone}, ${H.length} days)`); process.exit(fail ? 1 : 0);
