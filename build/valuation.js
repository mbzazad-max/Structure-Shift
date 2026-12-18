#!/usr/bin/env node
/* BTC Valuation board build (owner request 18 Dec 2026). Runs on GitHub after build/build.js (same workflow).
   usage: node build/valuation.js <market-data checkout> [--force]
   For every pair in config/valuation.json it makes BTC/<coin> candles (how many coins one BTC buys) from Market-Data's
   Binance BTCUSDT and <coin>USDT candles of the same open time, then runs the Structure Shift engine (public/ms.js) on them:
   1H, 2H (from 1H), 4H, 8H and 12H (from 4H), 1D and 1W (from 1D), exactly as for the coins on the main board.
   Reading: bullish BTC/coin structure = one BTC buys more of the coin = the coin is getting cheaper against BTC (buy the coin);
   bearish = the coin is getting pricier against BTC (sell it back to BTC). The score weighs each timeframe's structure.
   Writes public/btc-valuation/data.json and public/btc-valuation/freshness.json. Skips when no input changed (unless --force);
   a pair that cannot be built keeps its last good version. BUILD_NOW=<unix s> overrides the clock (tests). */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const MS = require(path.join(ROOT, 'public', 'ms.js'));
const MD = path.resolve(process.argv[2] || 'md');
const FORCE = process.argv.includes('--force');
const NOW = +process.env.BUILD_NOW || Math.floor(Date.now() / 1000);
const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'valuation.json'), 'utf8'));
const DIR = path.join(ROOT, 'public', 'btc-valuation');
const OUT = path.join(DIR, 'data.json'), FRESH = path.join(DIR, 'freshness.json');
const PERIOD = { '1H': 3600, '4H': 14400, '1D': 86400 };
const LOG_MAX = 500, W = CFG.estimator.w, WT = CFG.weights;
const TFS = ['1H', '2H', '4H', '8H', '12H', '1D', '1W'];

const readJSON = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return d; } };
const man = (readJSON(path.join(MD, 'manifest.json'), {}).series) || {};
function readCsv(sid) {
  const [source, symbol, tf] = sid.split('/');
  const f = path.join(MD, 'data', source, `${symbol}_${tf}.csv`);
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
// BTC/coin candles from two USDT candles with the same open time. Open and close are exact; the ratio's intrabar
// high/low is estimated (config estimator): mostly BTC high / coin high, leaning 20% toward BTC high / coin low.
function ratio(A, X) {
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
// Valuation score -100..+100: weighted structure of every timeframe (+1 bullish BTC/coin = coin cheaper, -1 bearish)
function valuation(res) {
  let s = 0, w = 0, up = 0, n = 0;
  for (const tf of TFS) { const x = res.tf[tf]; if (!x) continue; const d = x.structure === 'Bullish' ? 1 : x.structure === 'Bearish' ? -1 : 0;
    s += d * WT[tf]; w += WT[tf]; n++; if (d > 0) up++; }
  const score = w ? Math.round(s / w * 100) : 0;
  const verdict = score >= 60 ? 'Cheap' : score >= 20 ? 'Getting cheaper' : score > -20 ? 'Neutral' : score > -60 ? 'Getting pricier' : 'Expensive';
  return { score, verdict, bull: up, n };
}

// ---------- inputs fingerprint ----------
const used = [];
for (const p of CFG.pairs) for (const tf of CFG.tfs) used.push(CFG.btc + '/' + tf, p.coin + '/' + tf);
const uniq = [...new Set(used)];
const finger = uniq.map(sid => sid + ':' + ((man[sid] && man[sid].last_open) || 0)).join('|') + '|w' + W;
const prev = readJSON(OUT, null);
if (!FORCE && prev && prev.meta && prev.meta.inputs === finger) {
  console.log('Valuation: inputs unchanged since the last build; nothing to do.');
  process.exit(0);
}

// ---------- build ----------
const BTC = {}; for (const tf of CFG.tfs) BTC[tf] = readCsv(CFG.btc + '/' + tf);
const coins = {}, kept = [];
let nOk = 0, events = [];
for (const p of CFG.pairs) {
  const keepOld = why => { kept.push({ sym: p.sym, id: p.sym, why }); if (prev && prev.coins && prev.coins[p.sym]) coins[p.sym] = prev.coins[p.sym]; };
  try {
    const R = {}; for (const tf of CFG.tfs) R[tf] = ratio(BTC[tf], readCsv(p.coin + '/' + tf));
    if (!R['4H']) { keepOld('no 4H candles in Market-Data'); continue; }
    const B1 = R['1H'], B4 = R['4H'], BD = R['1D'];
    const res = MS.analyze(p.sym, B4, BD || MS.toDay(B4), NOW, {
      B1, B2: B1 ? MS.to2H(B1) : null, B8: MS.to8H(B4), B12: MS.to12H(B4),
      symbol: 'BINANCE:BTCUSDT/BINANCE:' + p.coin.split('/')[1], source: 'Binance BTCUSDT ÷ ' + p.coin.split('/')[1]
    });
    if (!res.tf['4H']) { keepOld('fewer than 30 closed 4H candles'); continue; }
    for (const t in res.tf) delete res.tf[t].flipq;   // fake-out tags were studied on USDT pairs only
    res.kind = 'pair'; res.pair = 'BTC/' + p.sym; res.val = valuation(res);
    const old = prev && prev.coins && prev.coins[p.sym];
    if (old) {
      events = events.concat(MS.diff(old, res, NOW));
      if (old.val && old.val.verdict !== res.val.verdict) events.push({ t: NOW, sym: p.sym, tf: 'All', type: 'valuation', from: old.val.verdict, to: res.val.verdict,
        note: 'score ' + old.val.score + ' → ' + res.val.score });
    }
    coins[p.sym] = res; nOk++;
  } catch (e) { keepOld('engine error: ' + e.message); }
}
for (const e of events) e.id = ('e_' + e.t + '_' + e.sym + '_' + e.tf + '_' + e.type).replace(/[^A-Za-z0-9_\-]/g, '_');
const log = events.concat((prev && prev.events) || []).sort((a, b) => b.t - a.t).slice(0, LOG_MAX);
if (!nOk) { console.error('::error::Valuation: no pair could be built; the last good board is kept.'); process.exit(1); }

const iso = new Date(NOW * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
const btcPx = BTC['1H'] ? BTC['1H'].c[BTC['1H'].c.length - 1] : null;
fs.mkdirSync(DIR, { recursive: true });
fs.writeFileSync(OUT, JSON.stringify({
  meta: { built: NOW, generated: iso, n: Object.keys(coins).length, order: CFG.pairs.map(p => p.sym), kept, inputs: finger, btc: btcPx, weights: WT,
          source: 'GitHub build from Market-Data (Binance BTCUSDT and <coin>USDT, ratio per candle)' },
  coins, events: log
}));
const series = uniq.map(sid => {
  const m = man[sid] || {}, [source, symbol, tf] = sid.split('/'), B = readCsv(sid), built = B ? B.t[B.t.length - 1] : null;
  return { id: sid, series: sid, source, symbol: m.symbol || symbol, tf, period_s: PERIOD[tf], built_from: built, last_open: built,
           rows: B ? B.t.length : 0, last_close: built != null ? built + PERIOD[tf] : null, fetched_at: m.fetched_at || null };
});
fs.writeFileSync(FRESH, JSON.stringify({ generated: iso, checked_at: NOW, series, kept,
  last_result: `Built ${nOk} of ${CFG.pairs.length} BTC pairs, ${events.length} status change${events.length === 1 ? '' : 's'}.` }, null, 1));
console.log(`Valuation: built ${nOk} of ${CFG.pairs.length} pairs (${kept.length} kept), ${events.length} status changes, log ${log.length}.`);
if (kept.length) console.log('Kept: ' + kept.map(k => k.sym + ' (' + k.why + ')').join('; '));

// ---------- SMA tab (19 Dec 2026): the SMA Status board's own build on BTC/coin daily closes ----------
// A scratch Market-Data-shaped folder gets BTC/<coin> close-only CSVs (1D, 1H; closes are exact ratios), a scratch root gets the
// byte-identical SMA Status build (reference/sma-status/build.js) and a config with one row per pair; its data.json becomes
// public/btc-valuation/sma.json. Same rules as SMA Status: SMAs from closed candles, price = the newest closed 1H ratio close.
{
  const os = require('os'), { execFileSync } = require('child_process');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'btcval-sma-'));
  const md = path.join(tmp, 'md'), root = path.join(tmp, 'root');
  for (const d of [path.join(md, 'data', 'ratio'), path.join(root, 'build'), path.join(root, 'config'), path.join(root, 'public')]) fs.mkdirSync(d, { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'reference', 'sma-status', 'build.js'), path.join(root, 'build', 'build.js'));
  const assets = [];
  for (const p of CFG.pairs) {
    const sym = p.coin.split('/')[1], id = 'BTC_' + p.sym; let ok = false;
    for (const tf of ['1D', '1H']) {
      const A = BTC[tf], X = readCsv(p.coin + '/' + tf); if (!A || !X) continue;
      const m = new Map(); X.t.forEach((t, i) => m.set(t, X.c[i]));
      const lines = ['time,open,high,low,close,volume'];
      A.t.forEach((t, i) => { const x = m.get(t); if (x > 0) { const r = A.c[i] / x; lines.push(`${t},${r},${r},${r},${r},0`); } });
      fs.writeFileSync(path.join(md, 'data', 'ratio', `${id}_${tf}.csv`), lines.join('\n') + '\n'); if (tf === '1D') ok = true;
    }
    if (ok) assets.push({ id: p.sym, name: 'BTC/' + p.sym, sub: 'BTCUSDT ÷ ' + sym + ' · Binance', cat: 'pair', kind: 'mix', d1: `ratio/${id}/1D`, h1: `ratio/${id}/1H` });
  }
  fs.writeFileSync(path.join(root, 'config', 'assets.json'), JSON.stringify({ categories: [{ id: 'pair', title: 'BTC/coin pairs' }], smas: CFG.sma.smas, sources: {}, assets }));
  try {
    execFileSync(process.execPath, [path.join(root, 'build', 'build.js'), md, path.join(tmp, 'sd'), '--force', '--now=' + NOW], { stdio: 'inherit' });
    const S = JSON.parse(fs.readFileSync(path.join(root, 'public', 'data.json'), 'utf8'));
    S.order = CFG.pairs.map(p => p.sym); S.source = CFG.sma.source; S.btc = btcPx;
    fs.writeFileSync(path.join(DIR, 'sma.json'), JSON.stringify(S));
    console.log(`Valuation SMA: ${S.assets.length} pairs, ${S.errors.length} error(s).`);
  } catch (e) { console.error('::warning::Valuation SMA tab not rebuilt (last good sma.json kept): ' + e.message); }
  fs.rmSync(tmp, { recursive: true, force: true });
}
