#!/usr/bin/env node
/* Market gauges: Fear & Greed per gauge on 1D and 1W, and one combined market regime reading
   (owner request 19 Dec 2026: "i want 1 & 2 both / make sure u don't miss usdt.d+usdt.c").
   usage: node build/gauges.js <market-data checkout>   (writes public/btc-valuation/gauges.json and gauges/<ID>.json)

   1. Per gauge (TOTAL, TOTALES, TOTAL2ES, TOTAL3ES, OTHERS, STABLE.C, BTC.D, USDT.D, USDC.D and USDT.D+USDC.D):
      the same ten CFGI signals, weights, 1D/1W settings and zones as build/cfgi.js, each ranked against the gauge's own
      trailing history (no look-ahead). Dominance slot = the gauge vs BTC market cap (caps only). Volume is used for the
      market caps only (a dominance series has no volume of its own). Order book, Search, Social, Whale: empty slots.
      Stablecoin dominance is inverted (score = 100 - raw): USDT.D rising hard = money hiding in stables = Fear.
      BTC.D is shown raw: high = BTC leading, alts lagging.
   2. Regime, on each closed bar:
      Risk  = mean score of the risk gauges (config gauges.risk: TOTALES, TOTAL2ES, TOTAL3ES, OTHERS, USDT.D+USDC.D inverted).
      Alts  = mean of (100 - BTC.D score) and the score of TOTAL3ES/BTC (alts vs BTC as one series).
      Risk >= on = Risk-on, <= off = Risk-off, else Neutral; Alts >= on = alts lead, <= off = BTC leads, else mixed.
      Example: BTC.D falling while TOTAL3ES rises -> Alts high -> "rotation into alts", and with Risk high -> "Alt season".
   The backtest (forward BTC, TOTAL3ES and TOTAL3ES/BTC moves by regime; forward TOTALES by gauge zone) is redone every build. */
'use strict';
const fs = require('fs'), path = require('path');
const C = require('./cfgi.js'), ROOT = path.resolve(__dirname, '..');
const CFG = C.CFG, G = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'valuation.json'), 'utf8')).gauges;
const DAY = 86400;

function readC(f) {
  if (!fs.existsSync(f)) return null;
  const L = fs.readFileSync(f, 'utf8').trim().split('\n'), o = { t: [], o: [], h: [], l: [], c: [], v: [] };
  for (let i = 1; i < L.length; i++) { const r = L[i].split(',').map(Number); if (r.length < 6 || r.slice(0, 5).some(x => !isFinite(x))) continue;
    o.t.push(r[0]); o.o.push(r[1]); o.h.push(r[2]); o.l.push(r[3]); o.c.push(r[4]); o.v.push(isFinite(r[5]) ? r[5] : 0); }
  return o.t.length ? o : null;
}
// Daily candles for one TradingView CRYPTOCAP series: the 1D file, then days made from complete closed 4H bars
function daily(md, id) {
  const f = tf => path.join(md, 'data', 'tv', `CRYPTOCAP_${id}_${tf}.csv`);
  const D = C.extendDaily(readC(f('1D')), readC(f('4H')));
  return D && D.t.length ? D : null;
}
// Sum of two daily series on the days both have (USDT.D + USDC.D)
function sumOf(A, B) {
  const m = new Map(B.t.map((t, i) => [t, i])), o = { t: [], o: [], h: [], l: [], c: [], v: [] };
  A.t.forEach((t, i) => { const j = m.get(t); if (j == null) return;
    o.t.push(t); o.o.push(A.o[i] + B.o[j]); o.h.push(A.h[i] + B.h[j]); o.l.push(A.l[i] + B.l[j]); o.c.push(A.c[i] + B.c[j]); o.v.push(0); });
  return o;
}
// Ratio series A/B on shared days (open and close exact; high/low = the larger/smaller of open and close)
function ratioOf(A, B) {
  const m = new Map(B.t.map((t, i) => [t, i])), o = { t: [], o: [], h: [], l: [], c: [], v: [] };
  A.t.forEach((t, i) => { const j = m.get(t); if (j == null || !B.c[j] || !B.o[j]) return; const op = A.o[i] / B.o[j], cl = A.c[i] / B.c[j];
    o.t.push(t); o.o.push(op); o.h.push(Math.max(op, cl)); o.l.push(Math.min(op, cl)); o.c.push(cl); o.v.push(0); });
  return o;
}
const byT = S => new Map(S.t.map((t, i) => [t, S.c[i]]));

// Score one series on one timeframe. opt: { dom: BTC cap candles or null, volume: bool, invert: bool }
function score(B, tf, opt) {
  const P = CFG.tf[tf], n = B.c.length, N = P.impulse;
  let dom = null;
  if (opt.dom) { const m = byT(opt.dom), r = B.t.map((t, i) => m.has(t) && m.get(t) ? B.c[i] / m.get(t) : null);
    dom = r.map((x, i) => i >= N && x != null && r[i - N] != null ? x / r[i - N] - 1 : null); }
  const S = C.signals(B, P, { dom, taker: null });
  if (!opt.volume) S.volume = new Array(n).fill(null);
  if (opt.invert) for (const k of C.KEYS) S[k] = S[k].map(x => x == null ? null : 100 - x);
  const sc = B.c.map((_, i) => C.combine(S, CFG.weights, i));
  return { S, sc };
}

function summary(B, S, sc, tf) {
  const n = B.c.length, i = n - 1, j = n - 2, W = CFG.weights, back = tf === '1D' ? 7 : 4;
  const used = C.KEYS.filter(k => S[k][i] != null), wsum = used.reduce((s, k) => s + W[k], 0);
  const r1 = x => x == null ? null : +x.toFixed(1), z = C.zone(sc[i], CFG.zones);
  let streak = 0; for (let k = i; k >= 0 && sc[k] != null && C.zone(sc[k], CFG.zones) === z; k--) streak++;
  const first = sc.findIndex(x => x != null);
  return { t: B.t[i], close: B.c[i], score: r1(sc[i]), prev: r1(sc[j]), wk: r1(sc[i - back]), zone: z, streak,
    from: first >= 0 ? B.t[first] : null, coverage: +wsum.toFixed(2),
    signals: C.KEYS.map(k => ({ key: k, score: r1(S[k][i]), prev: r1(S[k][j]), weight: W[k], used: S[k][i] != null ? +(W[k] / wsum).toFixed(4) : 0 })),
    spark: sc.slice(tf === '1D' ? -90 : -52).map(x => x == null ? null : Math.round(x)) };
}

const med = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
// Forward moves by label. T = bar times, lab = label per bar (null = skip), F = {name: Map time->close}, hs = horizons in bars
function fwdTable(T, lab, F, hs, order) {
  const rows = [...order, 'All'].map(name => {
    const r = { label: name, n: 0, cols: {} };
    for (const [fk, M] of Object.entries(F)) for (const h of hs) {
      const X = [];
      for (let i = 0; i + h < T.length; i++) { if (lab[i] == null || (name !== 'All' && lab[i] !== name)) continue;
        const a = M.get(T[i]), b = M.get(T[i + h]); if (a && b) X.push(b / a - 1); }
      r.n = Math.max(r.n, X.length);
      r.cols[fk + h] = X.length ? [+(med(X) * 100).toFixed(1), Math.round(X.filter(x => x > 0).length / X.length * 100), X.length] : null;
    }
    return r; });
  return rows.filter(r => r.n);
}

const RISK = ['Risk-off', 'Neutral', 'Risk-on'], LEAD = ['BTC leads', 'Mixed', 'Alts lead'];
// Owner's question (22 Dec 2026): buy when Risk is 25 or below, exit at 75 or above? Same forward test at those two levels.
const LEVELS = ['Risk 75 or above', 'Risk 25 to 75', 'Risk 25 or below'];
const level = v => v == null ? null : v >= 75 ? LEVELS[0] : v <= 25 ? LEVELS[2] : LEVELS[1];
const NAMES = { 'Risk-on|Alts lead': 'Alt season', 'Risk-on|Mixed': 'Risk-on', 'Risk-on|BTC leads': 'Risk-on, BTC-led',
  'Neutral|Alts lead': 'Rotation into alts', 'Neutral|Mixed': 'Neutral', 'Neutral|BTC leads': 'Rotation into BTC',
  'Risk-off|Alts lead': 'Risk-off, alts holding up', 'Risk-off|Mixed': 'Risk-off', 'Risk-off|BTC leads': 'Risk-off, flight to BTC' };
const ORDER = ['Alt season', 'Risk-on', 'Risk-on, BTC-led', 'Rotation into alts', 'Neutral', 'Rotation into BTC', 'Risk-off, alts holding up', 'Risk-off', 'Risk-off, flight to BTC'];
const axis = (v, L) => v == null ? null : v >= G.on ? L[2] : v <= G.off ? L[0] : L[1];
const regimeName = (r, a) => r == null || a == null ? null : NAMES[axis(r, RISK) + '|' + axis(a, LEAD)];

function build(md) {
  const raw = {};
  for (const g of G.list) raw[g.id] = g.sum ? (() => { const a = daily(md, g.sum[0]), b = daily(md, g.sum[1]); return a && b ? sumOf(a, b) : null; })() : daily(md, g.id);
  const btc = daily(md, 'BTC'), alt = daily(md, G.alt.forward), ratios = G.alt.ratios.map(([a, b]) => { const A = daily(md, a), B = daily(md, b); return A && B ? ratioOf(A, B) : null; });
  const out = { gauges: {}, hist: {}, missing: [] };
  const sc = { '1D': {}, '1W': {} };   // id -> Map time -> score
  for (const g of G.list) {
    const D = raw[g.id]; if (!D || D.t.length < 60) { out.missing.push(g.id); continue; }
    out.gauges[g.id] = {}; out.hist[g.id] = {};
    for (const tf of ['1D', '1W']) {
      const B = tf === '1D' ? D : C.toWeek(D), BTC = btc && (tf === '1D' ? btc : C.toWeek(btc));
      const { S, sc: s } = score(B, tf, { dom: g.dom ? BTC : null, volume: g.kind === 'cap', invert: !!g.invert });
      out.gauges[g.id][tf] = summary(B, S, s, tf);
      const first = s.findIndex(x => x != null), H = [];
      if (first >= 0) for (let k = first; k < B.c.length; k++) H.push([B.t[k], s[k] == null ? null : +s[k].toFixed(1), +B.c[k].toPrecision(6)]);
      out.hist[g.id][tf] = { hist: H };
      sc[tf][g.id] = new Map(B.t.map((t, k) => [t, s[k]]));
    }
  }
  // Regime on each timeframe, on the market gauge's bar times
  out.regime = {};
  for (const tf of ['1D', '1W']) {
    const M = raw[G.market]; if (!M) continue;
    const B = tf === '1D' ? M : C.toWeek(M), T = B.t, RS = ratios.map(R => R && (tf === '1D' ? R : C.toWeek(R)));
    const rMaps = RS.map(R => { if (!R) return new Map(); const s = score(R, tf, { dom: null, volume: false, invert: false }).sc; return new Map(R.t.map((t, k) => [t, s[k]])); });
    const ema = (a, n) => { if (!(n > 1)) return a; const k = 2 / (n + 1); let e = null; return a.map(x => { if (x == null) { e = null; return null; } e = e == null ? x : x * k + e * (1 - k); return e; }); };
    const sm = (G.smooth || {})[tf];
    const risk = ema(T.map(t => { const v = G.risk.map(id => sc[tf][id] && sc[tf][id].get(t)).filter(x => x != null); return v.length >= G.risk_min ? v.reduce((a, b) => a + b, 0) / v.length : null; }), sm);
    const alts = ema(T.map(t => { const v = rMaps.map(m => m.get(t)); return v.some(x => x == null) ? null : v.reduce((a, b) => a + b, 0) / v.length; }), sm);
    const lab = T.map((_, i) => regimeName(risk[i], alts[i]));
    const i = T.length - 1, t = T[i];
    let streak = 0; for (let k = i; k >= 0 && lab[k] === lab[i]; k--) streak++;
    // spells: how long a regime lasts once it starts, and how often it changes
    const sp = []; let cur = null, len = 0; lab.forEach(x => { if (x == null) { cur = null; len = 0; return; } if (x === cur) len++; else { if (cur) sp.push(len); cur = x; len = 1; } });
    const firstR = lab.findIndex(x => x != null), yrs = firstR >= 0 ? (T[i] - T[firstR]) / (365.25 * DAY) : 0;
    const F = { btc: byT(tf === '1D' ? btc : C.toWeek(btc)), alt: byT(tf === '1D' ? alt : C.toWeek(alt)), ratio: byT(RS[RS.length - 1]) };
    const hs = CFG.tf[tf].horizons;
    const parts = G.risk.map(id => ({ id, score: sc[tf][id] && sc[tf][id].get(t) != null ? +sc[tf][id].get(t).toFixed(1) : null }));
    out.regime[tf] = {
      t, risk: risk[i] == null ? null : +risk[i].toFixed(1), alts: alts[i] == null ? null : +alts[i].toFixed(1), name: lab[i], streak,
      risk_axis: axis(risk[i], RISK), lead_axis: axis(alts[i], LEAD),
      ratios: G.alt.ratios.map(([a, b], k) => ({ id: a + '/' + b, score: rMaps[k].get(t) == null ? null : +rMaps[k].get(t).toFixed(1) })), smooth: sm || 1, parts,
      agree: { on: parts.filter(p => p.score != null && p.score >= G.on).length, off: parts.filter(p => p.score != null && p.score <= G.off).length, n: parts.filter(p => p.score != null).length },
      prev: lab[i - 1] || null, changes_per_year: yrs ? +(sp.length / yrs).toFixed(1) : null, median_spell: sp.length ? med(sp) : null,
      from: firstR >= 0 ? T[firstR] : null, bars: lab.filter(x => x != null).length,
      hist: T.map((tt, k) => [tt, risk[k] == null ? null : +risk[k].toFixed(1), alts[k] == null ? null : +alts[k].toFixed(1), lab[k] == null ? null : ORDER.indexOf(lab[k])]).filter(h => h[1] != null || h[2] != null),
      bt: { h: hs, rows: fwdTable(T, lab, F, hs, ORDER), risk_rows: fwdTable(T, risk.map(x => axis(x, RISK)), F, hs, RISK.slice().reverse()),
            lead_rows: fwdTable(T, alts.map(x => axis(x, LEAD)), F, hs, LEAD.slice().reverse()) }
    };
    const lv = risk.map(level);   // spells = separate stretches at that level (the bars inside one stretch overlap, so they are not independent)
    // level_recent = the same from 2022 on (after the 2021 top): the 2017 and 2021 runs carry most of the full-history result
    const lvTable = L => fwdTable(T, L, F, hs, LEVELS).map(r => Object.assign(r, { spells: r.label === 'All' ? null : L.filter((x, k) => x === r.label && L[k - 1] !== x).length }));
    out.regime[tf].bt.level_rows = lvTable(lv);
    out.regime[tf].bt.level_recent = lvTable(lv.map((x, k) => T[k] >= Date.UTC(2022, 0, 1) / 1000 ? x : null));
    // per gauge: what the whole market (TOTALES) did after each zone of that gauge
    const MK = { mkt: byT(B) };
    for (const id of Object.keys(out.gauges)) {
      const m = sc[tf][id]; out.hist[id][tf].bt = { h: hs, rows: fwdTable(T, T.map(tt => m.has(tt) ? C.zone(m.get(tt), CFG.zones) : null), MK, hs, C.ZONES) };
      const rr = out.hist[id][tf].bt.rows, k = 'mkt' + hs[hs.length - 1], all = rr.find(r => r.label === 'All'), get = z => { const r = rr.find(x => x.label === z); return r && r.cols[k] ? r.cols[k][0] : null; };
      out.gauges[id][tf].edge = all && all.cols[k] ? { ef: get('Extreme fear'), eg: get('Extreme greed'), all: all.cols[k][0], h: hs[hs.length - 1] } : null;
    }
  }
  return out;
}

module.exports = { build, score, regimeName, level, LEVELS, sumOf, ratioOf, daily, ORDER, G };

if (require.main === module) {
  const MD = path.resolve(process.argv[2] || 'md'), DIR = path.join(ROOT, 'public', 'btc-valuation'), SUB = path.join(DIR, 'gauges');
  const R = build(MD);
  if (!Object.keys(R.gauges).length || !R.regime['1D']) { console.error('::warning::Market gauges F&G: nothing could be built; last good gauges.json kept.'); process.exit(0); }
  const put = (f, o) => { const b = JSON.stringify(o); if (fs.existsSync(f) && fs.readFileSync(f, 'utf8') === b) return 0; fs.writeFileSync(f, b); return 1; };
  fs.mkdirSync(SUB, { recursive: true });
  let changed = 0;
  for (const [id, h] of Object.entries(R.hist)) changed += put(path.join(SUB, id.replace(/[^A-Za-z0-9.]/g, '_') + '.json'), h);
  const reg = {}, regHist = {};
  for (const [tf, x] of Object.entries(R.regime)) { const y = Object.assign({}, x); regHist[tf] = y.hist; delete y.hist; reg[tf] = y; }
  changed += put(path.join(SUB, 'REGIME.json'), regHist);
  const doc = { about: 'Market gauges Fear & Greed (CFGI method, 1D and 1W; stablecoin dominance inverted) and the combined market regime. See build/gauges.js.',
    list: G.list.map(g => ({ id: g.id, label: g.label, kind: g.kind, invert: !!g.invert, read: g.read || null, sum: g.sum || null })),
    risk: G.risk, on: G.on, off: G.off, market: G.market, regimes: ORDER, zones: CFG.zones, missing: R.missing, gauges: R.gauges, regime: reg };
  changed += put(path.join(DIR, 'gauges.json'), doc);
  if (!changed) { console.log('Market gauges F&G: unchanged.'); process.exit(0); }
  console.log(`Market gauges F&G: ${Object.keys(R.gauges).length} gauges${R.missing.length ? ' (missing ' + R.missing.join(', ') + ')' : ''}. ` +
    Object.entries(R.gauges).map(([id, x]) => `${id} ${x['1D'].score}/${x['1W'].score}`).join(', ') +
    `. Regime 1D: ${reg['1D'].name} (risk ${reg['1D'].risk}, alts ${reg['1D'].alts}); 1W: ${reg['1W'] && reg['1W'].name}.`);
}
