#!/usr/bin/env node
/* Cheap / expensive reading on the Structure tab, trial on the coins in config/valuation.json `value.coins` (ETH only).
   Owner, 22-23 Dec 2026: "decide how its cheap or expensive compared to last 6 month / 1yr & 2 yr", "when u say cheap the price
   has to be in fear zone & in greed zone when expensive", "build one for eth only in structure tab & see how it looks".
   usage: node build/value.js <market-data checkout>      (after build/valuation.js and build/cfgi.js; writes public/btc-valuation/value.json)

   Two sides, each judged on its own: `usd` = the coin in dollars, `btc` = the coin priced in BTC (Binance <coin>BTC candles).
     1 Value      how far the price is above the lowest and below the highest price (candle lows and highs) of the last 1 month,
                  6 months, 1 year and 2 years, today so far included. (Owner, 23 Dec 2026: "i don't want middle i want compared
                  with lowest because crypto is volatile & it can go back to lower any".)
                  `pos` = place between the two: 0 = at the lowest, 100 = at the highest.
     2 Mood       weekly Fear & Greed. usd: the coin's own 1W score on the Alt Fear & Greed tab. btc: the same signals, weights
                  and zones run on the coin/BTC candles (price, impulse, volatility and technical only: the others are USD or
                  market-wide series), because the tab has no score measured against BTC.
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
const CF = require('./cfgi.js'), { dirs } = require('./altfg.js');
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
function mood(H) { const x = H[H.length - 1], z = CF.zone(x[1], F.zones); let n = 0; for (let i = H.length - 1; i >= 0 && CF.zone(H[i][1], F.zones) === z; i--) n++;
  return { t: x[0], score: x[1], zone: z, streak: n, prev: H.length > 1 ? H[H.length - 2][1] : null }; }

// every past daily close: label, 1D structure, and what the price did next
function replay(D, W1) {
  const st = dirs(D, '1D'), out = []; let k = -1;
  for (let i = 0; i < D.c.length; i++) {
    const T = D.t[i] + DAY; while (k + 1 < W1.length && W1[k + 1][0] + WEEK <= T) k++;
    if (k < 0 || W1[k][1] == null || T - (W1[k][0] + WEEK) >= WEEK) continue;
    const v = versus(D, i + 1, CFG.periods[CFG.rule], D.c[i], null); if (!v) continue;
    const s = side(v); out.push({ i, t: D.t[i], side: s, label: label(s, CF.zone(W1[k][1], F.zones)), dir: st[i] });
  }
  return out;
}
function backtest(D, R) {
  const stat = (name, f) => { const X = R.filter(f), r = { name, days: X.length, spells: X.filter((x, j) => !j || x.i - X[j - 1].i > CFG.spell_gap).length, next: {} };
    for (const h of CFG.horizons) { const G = X.filter(x => x.i + h < D.c.length).map(x => (D.c[x.i + h] / D.c[x.i] - 1) * 100);
      r.next[h] = G.length ? { med: +median(G).toFixed(1), up: Math.round(G.filter(g => g > 0).length / G.length * 100), n: G.length } : null; }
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

function one(md, sym) {
  const f = (s, tf) => path.join(md, 'data', 'binance', s + '_' + tf + '.csv');
  const U = readCsv(f(sym + 'USDT', '1D')), B = CF.extendDaily(null, readCsv(f(sym + 'BTC', '4H')));
  const H = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'btc-valuation', 'cfgi', sym + '.json'), 'utf8'));
  const mk = (D, live, W1, D1) => { const V = {}, end = D.t.filter(t => t < Math.floor(live.t / DAY) * DAY).length;   // days closed before the live candle's day
    for (const [k, n] of Object.entries(CFG.periods)) V[k] = versus(D, end, n, live.c, live.day);
    const s = side(V[CFG.rule]), w = mood(W1); return { price: live.c, t: live.t, periods: V, side: s, mood: { '1W': w, '1D': mood(D1) }, label: label(s, w.zone), backtest: backtest(D, replay(D, W1)) }; };
  // the last closed 1H candle, and the low and high of its day so far
  const last = s => { const X = readCsv(f(s, '1H')), i = X.t.length - 1, d = Math.floor(X.t[i] / DAY) * DAY, I = X.t.map((t, j) => j).filter(j => X.t[j] >= d);
    return { t: X.t[i], c: X.c[i], day: { t: d, l: Math.min(...I.map(j => X.l[j])), h: Math.max(...I.map(j => X.h[j])) } }; };
  return { usd: Object.assign(mk(U, last(sym + 'USDT'), H['1W'].hist, H['1D'].hist), { structure: structure('data.json', sym, false) }),
    btc: Object.assign(mk(B, last(sym + 'BTC'), moodBtc(CF.toWeek(B), '1W'), moodBtc(B, '1D')), { structure: structure('btc-valuation/data.json', sym, true) }) };
}

module.exports = { versus, side, label, moodBtc, replay, readCsv, one, CFG };

if (require.main === module) {
  const MD = path.resolve(process.argv[2] || 'md'), OUT = path.join(ROOT, 'public', 'btc-valuation', 'value.json'), coins = {};
  let old = {}; try { old = JSON.parse(fs.readFileSync(OUT, 'utf8')).coins || {}; } catch (e) { /* first build */ }
  for (const s of CFG.coins) try { coins[s] = one(MD, s); } catch (e) { console.error('::warning::Value reading ' + s + ': ' + e.message + '; last good reading kept.'); if (old[s]) coins[s] = old[s]; }
  fs.writeFileSync(OUT, JSON.stringify({ about: 'Cheap / expensive reading, see build/value.js', periods: CFG.periods, rule: CFG.rule, near: CFG.near, zones: F.zones, horizons: CFG.horizons, coins }));
  for (const [s, x] of Object.entries(coins)) for (const k of ['usd', 'btc']) { const v = x[k]; console.log(`Value ${s} ${k}: ${v.side}, 1W F&G ${v.mood['1W'].score} ${v.mood['1W'].zone}, label ${v.label || 'none'}; ` +
    Object.entries(v.periods).map(([p, q]) => p + ' ' + (q ? '+' + q.above.toFixed(1) + '% from low, -' + q.below.toFixed(1) + '% from high, pos ' + q.pos.toFixed(0) : '-')).join(', ')); }
}
