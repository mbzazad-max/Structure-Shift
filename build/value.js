#!/usr/bin/env node
/* Cheap / expensive reading on the Structure tab, for every pair in config/valuation.json (ETH trial first, all coins since 23 Dec 2026).
   Owner, 22-23 Dec 2026: "decide how its cheap or expensive compared to last 6 month / 1yr & 2 yr", "when u say cheap the price
   has to be in fear zone & in greed zone when expensive", "build one for eth only in structure tab & see how it looks", then "happy, u can build for the rest of the assets".
   usage: node build/value.js <market-data checkout>      (after build/valuation.js and build/cfgi.js; writes public/btc-valuation/value.json)

   Two sides, each judged on its own: `usd` = the coin in dollars, `btc` = the coin priced in BTC. ETH uses Binance's own
   ETHBTC candles; the others are <coin>USDT / BTCUSDT candle by candle (4H, 1D before 4H starts), closes exact, lows and highs
   estimated (config `estimator`). Checked on ETH: the place in the 1-year range is within 0.4 points of the real pair (median).
     1 Value      how far the price is above the lowest and below the highest price (candle lows and highs) of the last 6 months,
                  1, 2, 3 and 4 years, today so far included (owner, 23 Dec 2026: "6 month/1yr/2/yr/3 yr/4 yr", "for crypto 1 month
                  is nothing"). A period the coin's prices do not fully cover is left empty. Days before Binance listed a coin come from
                  another exchange where Market-Data has it (config `older`); they count for the periods only, not for mood or backtest. (Owner, 23 Dec 2026: "i don't want middle i want compared
                  with lowest because crypto is volatile & it can go back to lower any".)
                  `pos` = place between the two: 0 = at the lowest, 100 = at the highest.
     2 Mood       weekly Fear & Greed. usd: the coin's own 1W score on the Alt Fear & Greed tab. btc: the same signals, weights
                  and zones run on the coin/BTC candles (price, impulse, volatility and technical only: the others are USD or
                  market-wide series), because the tab has no score measured against BTC.
                  A coin too new for a weekly score uses its daily score instead (`mood_tf` says which); under a year of candles = no label.
     3 Structure  1D and 1W structure from the boards' own data.json files, seen from the coin's side (BTC/coin bearish = the coin is
                  bullish vs BTC). Shown next to the label, not part of it.
     4 Label      Cheap = in the bottom `near` % of the `rule` period's lowest-to-highest range AND mood in a fear zone; Expensive = in
                  the top `near` % AND greed; otherwise no label. The daily score is passed on for information.
                  Why a share of the range and not a fixed "% above the lowest": ETH in dollars is usually 90% above its 1-year low,
                  ETH/BTC only 40%, so one fixed % cannot fit both. A quarter is a round number, not the best-scoring one.
   The live price is the last closed 1H candle; F&G uses closed days and weeks only. The backtest replays the same rule at every
   past daily close (mood = the last week closed by then) and is recomputed on every build. */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const CF = require('./cfgi.js'), { dirs, ratio } = require('./altfg.js');
const VCFG = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'valuation.json'), 'utf8')), CFG = VCFG.value, F = VCFG.cfgi;
const DAY = 86400, WEEK = 7 * DAY;

function readCsv(f) { const B = { t: [], o: [], h: [], l: [], c: [], v: [] };
  fs.readFileSync(f, 'utf8').trim().split('\n').slice(1).forEach(l => { const r = l.split(',').map(Number); if (r.length < 6 || r.some(x => !isFinite(x))) return;
    ['t', 'o', 'h', 'l', 'c', 'v'].forEach((k, i) => B[k].push(r[i])); });
  return B; }
const median = a => { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// price `p` against the lowest low and highest high of candles end-n .. end-1, plus `now` = the live day so far (or null); null without full history
function versus(D, end, n, p, now) { if (end < n) return null; let lo = p, hi = p, tl = null, th = null;
  const see = (l, h, t) => { if (l <= lo) { lo = l; tl = t; } if (h >= hi) { hi = h; th = t; } };
  for (let i = end - n; i < end; i++) see(D.l[i], D.h[i], D.t[i]);
  if (now) see(now.l, now.h, now.t);
  return { lo, lo_t: tl, hi, hi_t: th, above: (p / lo - 1) * 100, below: (1 - p / hi) * 100, pos: hi > lo ? (p - lo) / (hi - lo) * 100 : 50 }; }
const side = v => !v ? null : v.pos <= CFG.near ? 'low' : v.pos >= 100 - CFG.near ? 'high' : 'middle';
const isFear = z => z === 'Fear' || z === 'Extreme fear', isGreed = z => z === 'Greed' || z === 'Extreme greed';
const label = (s, zone) => s === 'low' && isFear(zone) ? 'Cheap' : s === 'high' && isGreed(zone) ? 'Expensive' : null;

// F&G of the coin/BTC candles: cfgi's own signals and combine(), with the USD-only and market-wide signals left empty
function moodBtc(B, tf) { const X = Object.assign({}, B, { v: B.c.map(() => 0) }), S = CF.signals(X, F.tf[tf], {}); S.volume = S.volume.map(() => null);
  return B.t.map((t, i) => { const v = CF.combine(S, F.weights, i); return [t, v == null ? null : Math.round(v * 10) / 10]; }); }

// reading at the last score of a [time, score] history
function mood(H) { if (!H.length) return { t: null, score: null, zone: null, streak: 0, prev: null }; const x = H[H.length - 1], z = CF.zone(x[1], F.zones); let n = 0; for (let i = H.length - 1; i >= 0 && CF.zone(H[i][1], F.zones) === z; i--) n++;
  return { t: x[0], score: x[1], zone: z, streak: n, prev: H.length > 1 ? H[H.length - 2][1] : null }; }

// every past daily close: label, 1D structure, and what the price did next
// W1 = the mood history the label uses, `per` = seconds each of its bars lasts
function replay(D, W1, per = WEEK) {
  const st = dirs(D, '1D'), out = []; let k = -1;
  for (let i = 0; i < D.c.length; i++) {
    const T = D.t[i] + DAY; while (k + 1 < W1.length && W1[k + 1][0] + per <= T) k++;
    if (k < 0 || W1[k][1] == null || T - (W1[k][0] + per) >= per) continue;
    const v = versus(D, i + 1, CFG.periods[CFG.rule], D.c[i], null); if (!v) continue;
    const s = side(v); out.push({ i, t: D.t[i], side: s, label: label(s, CF.zone(W1[k][1], F.zones)), dir: st[i] });
  }
  return out;
}
function backtest(D, R) {
  if (!R.length) return null;
  const stat = (name, f) => { const X = R.filter(f), r = { name, spells: X.filter((x, j) => !j || x.i - X[j - 1].i > CFG.spell_gap).length, next: {} };
    for (const h of CFG.horizons) { const G = X.filter(x => x.i + h < D.c.length).map(x => (D.c[x.i + h] / D.c[x.i] - 1) * 100);
      r.next[h] = G.length ? { med: +median(G).toFixed(1) } : null; }
    return r; };
  const cut = Date.parse(CFG.split) / 1000;
  const rows = f => [stat('Cheap', x => x.label === 'Cheap' && f(x)), stat('Cheap, 1D bullish', x => x.label === 'Cheap' && x.dir > 0 && f(x)),
    stat('Near lowest, no fear', x => x.side === 'low' && !x.label && f(x)), stat('Expensive', x => x.label === 'Expensive' && f(x)),
    stat('Expensive, 1D bearish', x => x.label === 'Expensive' && x.dir < 0 && f(x)), stat('Near highest, no greed', x => x.side === 'high' && !x.label && f(x)), stat('All days', f)];
  return { from: R[0].t, split: cut, rows: rows(() => true), before: rows(x => x.t < cut), since: rows(x => x.t >= cut) };
}

// structure of the coin on 1D and 1W, with the close that flips it; inv = the board holds BTC/coin, so direction and level turn over
function structure(file, sym, inv) { let c = null; try { c = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', file), 'utf8')).coins[sym]; } catch (e) { return null; } if (!c) return null;
  const o = {}, sw = { Bullish: 'Bearish', Bearish: 'Bullish' }, d = s => inv && sw[s] ? sw[s] : s;
  for (const tf of ['1D', '1W']) { const x = c.tf[tf]; if (!x) continue; const h = x.shift;
    o[tf] = { dir: d(x.structure), flip: h ? { to: d(h.to), side: inv ? (h.side === 'above' ? 'below' : 'above') : h.side, level: inv ? 1 / h.level : h.level } : null }; }
  return o; }

// every coin's past days with both readings, put together: what each combination was followed by, in dollars and against BTC
const COMBOS = [['Cheap in both', x => x.u === 'Cheap' && x.b === 'Cheap'], ['Cheap in both, 1D bullish in $', x => x.u === 'Cheap' && x.b === 'Cheap' && x.dir > 0],
  ['Cheap in $ only', x => x.u === 'Cheap' && x.b !== 'Cheap'], ['Cheap vs BTC only', x => x.b === 'Cheap' && x.u !== 'Cheap'],
  ['Expensive in both', x => x.u === 'Expensive' && x.b === 'Expensive'], ['Expensive in one', x => (x.u === 'Expensive') !== (x.b === 'Expensive')], ['All days', () => true]];
function pooled(P) { const cut = Date.parse(CFG.split) / 1000, h = CFG.horizons[CFG.horizons.length - 1], m = a => a.length ? +median(a).toFixed(1) : null;
  return { coins: new Set(P.map(x => x.sym)).size, split: cut, h, rows: COMBOS.map(([name, f]) => { const X = P.filter(f), last = {}; let spells = 0;
    for (const x of X) { if (last[x.sym] == null || x.i - last[x.sym] > CFG.spell_gap) spells++; last[x.sym] = x.i; }
    const g = (k, t) => m(X.filter(x => x[k] != null && (t == null || (t ? x.t >= cut : x.t < cut))).map(x => x[k]));
    return { name, spells, coins: new Set(X.map(x => x.sym)).size, usd: [g('fu'), g('fu', 0), g('fu', 1)], btc: [g('fb'), g('fb', 0), g('fb', 1)] }; }) }; }

const file = (md, s, tf) => path.join(md, 'data', 'binance', s + '_' + tf + '.csv');
// coin/BTC candles: Binance's own pair where Market-Data has it, else coin / BTC; days take their low and high from 4H where there is any
function inBtc(md, sym, U, BTC) {
  if (fs.existsSync(file(md, sym + 'BTC', '4H'))) return CF.extendDaily(null, readCsv(file(md, sym + 'BTC', '4H')));
  const W = VCFG.estimator.w, D = ratio(U, BTC['1D'], W), f4 = file(md, sym + 'USDT', '4H'), H = fs.existsSync(f4) ? CF.extendDaily(null, ratio(readCsv(f4), BTC['4H'], W)) : null;
  if (H) { const at = new Map(D.t.map((t, i) => [t, i])); H.t.forEach((t, j) => { const i = at.get(t); if (i == null) return; D.l[i] = Math.min(H.l[j], D.o[i], D.c[i]); D.h[i] = Math.max(H.h[j], D.o[i], D.c[i]); }); }
  return D; }
// the last closed 1H candle, and the low and high of its day so far
function live(X) { const i = X.t.length - 1, d = Math.floor(X.t[i] / DAY) * DAY, I = X.t.map((t, j) => j).filter(j => X.t[j] >= d);
  return { t: X.t[i], c: X.c[i], day: { t: d, l: Math.min(...I.map(j => X.l[j])), h: Math.max(...I.map(j => X.h[j])) } }; }
// the coin's daily candles with the days before its Binance listing put in front, from another exchange; { D, from } (from = null: Binance only)
// a day that exchange has no candle for (RENDER's rename, 16-25 Jul 2024) stays at the last close, so it cannot set a low or high
function older(md, sym, U) { const id = (CFG.older || {})[sym], f = id && path.join(md, 'data', 'tv', id + '_1D.csv'); if (!f || !fs.existsSync(f)) return { D: U, from: null };
  const X = readCsv(f), at = new Map(X.t.map((t, i) => [t, i])), D = { t: [], o: [], h: [], l: [], c: [], v: [] }; let c = null;
  for (let t = X.t[0]; t < U.t[0]; t += DAY) { const i = at.get(t), r = i == null ? [t, c, c, c, c, 0] : [t, X.o[i], X.h[i], X.l[i], X.c[i], X.v[i]]; c = r[4]; ['t', 'o', 'h', 'l', 'c', 'v'].forEach((k, j) => D[k].push(r[j])); }
  if (!D.t.length) return { D: U, from: null };
  for (const k of Object.keys(D)) D[k] = D[k].concat(U[k]); return { D, from: { ex: id.split('_')[0], until: U.t[0] } }; }
// B with the days of D (dollars, longer) before B starts put in front, priced in BTC
function olderBtc(B, D, BTC, from) { if (!from) return B; const R = ratio(D, BTC['1D'], VCFG.estimator.w), n = R.t.findIndex(t => t >= B.t[0]), o = {};
  for (const k of ['t', 'o', 'h', 'l', 'c', 'v']) o[k] = (R[k] || R.c.map(() => 0)).slice(0, n).concat(B[k] || []); return o; }
const loadBtc = md => Object.fromEntries(['1H', '4H', '1D'].map(tf => [tf, readCsv(file(md, 'BTCUSDT', tf))]));

// one coin: { usd, btc } for the page, and its past days for the pooled record
function one(md, sym, BTC) {
  const U = readCsv(file(md, sym + 'USDT', '1D')), B = inBtc(md, sym, U, BTC), U1 = readCsv(file(md, sym + 'USDT', '1H'));
  const real = file(md, sym + 'BTC', '1H'), B1 = fs.existsSync(real) ? readCsv(real) : ratio(U1, BTC['1H'], VCFG.estimator.w);
  let H = { '1W': { hist: [] }, '1D': { hist: [] } }; const hf = path.join(ROOT, 'public', 'btc-valuation', 'cfgi', sym + '.json'); if (fs.existsSync(hf)) H = JSON.parse(fs.readFileSync(hf, 'utf8'));
  const old = older(md, sym, U), BL = olderBtc(B, old.D, BTC, old.from);
  const mk = (D, now, W1, D1, st, P) => { const V = {}, end = P.t.filter(t => t < now.day.t).length;   // days closed before the live candle's day
    for (const [k, n] of Object.entries(CFG.periods)) V[k] = versus(P, end, n, now.c, now.day);
    const m = { '1W': mood(W1), '1D': mood(D1) }, tf = m['1W'].score == null ? '1D' : '1W', s = side(V[CFG.rule]), R = tf === '1W' ? replay(D, W1) : replay(D, D1, DAY);
    return { x: { price: now.c, t: now.t, days: end, first: P.t[0], older: old.from, periods: V, side: s, mood: m, mood_tf: tf, label: label(s, m[tf].zone), structure: st, backtest: backtest(D, R) }, R, D }; };
  const u = mk(U, live(U1), H['1W'].hist, H['1D'].hist, structure('data.json', sym, false), old.D);
  const b = mk(B, live(B1), moodBtc(CF.toWeek(B), '1W'), moodBtc(B, '1D'), structure('btc-valuation/data.json', sym, true), BL);
  const past = [], h = CFG.horizons[CFG.horizons.length - 1], bt = new Map(b.R.map(r => [r.t, r])), fw = (D, i) => i + h < D.c.length ? (D.c[i + h] / D.c[i] - 1) * 100 : null;
  if (u.x.mood_tf === '1W' && b.x.mood_tf === '1W') for (const r of u.R) { const q = bt.get(r.t); if (q) past.push({ sym, i: r.i, t: r.t, u: r.label, b: q.label, dir: r.dir, fu: fw(U, r.i), fb: fw(B, q.i) }); }
  return { usd: u.x, btc: b.x, past };
}

module.exports = { versus, side, label, moodBtc, replay, readCsv, one, inBtc, loadBtc, older, CFG };

if (require.main === module) {
  const MD = path.resolve(process.argv[2] || 'md'), OUT = path.join(ROOT, 'public', 'btc-valuation', 'value.json'), coins = {};
  let prev = {}; try { prev = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (e) { /* first build */ }
  const old = prev.coins || {}, BTC = loadBtc(MD), past = [], events = [];
  for (const { sym: s } of VCFG.pairs) try { const { usd, btc, past: p } = one(MD, s, BTC); coins[s] = { usd, btc }; for (const x of p) past.push(x);
    if (old[s]) for (const k of ['usd', 'btc']) if (old[s][k].label !== coins[s][k].label) events.push({ t: coins[s][k].t + 3600, sym: s, tf: k === 'usd' ? '$' : 'BTC', type: 'label', from: old[s][k].label, to: coins[s][k].label });
  } catch (e) { console.error('::warning::Value reading ' + s + ': ' + e.message + '; last good reading kept.'); if (old[s]) coins[s] = old[s]; }
  fs.writeFileSync(OUT, JSON.stringify({ about: 'Cheap / expensive reading, see build/value.js', periods: CFG.periods, rule: CFG.rule, near: CFG.near, zones: F.zones, horizons: CFG.horizons,
    pooled: past.length ? pooled(past) : prev.pooled || null, coins, events: events.concat(prev.events || []).slice(0, 200) }));
  for (const [s, x] of Object.entries(coins)) for (const k of ['usd', 'btc']) { const v = x[k]; console.log(`Value ${s} ${k}: ${v.side}, ${v.mood_tf} F&G ${v.mood[v.mood_tf].score} ${v.mood[v.mood_tf].zone}, label ${v.label || 'none'}; ` +
    ['1Y'].map(p => v.periods[p]).map(q => q ? '+' + q.above.toFixed(1) + '% from 1Y low, pos ' + q.pos.toFixed(0) : 'under a year of candles')); }
}
