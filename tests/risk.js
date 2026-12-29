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
const D = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'btc-valuation', 'risk.json'), 'utf8')), h = H.at(-1);
ok(D.t === h[0] && D.price === h[2] && near(D.risk, h[1], .001) && D.zone === R.zone(h[1]), 'risk.json is not the last closed day');
ok(D.hist.length === H.length && D.hist.every(r => r[1] >= 0 && r[1] <= 1), 'history incomplete or outside 0 to 1');
ok(D.levels.every((l, i) => !i || l[1] > D.levels[i - 1][1]), 'price levels do not rise');
console.log(fail ? fail + ' checks failed' : `BTC risk level: all checks passed (${D.risk} ${D.zone}, ${H.length} days)`); process.exit(fail ? 1 : 0);
