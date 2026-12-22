#!/usr/bin/env node
/* CFGI-style Fear & Greed for BTC, ETH, SOL and BNB on 1D and 1W (owner request 19 Dec 2026:
   "we build for BTC/ETH/SOL/BNB - put it on .../btc-valuation/#altfg as additional"; spec in the Trading project,
   claude/fearGreed/fear-greed-index-spec.md, timeframes changed from 15m/1H/4H/1D to 1D and 1W).
   usage: node build/cfgi.js <market-data checkout>      (writes public/btc-valuation/cfgi.json)

   Ten signals with cfgi.io's published weights (Price 30, Impulse 30, eight others 5 each). Each signal is scored 0-100
   against the asset's OWN trailing history (percentile rank over `lookback` bars, no look-ahead), then the weighted sum
   is the score. Signals with no free data in Market-Data are kept as empty slots and their weight is shared out over the
   signals that have data (spec section 3). Settings live in config/valuation.json `cfgi`.
     1 Price      distance of close from the fast and slow SMA, and the slow SMA's slope (mean of three ranks)
     2 Impulse    rate of change over N bars, and the N-bar return in sigmas of recent bar returns (mean of two ranks)
     3 Volatility realised volatility rank, signed by direction: rising price = greed side, falling = fear side
     4 Volume     volume / its average over the previous bars (high participation = greed)
     5 Technical  mean of RSI(14), Stochastic %K(14,3) and the rank of the MACD(12,26,9) histogram / close
     6 Dominance  BTC: change in BTC.D (CRYPTOCAP:BTC.D) over N bars; ETH/SOL/BNB: coin/BTC change over N bars
     7 Order book (bid - ask) / (bid + ask) notional within 2% of price (the spec's 1-2% band), daily mean of the Binance
                  futures bookDepth snapshots (Market-Data sentiment/orderbook/<SYM>.csv, from 2023). Before that, BTC and ETH
                  fall back on the Binance taker-buy share of volume (whale/taker_1d.csv), the old stand-in
     8 Search     Wikipedia page views, 7-day mean (1W: the week's mean), the free stand-in for Google Trends
                  (sentiment/search/<SYM>.csv, from 2015; coins with their own article only)
     9 Social     skipped (owner, 19 Dec 2026: "thn we just skip social"; no free history) -> empty slot, weight shared out
    10 Whale      Binance top-trader long/short position ratio (top 20% of accounts by margin = the large holders on
                  Binance futures), daily mean (sentiment/whale/<SYM>.csv, from 2020-09 for BTC, 2021-12 for most coins).
                  More whale longs = greed. Exchange-flow whale data (the spec's idea) has no free history.
   Order book, Search and Whale added 19 Dec 2026 (owner: fill them from free sources, skip Social).
   The backtest below (forward returns by zone) is recomputed on every build and saved with the scores. */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const VCFG = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'valuation.json'), 'utf8')), CFG = VCFG.cfgi;
// Coins: the four with extra data (taker series) first, then every other BTC Valuation pair (owner, 19 Dec 2026:
// "now can u build it for rest of the coins"), in board order. Each reads Market-Data <coin>_1D.csv.
const ASSETS = (() => { const L = CFG.assets.map(a => Object.assign({ coin: 'binance/' + a.sym + 'USDT' }, a)), have = new Set(L.map(a => a.sym));
  if (CFG.all_pairs) for (const p of VCFG.pairs) if (!have.has(p.sym)) { L.push({ sym: p.sym, coin: p.coin }); have.add(p.sym); }
  return L; })();
const DAY = 86400, WEEK = 7 * DAY, MON = 4 * DAY;   // 1970-01-05 was a Monday: weeks start Monday 00:00 UTC

function readCsv(file, cols) {
  if (!fs.existsSync(file)) return null;
  const L = fs.readFileSync(file, 'utf8').trim().split('\n'), H = L[0].split(','), idx = cols.map(c => H.indexOf(c));
  if (idx.some(i => i < 0)) return null;
  const o = {}; cols.forEach(c => { o[c] = []; });
  for (let i = 1; i < L.length; i++) { const r = L[i].split(','); if (r.length < H.length) continue;
    const v = idx.map(k => +r[k]); if (v.some(x => !isFinite(x))) continue; cols.forEach((c, k) => o[c].push(v[k])); }
  return o[cols[0]].length ? o : null;
}
const candles = f => { const X = readCsv(f, ['time', 'open', 'high', 'low', 'close', 'volume']); return X && { t: X.time, o: X.open, h: X.high, l: X.low, c: X.close, v: X.volume }; };

// Day candles from 4H for days after a 1D series ends (TradingView 1D files lag the 4H files); complete days only
function extendDaily(D, H4) {
  if (!H4) return D; const last = D ? D.t[D.t.length - 1] : -Infinity, by = new Map();
  H4.t.forEach((t, i) => { const d = Math.floor(t / DAY) * DAY; if (d <= last) return; if (!by.has(d)) by.set(d, []); by.get(d).push(i); });
  const o = D ? { t: D.t.slice(), o: D.o.slice(), h: D.h.slice(), l: D.l.slice(), c: D.c.slice(), v: D.v.slice() } : { t: [], o: [], h: [], l: [], c: [], v: [] };
  [...by.keys()].sort((a, b) => a - b).forEach(d => { const I = by.get(d); if (I.length !== 6) return;
    o.t.push(d); o.o.push(H4.o[I[0]]); o.h.push(Math.max(...I.map(i => H4.h[i]))); o.l.push(Math.min(...I.map(i => H4.l[i]))); o.c.push(H4.c[I[5]]); o.v.push(I.reduce((s, i) => s + H4.v[i], 0)); });
  return o;
}
// Complete Monday weeks from day candles (all 7 days present); extra per-day series (taker buy) summed the same way
function toWeek(D, extra) {
  const o = { t: [], o: [], h: [], l: [], c: [], v: [], x: [] }; let cur = null, n = 0, first = -1;
  const push = () => { if (cur != null && n === 7) { o.t.push(cur); o.o.push(D.o[first]); o.h.push(hh); o.l.push(ll); o.c.push(cc); o.v.push(vv); o.x.push(xx); } };
  let hh, ll, cc, vv, xx;
  for (let i = 0; i < D.t.length; i++) {
    const w = Math.floor((D.t[i] - MON) / WEEK) * WEEK + MON;
    if (w !== cur) { push(); cur = w; n = 0; first = i; hh = -Infinity; ll = Infinity; vv = 0; xx = 0; }
    n++; hh = Math.max(hh, D.h[i]); ll = Math.min(ll, D.l[i]); cc = D.c[i]; vv += D.v[i]; xx += extra ? (extra[i] == null ? NaN : extra[i]) : 0;
  }
  push(); return o;
}

// Market-Data sentiment series (order book, whale, search): one value per UTC day -> Map(time -> value)
function daySeries(file, col) { if (!fs.existsSync(file)) return null; const L = fs.readFileSync(file, 'utf8').trim().split('\n'), k = L[0].split(',').indexOf(col);
  if (k < 0) return null; const M = new Map(); for (let i = 1; i < L.length; i++) { const r = L[i].split(','); if (r[k] === '' || r[k] == null) continue; const t = +r[0], v = +r[k]; if (isFinite(t) && isFinite(v)) M.set(t, v); }
  return M.size ? M : null; }
// value on each 1D bar: that day's, else the latest within `carry` days before (the archive posts a day the next morning)
function onDays(T, M, carry) { if (!M) return null; return T.map(t => { for (let k = 0; k <= carry; k++) { const v = M.get(t - k * DAY); if (v != null) return v; } return null; }); }
// mean over each Monday week of the 1W bars, needing at least `min` of its days
function onWeeks(T, M, min) { if (!M) return null; return T.map(w => { let s = 0, k = 0; for (let d = 0; d < 7; d++) { const v = M.get(w + d * DAY); if (v != null) { s += v; k++; } } return k >= min ? s / k : null; }); }
// trailing mean over `n` days (search: smooths the weekday pattern of page views)
function dayMean(M, n) { if (!M) return null; const o = new Map(); for (const t of M.keys()) { let s = 0, k = 0; for (let d = 0; d < n; d++) { const v = M.get(t - d * DAY); if (v != null) { s += v; k++; } } if (k === n) o.set(t, s / n); } return o; }

// ---------- indicators (arrays aligned to bars; null until enough data) ----------
const sma = (a, n) => { const o = new Array(a.length).fill(null); let s = 0;
  for (let i = 0; i < a.length; i++) { s += a[i]; if (i >= n) s -= a[i - n]; if (i >= n - 1) o[i] = s / n; } return o; };
const ema = (a, n) => { const o = new Array(a.length).fill(null), k = 2 / (n + 1); let e = null;
  for (let i = 0; i < a.length; i++) { if (a[i] == null) continue; e = e == null ? a[i] : a[i] * k + e * (1 - k); o[i] = e; } return o; };
function rsi(c, n) { const o = new Array(c.length).fill(null); let g = 0, l = 0;
  for (let i = 1; i < c.length; i++) { const d = c[i] - c[i - 1], up = Math.max(d, 0), dn = Math.max(-d, 0);
    if (i <= n) { g += up; l += dn; if (i === n) { g /= n; l /= n; o[i] = 100 - 100 / (1 + g / (l || 1e-12)); } }
    else { g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; o[i] = 100 - 100 / (1 + g / (l || 1e-12)); } }
  return o; }
function stochK(B, n, s) { const k = B.c.map((c, i) => { if (i < n - 1) return null; let hi = -Infinity, lo = Infinity;
  for (let j = i - n + 1; j <= i; j++) { hi = Math.max(hi, B.h[j]); lo = Math.min(lo, B.l[j]); } return hi > lo ? (c - lo) / (hi - lo) * 100 : 50; });
  const o = new Array(k.length).fill(null); for (let i = 0; i < k.length; i++) { if (i < n - 2 + s) continue; let t = 0; for (let j = i - s + 1; j <= i; j++) t += k[j]; o[i] = t / s; } return o; }
// percentile rank of a[i] among the previous `L` values (excluding itself), 0-100; null under `min` values
function pctRank(a, L, min) { const o = new Array(a.length).fill(null);
  for (let i = 0; i < a.length; i++) { if (a[i] == null) continue; let lt = 0, eq = 0, n = 0;
    for (let j = Math.max(0, i - L); j < i; j++) { const v = a[j]; if (v == null) continue; n++; if (v < a[i]) lt++; else if (v === a[i]) eq++; }
    if (n >= min) o[i] = (lt + eq / 2) / n * 100; }
  return o; }
const mean = xs => { const v = xs.filter(x => x != null); return v.length === xs.length && v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
const roc = (c, n) => c.map((x, i) => i >= n ? x / c[i - n] - 1 : null);
// value of a time series at or before t, if no older than `maxAge` seconds
function alignTo(T, S, maxAge) { const o = new Array(T.length).fill(null); let j = -1;
  for (let i = 0; i < T.length; i++) { while (j + 1 < S.t.length && S.t[j + 1] <= T[i]) j++; if (j >= 0 && T[i] - S.t[j] <= maxAge) o[i] = S.v[j]; } return o; }

// ---------- the ten signals on one asset / timeframe ----------
function signals(B, P, ext) {
  const L = P.lookback, M = P.min_bars, c = B.c, n = c.length, R = a => pctRank(a, L, M);
  const sF = sma(c, P.ma_fast), sS = sma(c, P.ma_slow);
  const dF = c.map((x, i) => sF[i] == null ? null : x / sF[i] - 1), dS = c.map((x, i) => sS[i] == null ? null : x / sS[i] - 1);
  const slope = sS.map((x, i) => i >= P.slope && x != null && sS[i - P.slope] != null ? x / sS[i - P.slope] - 1 : null);
  const rF = R(dF), rS = R(dS), rSl = R(slope);
  const price = c.map((_, i) => mean([rF[i], rS[i], rSl[i]]));

  const ret = c.map((x, i) => i ? Math.log(x / c[i - 1]) : null), N = P.impulse;
  const z = c.map((_, i) => { if (i < P.ret_win + 1) return null; let s = 0, q = 0, k = 0;
    for (let j = i - P.ret_win + 1; j <= i; j++) { s += ret[j]; q += ret[j] * ret[j]; k++; }
    const sd = Math.sqrt(Math.max(q / k - (s / k) * (s / k), 1e-12)); return Math.log(c[i] / c[i - N]) / (sd * Math.sqrt(N)); });
  const rR = R(roc(c, N)), rZ = R(z);
  const impulse = c.map((_, i) => mean([rR[i], rZ[i]]));

  const V = P.vol_win, rv = c.map((_, i) => { if (i < V) return null; let s = 0, q = 0;
    for (let j = i - V + 1; j <= i; j++) { s += ret[j]; q += ret[j] * ret[j]; } return Math.sqrt(Math.max(q / V - (s / V) ** 2, 0)); });
  const rV = R(rv), dir = roc(c, V);
  const volatility = c.map((_, i) => rV[i] == null || dir[i] == null ? null : 50 + (dir[i] >= 0 ? 1 : -1) * rV[i] / 2);

  const va = B.v.map((x, i) => { if (i < P.volume_avg) return null; let s = 0; for (let j = i - P.volume_avg; j < i; j++) s += B.v[j]; return s > 0 ? x / (s / P.volume_avg) : null; });
  const volume = R(va);

  const r14 = rsi(c, 14), st = stochK(B, 14, 3), e12 = ema(c, 12), e26 = ema(c, 26), macd = c.map((_, i) => i >= 25 ? e12[i] - e26[i] : null);
  const sig = ema(macd, 9), hist = c.map((x, i) => i >= 33 ? (macd[i] - sig[i]) / x : null), rH = R(hist);
  const technical = c.map((_, i) => mean([r14[i], st[i], rH[i]]));

  const none = new Array(n).fill(null), rk = a => a ? R(a) : none;
  const dominance = rk(ext.dom);
  // order book: depth imbalance where the archive has enough history for a rank, else the taker-buy stand-in (BTC, ETH)
  const rD = rk(ext.depth), rT = rk(ext.taker), orderbook = c.map((_, i) => rD[i] != null ? rD[i] : rT[i]);
  return { price, impulse, volatility, volume, technical, dominance, orderbook, search: rk(ext.search), social: none, whale: rk(ext.whale) };
}
const KEYS = ['price', 'impulse', 'volatility', 'volume', 'technical', 'dominance', 'orderbook', 'search', 'social', 'whale'];
const zone = (s, Z) => s == null ? null : s <= Z.ef ? 'Extreme fear' : s <= Z.fear ? 'Fear' : s <= Z.neutral ? 'Neutral' : s <= Z.greed ? 'Greed' : 'Extreme greed';
const ZONES = ['Extreme fear', 'Fear', 'Neutral', 'Greed', 'Extreme greed'];
// weighted sum over the signals that have a value at bar i (weights shared out over what exists); null if price or impulse is missing
function combine(S, W, i) { let s = 0, w = 0; for (const k of KEYS) { const v = S[k][i]; if (v == null) continue; s += W[k] * v; w += W[k]; }
  return S.price[i] == null || S.impulse[i] == null || !w ? null : s / w; }

// Forward returns by zone (closed bars only): median next-h return, % up, vs all bars. h in bars.
function backtest(T, C, score, hs, Z) {
  const med = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const rows = [...ZONES, 'All'].map(zn => { const r = [zn, 0]; hs.forEach(h => { const F = [];
    for (let i = 0; i + h < C.length; i++) { if (score[i] == null) continue; if (zn !== 'All' && zone(score[i], Z) !== zn) continue; F.push(C[i + h] / C[i] - 1); }
    r[1] = Math.max(r[1], F.length); r.push(F.length ? +(med(F) * 100).toFixed(1) : null, F.length ? Math.round(F.filter(x => x > 0).length / F.length * 100) : null); }); return r; });
  // Spearman correlation of score with the longer forward return (negative = contrarian, fear before rises)
  const h = hs[hs.length - 1], X = [], Y = []; for (let i = 0; i + h < C.length; i++) if (score[i] != null) { X.push(score[i]); Y.push(C[i + h] / C[i] - 1); }
  const rk = a => { const ix = a.map((v, i) => [v, i]).sort((p, q) => p[0] - q[0]), r = new Array(a.length); ix.forEach(([, i], k) => { r[i] = k; }); return r; };
  let rho = null; if (X.length > 30) { const a = rk(X), b = rk(Y), m = (X.length - 1) / 2; let num = 0, da = 0, db = 0;
    for (let i = 0; i < a.length; i++) { num += (a[i] - m) * (b[i] - m); da += (a[i] - m) ** 2; db += (b[i] - m) ** 2; } rho = +(num / Math.sqrt(da * db)).toFixed(2); }
  const first = score.findIndex(x => x != null);
  return { from: first >= 0 ? T[first] : null, bars: X.length, h: hs, rows, rho };
}

function build(md) {
  const D = f => path.join(md, 'data', f);
  const btcd = extendDaily(candles(D('tv/CRYPTOCAP_BTC.D_1D.csv')), candles(D('tv/CRYPTOCAP_BTC.D_4H.csv')));
  const btc1d = candles(D('binance/BTCUSDT_1D.csv'));
  const altme = readCsv(D('history/altme_fng.csv'), ['timestamp', 'value']);
  const out = { assets: {}, short: [] };
  for (const A of ASSETS) {
    const B1 = candles(D(A.coin + '_1D.csv'));
    if (!B1 || B1.c.length < CFG.min_days) { out.short.push({ sym: A.sym, days: B1 ? B1.c.length : 0 }); continue; }
    const tk = A.taker ? readCsv(D(A.taker), ['time', 'volume', 'taker_buy']) : null;
    const tkMap = tk ? new Map(tk.time.map((t, i) => [t, tk.volume[i] > 0 ? tk.taker_buy[i] / tk.volume[i] : null])) : null;
    const tkBuy = tk ? new Map(tk.time.map((t, i) => [t, tk.taker_buy[i]])) : null;
    const SE = CFG.sentiment || {}, sf = k => D(SE[k].file.replace('{SYM}', A.sym));
    const depthM = SE.orderbook ? daySeries(sf('orderbook'), SE.orderbook.col) : null, whaleM = SE.whale ? daySeries(sf('whale'), SE.whale.col) : null;
    const searchRaw = SE.search ? daySeries(sf('search'), SE.search.col) : null, searchM = searchRaw && dayMean(searchRaw, SE.search.mean_days);
    const res = {};
    for (const tf of ['1D', '1W']) {
      const P = CFG.tf[tf], W = CFG.weights;
      let B, taker = null, dom = null;
      if (tf === '1D') { B = B1; if (tkMap) taker = B.t.map(t => tkMap.has(t) ? tkMap.get(t) : null); }
      else { const xb = tkBuy ? B1.t.map(t => tkBuy.has(t) ? tkBuy.get(t) : null) : null; B = toWeek(B1, xb); if (tkBuy) taker = B.x.map((x, i) => isFinite(x) && B.v[i] > 0 ? x / B.v[i] : null); }
      if (A.sym === 'BTC') { const S = tf === '1D' ? btcd : btcd && toWeek(btcd);
        if (S) { const al = alignTo(B.t, { t: S.t, v: S.c }, tf === '1D' ? 3 * DAY : 0); dom = al.map((x, i) => i >= P.impulse && x != null && al[i - P.impulse] != null ? x - al[i - P.impulse] : null); } }
      else { const BB = tf === '1D' ? btc1d : toWeek(btc1d), al = alignTo(B.t, { t: BB.t, v: BB.c }, 0);
        const r = B.c.map((x, i) => al[i] ? x / al[i] : null); dom = r.map((x, i) => i >= P.impulse && x != null && r[i - P.impulse] != null ? x / r[i - P.impulse] - 1 : null); }
      const al = tf === '1D' ? M => onDays(B.t, M, SE.carry_days || 0) : M => onWeeks(B.t, M, SE.week_min_days || 7);
      const S = signals(B, P, { dom, taker, depth: al(depthM), whale: al(whaleM), search: al(tf === '1D' ? searchM : searchRaw) }), n = B.c.length;
      // rounded to the 0.1 shown, so a stored score and its zone always agree (44.03 would be shown 44.0 but zoned Neutral)
      const score = B.c.map((_, i) => { const v = combine(S, W, i); return v == null ? null : Math.round(v * 10) / 10; });
      const sm = ema(score.map(x => x), CFG.smooth);
      const i = n - 1, j = n - 2, used = KEYS.filter(k => S[k][i] != null), wsum = used.reduce((s, k) => s + W[k], 0);
      const sig = KEYS.map(k => ({ key: k, score: S[k][i] == null ? null : +S[k][i].toFixed(1), prev: S[k][j] == null ? null : +S[k][j].toFixed(1),
        weight: W[k], used: S[k][i] != null ? +(W[k] / wsum).toFixed(4) : 0 }));
      const H = [], first = score.findIndex(x => x != null);
      if (first >= 0) for (let k = first; k < n; k++) H.push([B.t[k], score[k] == null ? null : +score[k].toFixed(1), +B.c[k].toPrecision(6)]);
      // zone streak: bars in the current zone
      const zNow = zone(score[i], CFG.zones); let streak = 0; for (let k = i; k >= 0 && zone(score[k], CFG.zones) === zNow; k--) streak++;
      res[tf] = { t: B.t[i], close: B.c[i], score: score[i] == null ? null : +score[i].toFixed(1), smooth: sm[i] == null ? null : +sm[i].toFixed(1),
        prev: score[j] == null ? null : +score[j].toFixed(1), wk: score[i - (tf === '1D' ? 7 : 4)] == null ? null : +score[i - (tf === '1D' ? 7 : 4)].toFixed(1),
        zone: zNow, streak, signals: sig, coverage: +wsum.toFixed(2), hist: H,
        backtest: backtest(B.t, B.c, score, P.horizons, CFG.zones) };
      if (A.sym === 'BTC' && tf === '1D' && altme) {   // sanity check against the public Crypto Fear & Greed (alternative.me, USD, since 2018)
        const m = new Map(altme.timestamp.map((t, k) => [t, altme.value[k]])), X = [], Y = [];
        B.t.forEach((t, k) => { if (score[k] != null && m.has(t)) { X.push(score[k]); Y.push(m.get(t)); } });
        if (X.length > 100) { const mx = X.reduce((s, x) => s + x, 0) / X.length, my = Y.reduce((s, x) => s + x, 0) / Y.length; let a = 0, b = 0, cc = 0;
          for (let k = 0; k < X.length; k++) { a += (X[k] - mx) * (Y[k] - my); b += (X[k] - mx) ** 2; cc += (Y[k] - my) ** 2; }
          res[tf].vs_altme = { days: X.length, corr: +(a / Math.sqrt(b * cc)).toFixed(2), now: Y[Y.length - 1] }; }
      }
    }
    out.assets[A.sym] = res;
  }
  return out;
}

module.exports = { build, signals, combine, zone, backtest, ema, alignTo, pctRank, toWeek, extendDaily, daySeries, onDays, onWeeks, dayMean, KEYS, ZONES, CFG, ASSETS, DAY };

if (require.main === module) {
  // cfgi.json = every coin's latest reading (no history, so the tab opens fast); cfgi/<SYM>.json = that coin's history and
  // backtest, loaded when the coin is picked. A file is only rewritten when it changed.
  const MD = path.resolve(process.argv[2] || 'md'), DIR = path.join(ROOT, 'public', 'btc-valuation'), OUT = path.join(DIR, 'cfgi.json'), SUB = path.join(DIR, 'cfgi');
  const R = build(MD);
  if (!Object.keys(R.assets).length) { console.error('::warning::CFGI-style F&G: no asset could be built; last good cfgi.json kept.'); process.exit(0); }
  const put = (f, o) => { const b = JSON.stringify(o); if (fs.existsSync(f) && fs.readFileSync(f, 'utf8') === b) return 0; fs.writeFileSync(f, b); return 1; };
  fs.mkdirSync(SUB, { recursive: true });
  let changed = 0; const summary = {};
  for (const [sym, x] of Object.entries(R.assets)) {
    const det = {}, sm = {};
    for (const tf of ['1D', '1W']) { const r = x[tf]; det[tf] = { hist: r.hist, backtest: r.backtest };
      sm[tf] = Object.assign({}, r); delete sm[tf].hist; delete sm[tf].backtest;
      sm[tf].spark = r.hist.slice(tf === '1D' ? -90 : -52).map(h => h[1] == null ? null : Math.round(h[1])); }
    changed += put(path.join(SUB, sym + '.json'), det); summary[sym] = sm;
  }
  // across coins: in how many did Extreme fear / Extreme greed beat that coin's average next return (longest horizon)
  const cross = {}; for (const tf of ['1D', '1W']) { let n = 0, ef = 0, eg = 0;
    for (const x of Object.values(R.assets)) { const B = x[tf].backtest, k = 2 + 2 * (B.h.length - 1), all = B.rows[5][k];
      if (all == null || B.rows[0][k] == null || B.rows[4][k] == null) continue; n++; if (B.rows[0][k] > all) ef++; if (B.rows[4][k] > all) eg++; }
    cross[tf] = { coins: n, ef_better: ef, eg_better: eg, h: CFG.tf[tf].horizons[CFG.tf[tf].horizons.length - 1] }; }
  const doc = { about: 'CFGI-style Fear & Greed, 0-100 per coin on 1D and 1W (low = fear, high = greed). See build/cfgi.js; history per coin in cfgi/<SYM>.json.',
    weights: CFG.weights, zones: CFG.zones, tf: CFG.tf, labels: CFG.labels, sources: CFG.sources, majors: CFG.assets.map(a => a.sym), short: R.short, cross, min_days: CFG.min_days,
    built_from: 'Market-Data closed candles', assets: summary };
  changed += put(OUT, doc);
  if (!changed) { console.log('CFGI-style F&G: unchanged.'); process.exit(0); }
  const z = {}; for (const x of Object.values(summary)) { const k = x['1D'].zone || 'none'; z[k] = (z[k] || 0) + 1; }
  console.log(`CFGI-style F&G: ${Object.keys(summary).length} coins (1D zones ${JSON.stringify(z)}); too short: ${R.short.map(x => x.sym).join(', ') || 'none'}. ` +
    CFG.assets.map(a => `${a.sym} ${summary[a.sym]['1D'].score}/${summary[a.sym]['1W'].score}`).join(', '));
}
