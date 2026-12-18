/* BTC Valuation checks (run by the workflow after build/valuation.js, and locally: node tests/valuation.js <market-data checkout>).
   1. Every pair has 4H, 1D, a price and a score in -100..100 with the right verdict.
   2. With a Market-Data checkout: the newest 4H BTC/coin close equals BTCUSDT close / coin close for that candle (exact). */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..'), MD = process.argv[2] && path.resolve(process.argv[2]);
const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'valuation.json'), 'utf8'));
const d = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'btc-valuation', 'data.json'), 'utf8'));
let fail = 0; const bad = m => { fail++; console.error('FAIL ' + m); };
const verdict = s => s >= 60 ? 'Cheap' : s >= 20 ? 'Getting cheaper' : s > -20 ? 'Neutral' : s > -60 ? 'Getting pricier' : 'Expensive';
const last = (sid) => { const f = path.join(MD, 'data', sid.split('/')[0], sid.split('/')[1] + '_' + sid.split('/')[2] + '.csv');
  const L = fs.readFileSync(f, 'utf8').trim().split('\n'), m = new Map(); L.slice(1).forEach(l => { const r = l.split(','); m.set(+r[0], +r[4]); }); return m; };
const btc4 = MD ? last(CFG.btc + '/4H') : null;
for (const p of CFG.pairs) { const c = d.coins[p.sym]; if (!c) { bad(p.sym + ': missing'); continue; }
  if (!c.tf['4H'] || !c.tf['1D'] || !isFinite(c.price) || !(c.price > 0)) bad(p.sym + ': missing 4H/1D/price');
  if (!c.val || c.val.score < -100 || c.val.score > 100 || c.val.verdict !== verdict(c.val.score)) bad(p.sym + ': bad score/verdict');
  if (c.tf['8H'] == null || c.tf['12H'] == null) bad(p.sym + ': no 8H/12H');
  if (btc4) { const x = c.tf['4H'], m = last(p.coin + '/4H'); const want = btc4.get(x.t) / m.get(x.t);
    if (!(Math.abs(x.close / want - 1) < 1e-9)) bad(p.sym + ': 4H close ' + x.close + ' is not BTC/coin ' + want); } }
const S = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'btc-valuation', 'sma.json'), 'utf8'));
for (const p of CFG.pairs) { const a = S.assets.find(x => x.id === p.sym); if (!a) { bad(p.sym + ': no SMA row'); continue; }
  if (a.rows.length !== CFG.sma.smas.length || !(a.price > 0)) bad(p.sym + ': SMA card incomplete');
  if (c0(p.sym) && Math.abs(a.price / c0(p.sym) - 1) > 1e-9) bad(p.sym + ': SMA price ' + a.price + ' differs from the structure price ' + c0(p.sym));
  for (const k of ['D', 'Df', 'W', 'Wf']) if (!a.gx || !a.gx[k]) bad(p.sym + ': no golden/death cross ' + k); }
function c0(s) { return d.coins[s] && d.coins[s].price; }
console.log(fail ? fail + ' check(s) failed' : `Valuation OK: ${CFG.pairs.length} BTC/coin pairs complete, SMA tab complete${btc4 ? ', closes equal BTCUSDT ÷ coin USDT' : ''}.`);
process.exit(fail ? 1 : 0);
