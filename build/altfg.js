#!/usr/bin/env node
/* Alt Fear & Greed vs BTC (owner request 19 Dec 2026: "build it then use same dashboard but new tab").
   usage: node build/altfg.js <market-data checkout>      (writes public/btc-valuation/fg.json)
   Also a module: require('./altfg.js').history(md) gives the daily series the backtest uses.

   One 0-100 score for the whole BTC Valuation board: how greedy alts are AGAINST BTC (not in USD).
   Low = alts cheap and weak vs BTC (fear in alts); high = alts expensive and running vs BTC (greed in alts).
   Three parts, each 0-100, weights and cut-offs from config/valuation.json `altfg` (fitted by the 19 Dec 2026 backtest,
   claude/mstruct/alt_fg_vs_btc_backtest.md):
     Valuation  = average over pairs of (100 - BTC Valuation score) / 2   (all Expensive = 100, all Cheap = 0)
     Breadth    = % of pairs whose BTC/coin daily close is BELOW its 50-day SMA (coin above its 50D vs BTC)
     Speed      = median 7-day coin/BTC change, ranked 0-100 against its own trailing 2 years (no look-ahead)
   History is rebuilt every day from closed candles: structure per timeframe is walked bar by bar (the engine's own
   close-based BOS / CHoCH walk, public/ms.js structure(), copied below with a per-bar record), so each past day only
   sees candles closed by that day. 1H and 2H exist only for the last ~90 days in Market-Data, so history uses
   4H, 8H, 12H, 1D and 1W (weights re-scaled); the newest point uses the live board's own scores (all 7 timeframes).
   Market mood next to it: CoinMarketCap Fear & Greed (Market-Data history/cmc_global.csv, since 13 Nov 2026) and the
   alternative.me Crypto Fear & Greed (history/altme_fng.csv, since Feb 2018) for the long chart and the backtest. */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const MS = require(path.join(ROOT, 'public', 'ms.js'));
const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'valuation.json'), 'utf8'));
const DAY = 86400;
const PIV = { '1H': 5, '2H': 5, '4H': 5, '8H': 4, '12H': 3, '1D': 3, '1W': 2 };
const PER = { '1H': 3600, '2H': 7200, '4H': 14400, '8H': 28800, '12H': 43200, '1D': DAY, '1W': 7 * DAY };

function readCsv(md, sid) {
  const [source, symbol, tf] = sid.split('/');
  const f = path.join(md, 'data', source, `${symbol}_${tf}.csv`);
  if (!fs.existsSync(f)) return null;
  const B = { t: [], o: [], h: [], l: [], c: [], v: [] };
  const lines = fs.readFileSync(f, 'utf8').split('\n');
  for (let i = 1; i < lines.length; i++) {
    const r = lines[i].split(',');
    if (r.length < 6) continue;
    B.t.push(+r[0]); B.o.push(+r[1]); B.h.push(+r[2]); B.l.push(+r[3]); B.c.push(+r[4]); B.v.push(+r[5] || 0);
  }
  return B.t.length ? B : null;
}
// Same BTC/coin candle as build/valuation.js (exact open/close, estimated intrabar high/low, w from config)
function ratio(A, X, W) {
  if (!A || !X) return null;
  const m = new Map(); X.t.forEach((t, i) => m.set(t, i));
  const o = { t: [], o: [], h: [], l: [], c: [], v: [] };
  A.t.forEach((t, i) => {
    const j = m.get(t); if (j == null || !(X.o[j] > 0) || !(X.c[j] > 0) || !(X.h[j] > 0) || !(X.l[j] > 0)) return;
    const op = A.o[i] / X.o[j], cl = A.c[i] / X.c[j];
    const h = Math.pow(A.h[i] / X.h[j], 1 - W) * Math.pow(A.h[i] / X.l[j], W);
    const l = Math.pow(A.l[i] / X.l[j], 1 - W) * Math.pow(A.l[i] / X.h[j], W);
    o.t.push(t); o.o.push(op); o.c.push(cl); o.h.push(Math.max(op, cl, h)); o.l.push(Math.min(op, cl, l)); o.v.push(0);
  });
  return o.t.length ? o : null;
}
// public/ms.js structure() walk, unchanged, plus dirs[i] = structure direction after bar i closes (no look-ahead:
// a pivot is used only from its confirmation bar). tests/altfg.js checks the last dir equals MS.structure().dir.
function dirs(B, tf) {
  const n = PIV[tf], P = MS.piv(B, n), L = B.c.length, byConf = {}; P.forEach(p => { (byConf[p.conf] = byConf[p.conf] || []).push(p); });
  let dir = 0, sh = null, sl = null, shBroken = true, slBroken = true, prot = null, legStart = 0;
  const out = new Int8Array(L);
  const maxIdx = (a, s, e) => { let k = s; for (let i = s; i <= e; i++) if (a[i] > a[k]) k = i; return k; };
  const minIdx = (a, s, e) => { let k = s; for (let i = s; i <= e; i++) if (a[i] < a[k]) k = i; return k; };
  for (let i = 0; i < L; i++) {
    (byConf[i] || []).forEach(p => { if (p.type === 'H') { sh = p; shBroken = false; } else { sl = p; slBroken = false; } });
    const c = B.c[i];
    if (dir > 0 && prot && c < prot.p) { const hi = maxIdx(B.h, legStart, i); dir = -1; prot = { p: B.h[hi], i: hi }; legStart = i; slBroken = true; }
    else if (dir < 0 && prot && c > prot.p) { const lo = minIdx(B.l, legStart, i); dir = 1; prot = { p: B.l[lo], i: lo }; legStart = i; shBroken = true; }
    else if (sh && !shBroken && c > sh.p && dir >= 0) { const lo = minIdx(B.l, sh.i, i); dir = 1; prot = { p: B.l[lo], i: lo }; legStart = i; shBroken = true; }
    else if (sl && !slBroken && c < sl.p && dir <= 0) { const hi = maxIdx(B.h, sl.i, i); dir = -1; prot = { p: B.h[hi], i: hi }; legStart = i; slBroken = true; }
    out[i] = dir;
  }
  return out;
}
// Wilder RSI and ATR on BTC/coin daily candles (info tags on the per-coin table; tested 19 Dec 2026, not in the score)
function rsi(c, n) { const o = new Array(c.length).fill(null); let g = 0, l = 0;
  for (let i = 1; i < c.length; i++) { const d = c[i] - c[i - 1], up = Math.max(d, 0), dn = Math.max(-d, 0);
    if (i <= n) { g += up; l += dn; if (i === n) { g /= n; l /= n; o[i] = 100 - 100 / (1 + g / (l || 1e-12)); } }
    else { g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; o[i] = 100 - 100 / (1 + g / (l || 1e-12)); } }
  return o; }
function atrSeries(B, n) { const o = new Array(B.c.length).fill(null); let a = 0;
  for (let i = 1; i < B.c.length; i++) { const tr = Math.max(B.h[i] - B.l[i], Math.abs(B.h[i] - B.c[i - 1]), Math.abs(B.l[i] - B.c[i - 1]));
    if (i < n) { a += tr; continue; } a = i === n ? (a + tr) / n : (a * (n - 1) + tr) / n; o[i] = a; }
  return o; }
// value of a per-bar series at day close T: last bar whose close (t + period) <= T
function atClose(t, per, vals, T, k0) { let k = k0; while (k + 1 < t.length && t[k + 1] + per <= T) k++; return k; }

// Daily history: for every UTC day close, per pair: valuation score, below-50D flag, 7D coin/BTC change.
function history(md, opts) {
  opts = opts || {};
  const W = CFG.estimator.w, WT = CFG.weights, tfsHist = opts.tfs || ['4H', '8H', '12H', '1D', '1W'];
  const BTC = {}; for (const tf of CFG.tfs) BTC[tf] = readCsv(md, CFG.btc + '/' + tf);
  const pairs = {};
  for (const p of CFG.pairs) {
    const R4 = ratio(BTC['4H'], readCsv(md, p.coin + '/4H'), W), RD = ratio(BTC['1D'], readCsv(md, p.coin + '/1D'), W);
    if (!R4 || !RD || RD.c.length < 60) continue;
    const R1 = ratio(BTC['1H'], readCsv(md, p.coin + '/1H'), W);
    const TB = { '4H': R4, '8H': MS.to8H(R4), '12H': MS.to12H(R4), '1D': RD, '1W': MS.toWeek(RD) };
    if (R1) { TB['1H'] = R1; TB['2H'] = MS.to2H(R1); }
    const D = {}; for (const tf of Object.keys(TB)) D[tf] = { t: TB[tf].t, d: dirs(TB[tf], tf) };
    pairs[p.sym] = { RD, D, first: RD.t[0] };
  }
  const t0 = Math.min(...Object.values(pairs).map(x => x.first)), tEnd = BTC['1D'].t[BTC['1D'].t.length - 1] + DAY;
  const days = []; for (let T = t0 + DAY; T <= tEnd; T += DAY) days.push(T);
  const rows = days.map(T => ({ T, p: {} }));
  for (const sym in pairs) {
    const { RD, D } = pairs[sym], k = {}; for (const tf in D) k[tf] = -1;
    const RSI = rsi(RD.c, 7), ATR = atrSeries(RD, 14);
    let j = -1, sum = 0; const C = RD.c, win = [];
    rows.forEach(row => {
      const T = row.T;
      while (j + 1 < RD.t.length && RD.t[j + 1] + DAY <= T) { j++; win.push(C[j]); sum += C[j]; if (win.length > 50) sum -= win.shift(); }
      if (j < 0 || RD.t[j] + DAY !== T) return;                          // pair has no candle closing on this day
      let s = 0, w = 0;
      for (const tf of tfsHist) { if (!D[tf]) continue; k[tf] = atClose(D[tf].t, PER[tf], null, T, k[tf]); const i = k[tf];
        if (i < 29) continue; const d = D[tf].d[i]; if (D[tf].t[i] + PER[tf] < T - 2 * PER[tf] - DAY) continue; s += d * WT[tf]; w += WT[tf]; }
      if (!w) return;
      row.p[sym] = { score: Math.round(s / w * 100), below50: win.length === 50 ? C[j] < sum / 50 : null,
        d50: win.length === 50 ? (C[j] / (sum / 50) - 1) * 100 : null,     // BTC/coin % above (+) or below (-) its 50D SMA
        chg7: j >= 7 ? (C[j - 7] / C[j] - 1) * 100 : null, r: C[j], rsi7: RSI[j], atr: ATR[j] };   // chg7 = coin/BTC % change over 7 days (+ = coin beat BTC)
    });
  }
  return { rows, pairs: Object.keys(pairs) };
}

// Combine pairs into the three parts and the score. Speed rank uses only past days (trailing 730, min 180).
function score(rows, cfg) {
  const A = cfg || CFG.altfg, MIN = A.min_pairs || 8, out = [], speedHist = [];
  for (const row of rows) {
    const P = Object.values(row.p); if (P.length < MIN) continue;
    const val = P.reduce((s, x) => s + (100 - x.score) / 2, 0) / P.length;
    const B = P.filter(x => x.below50 != null), br = B.length >= MIN ? B.filter(x => x.below50).length / B.length * 100 : null;
    const ch = P.map(x => x.chg7).filter(x => x != null).sort((a, b) => a - b);
    const med = ch.length >= MIN ? (ch.length % 2 ? ch[(ch.length - 1) / 2] : (ch[ch.length / 2 - 1] + ch[ch.length / 2]) / 2) : null;
    let sp = null;
    if (med != null) { const H = speedHist.slice(-730); if (H.length >= 180) sp = H.filter(x => x < med).length / H.length * 100 + H.filter(x => x === med).length / H.length * 50; speedHist.push(med); }
    if (br == null || sp == null) continue;
    const s = A.w.valuation * val + A.w.breadth * br + A.w.speed * sp;
    out.push({ T: row.T, n: P.length, val: +val.toFixed(1), breadth: +br.toFixed(1), speed: +sp.toFixed(1), med7: +med.toFixed(2), score: +s.toFixed(1) });
  }
  return out;
}
// Per coin (owner, 19 Dec 2026): "find an average value using SMA; how far price drifts from it; then say expensive/greed or cheap/fear".
// Fair value = the 200-day average of BTC/coin (geometric: mean of log closes). Gap = log(BTC/coin / average), measured in sigmas
// (sigma = RMS of the pair's own gap over the trailing 730 days, min 180, no look-ahead). BTC/coin below its average = coin above
// its fair value vs BTC = greed. Score = 50 - 50 x sigma / 3, clamped 0-100 (-1 sigma = 67 Greed, -2 = 83 Extreme greed).
// Backtest (config altfg.coin.backtest): the gap alone is no timing signal (stretched coins often stay stretched); the edge is the
// turn: gap past 1.5 sigma within the last 15 days AND the BTC/coin 1D structure flipping back toward the average.
function coinSeries(rows, cfg) {
  const K = (cfg || CFG.altfg).coin, n = K.sma, seq = {}, out = {};
  for (const row of rows) for (const sym in row.p) (seq[sym] = seq[sym] || []).push([row.T, row.p[sym].r, row.p[sym].rsi7, row.p[sym].atr]);
  for (const sym in seq) {
    const S = seq[sym], lr = S.map(x => Math.log(x[1])), dev = []; let sum = 0;
    for (let i = 0; i < S.length; i++) {
      sum += lr[i]; if (i >= n) sum -= lr[i - n]; if (i < n - 1) { dev.push(null); continue; }
      const avg = sum / n, d = lr[i] - avg; dev.push(d);
      const H = dev.slice(Math.max(0, i - K.zwin), i).filter(v => v != null); if (H.length < K.zmin_short) continue;
      const sd = Math.sqrt(H.reduce((a, v) => a + v * v, 0) / H.length), z = d / sd;
      (out[sym] = out[sym] || []).push({ T: S[i][0], r: S[i][1], rsi7: S[i][2], atr: S[i][3], fair: Math.exp(avg), gap: (Math.exp(d) - 1) * 100, z, short: H.length < K.zmin,
        score: Math.max(0, Math.min(100, 50 - 50 * z / 3)) });
    }
  }
  return out;
}
// USD side of a coin (owner, 19 Dec 2026: "i like it with btc but it somehow still confluence with usd"): the same gap method on the
// coin's own USD daily closes (200-day average, sigma vs its last 2 years), plus its 200-week average and drop from its highest close.
function usdSide(md, coinSid, K) {
  const X = readCsv(md, coinSid + '/1D'); if (!X || X.c.length < K.sma + K.zmin_short) return null;
  const c = X.c, L = c.length, lc = c.map(Math.log), dev = []; let s = 0, ath = 0, athT = null;
  for (let i = 0; i < L; i++) { s += lc[i]; if (i >= K.sma) s -= lc[i - K.sma]; dev.push(i >= K.sma - 1 ? lc[i] - s / K.sma : null); if (c[i] > ath) { ath = c[i]; athT = X.t[i]; } }
  const H = dev.slice(Math.max(0, L - 1 - K.zwin), L - 1).filter(v => v != null); if (H.length < K.zmin_short) return null;
  const z = dev[L - 1] / Math.sqrt(H.reduce((a, v) => a + v * v, 0) / H.length), w = 1400;
  const avgW = L >= w ? Math.exp(lc.slice(-w).reduce((a, v) => a + v, 0) / w) : null;
  return { t: X.t[L - 1], close: c[L - 1], fair: Math.exp(lc[L - 1] - dev[L - 1]), z: +z.toFixed(2), gap: +((Math.exp(dev[L - 1]) - 1) * 100).toFixed(1),
    w200: avgW, w200_gap: avgW ? +((c[L - 1] / avgW - 1) * 100).toFixed(1) : null, ath, ath_t: athT, from_ath: +((c[L - 1] / ath - 1) * 100).toFixed(1) };
}
// BTC side zone vs USD side zone: both past 1 sigma the same way = agree (the strong case in the backtest)
function agree(zBtcCoin, zUsd, k) { const b = -zBtcCoin;   // + = coin above fair vs BTC
  if (b >= k && zUsd >= k) return 'Both expensive'; if (b <= -k && zUsd <= -k) return 'Both cheap';
  if ((b >= k && zUsd <= -k) || (b <= -k && zUsd >= k)) return 'Mixed'; return null; }
const coinZone = z => z <= -2 ? 'Extreme greed' : z <= -1 ? 'Greed' : z < 1 ? 'Neutral' : z < 2 ? 'Fear' : 'Extreme fear';
const zone = (s, cut) => s <= cut.ef ? 'Extreme fear' : s <= cut.fear ? 'Fear' : s < cut.greed ? 'Neutral' : s < cut.eg ? 'Greed' : 'Extreme greed';

function readFng(md) {
  const f = path.join(md, 'data', 'history', 'altme_fng.csv'), m = new Map();
  if (fs.existsSync(f)) fs.readFileSync(f, 'utf8').trim().split('\n').slice(1).forEach(l => { const r = l.split(','); m.set(+r[1], +r[2]); });
  return m;   // key = UTC day start (alternative.me value for that day)
}
function readCmc(md) {
  const f = path.join(md, 'data', 'history', 'cmc_global.csv'), byDay = new Map();
  if (!fs.existsSync(f)) return [];
  const L = fs.readFileSync(f, 'utf8').trim().split('\n'), H = L[0].split(','), iT = H.indexOf('fetched_at'), iV = H.indexOf('fear_greed'), iL = H.indexOf('fear_greed_label'), iD = H.indexOf('cmc_day');
  L.slice(1).forEach(l => { const r = l.split(','); if (r[iV] === '' || r[iV] == null) return; const d = Date.parse(r[iD].replace(' 12:00 AM UTC+0', ' UTC')) / 1000;
    const day = isFinite(d) ? d : Math.floor(+r[iT] / DAY) * DAY; byDay.set(day, { t: day, v: +r[iV], label: r[iL] }); });
  return [...byDay.values()].sort((a, b) => a.t - b.t);
}

module.exports = { history, score, coinSeries, coinZone, usdSide, agree, zone, dirs, ratio, readCsv, readFng, readCmc };

if (require.main === module) {
  const MD = path.resolve(process.argv[2] || 'md'), A = CFG.altfg;
  const DIR = path.join(ROOT, 'public', 'btc-valuation'), OUT = path.join(DIR, 'fg.json');
  const H = history(MD), S = score(H.rows, A), fng = readFng(MD), cmc = readCmc(MD);
  if (!S.length) { console.error('::warning::Alt Fear & Greed: no history could be built; last good fg.json kept.'); process.exit(0); }
  // newest point = live board (all 7 timeframes) for the valuation part; breadth and speed from the last closed day
  const board = JSON.parse(fs.readFileSync(path.join(DIR, 'data.json'), 'utf8')), last = S[S.length - 1];
  const sc = Object.values(board.coins || {}).map(c => c.val && c.val.score).filter(x => x != null);
  const liveVal = sc.length ? sc.reduce((s, x) => s + (100 - x) / 2, 0) / sc.length : last.val;
  const now = { t: board.meta && board.meta.built, val: +liveVal.toFixed(1), breadth: last.breadth, speed: last.speed, med7: last.med7, n: sc.length,
    score: +(A.w.valuation * liveVal + A.w.breadth * last.breadth + A.w.speed * last.speed).toFixed(1) };
  now.zone = zone(now.score, A.cut);
  const hist = S.map(x => [x.T - DAY, x.score, x.val, x.breadth, x.speed, x.n, fng.has(x.T - DAY) ? fng.get(x.T - DAY) : null]);
  const lastPair = H.rows[H.rows.length - 1].p, top = Object.keys(lastPair).map(k => ({ sym: k, chg7: lastPair[k].chg7, below50: lastPair[k].below50 }));
  // per coin: gap from the 200-day average (last closed day); turn = live board 1D structure flipped toward the average
  // (CHoCH within the last `turn.days` days) after the gap passed `turn.z` sigma in that window
  const CS = coinSeries(H.rows, A), K = A.coin, btcNow = board.meta && board.meta.btc, coins = [];
  for (const sym of (board.meta && board.meta.order) || Object.keys(CS)) {
    const L = CS[sym], c = board.coins && board.coins[sym]; if (!L || !L.length || !c) continue;
    const z = L[L.length - 1], wk = L.length > 7 ? L[L.length - 8] : null, W = L.slice(-K.turn.days - 1).map(q => q.z);
    const d1 = c.tf && c.tf['1D'], ev = d1 && d1.last_event, fresh = ev && ev.kind === 'CHoCH' && (board.meta.built - ev.t) <= K.turn.days * 86400;
    let turn = null;
    if (fresh && d1.structure === 'Bullish' && Math.min(...W) <= -K.turn.z) turn = { side: 'sell', t: ev.t, text: 'Was stretched expensive, 1D turned back: coin starting to lose vs BTC' };
    if (fresh && d1.structure === 'Bearish' && Math.max(...W) >= K.turn.z) turn = { side: 'buy', t: ev.t, text: 'Was stretched cheap, 1D turned back: coin starting to gain vs BTC' };
    const R = L.slice(-K.turn.days - 1).map(q => q.rsi7).filter(v => v != null), wAtr = z.atr ? z.atr * Math.sqrt(7) : null;
    const rsiTag = turn && turn.side === 'sell' ? Math.min(...R) < 30 : turn && turn.side === 'buy' ? Math.max(...R) > 70 : null;
    const pc = CFG.pairs.find(q => q.sym === sym), U = pc ? usdSide(MD, pc.coin, K) : null, ag = U ? agree(z.z, U.z, K.conf.zone) : null;
    if (turn) turn.usd = U ? (turn.side === 'sell' ? U.z >= K.conf.strong : U.z <= -K.conf.strong) : null;   // USD stretched the same way too = strong confluence
    const zr = +z.z.toFixed(2);   // zone from the z the page shows, so a z just inside a cut (e.g. -0.996 shown as -1.00) gets the zone of the shown value
    coins.push({ sym, score: +z.score.toFixed(1), zone: coinZone(zr), usd: U, agree: ag, rsi7: z.rsi7 == null ? null : +z.rsi7.toFixed(1), rsi_confirms: rsiTag,
      atr_gap: wAtr ? +((z.fair - z.r) / wAtr).toFixed(2) : null,   // + = coin above fair, in weekly ATRs of BTC/coin
      z: zr, gap: +(-z.gap).toFixed(1), fair: z.fair, now: c.price,
      fair_usd: btcNow ? btcNow / z.fair : null, now_usd: btcNow && c.price ? btcNow / c.price : null, wk: wk ? +wk.score.toFixed(1) : null,
      short: z.short, d1: d1 ? d1.structure : null, turn, spark: L.slice(-90).map(q => Math.round(q.score)) });
  }
  const cmcLast = cmc[cmc.length - 1] || null, fLast = [...fng.entries()].pop();
  const doc = { about: 'Alt Fear & Greed vs BTC, 0-100 (low = alts cheap vs BTC, high = alts expensive vs BTC). See build/altfg.js.',
    weights: A.w, cut: A.cut, backtest: A.backtest, now, market: { cmc: cmcLast, cmc_hist: cmc.map(x => [x.t, x.v]), altme: fLast ? { t: fLast[0], v: fLast[1] } : null },
    pairs: top, coins, coin_cfg: { sma: A.coin.sma, turn: A.coin.turn }, coin_backtest: A.coin.backtest, coin_extras: A.coin.extras, conf_cfg: A.coin.conf, conf_backtest: A.coin.conf_backtest, cols: ['day', 'score', 'valuation', 'breadth', 'speed', 'pairs', 'altme_fng'], hist };
  const prev = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  const body = JSON.stringify(doc);
  if (prev === body) { console.log('Alt F&G: unchanged.'); process.exit(0); }
  fs.writeFileSync(OUT, body);
  console.log(`Alt F&G: ${now.score} ${now.zone} (valuation ${now.val}, breadth ${now.breadth}, speed ${now.speed}); ${hist.length} days of history; CMC F&G ${cmcLast ? cmcLast.v : '-'}.`);
}
