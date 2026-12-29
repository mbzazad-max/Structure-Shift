/* Fear & Greed email alerts. Runs after build/cfgi.js and build/gauges.js and reads their output (closed candles only):
   public/btc-valuation/cfgi/<SYM>.json (coins) and public/btc-valuation/gauges/<ID>.json (market gauges, "+" written "_").
   Rules in config/valuation.json cfgi.alert.rules:
   - 20 Dec 2026 (owner: "in Fear & Greed dashboard for BTC in Daily & weekly i need email when greed goes to above 70"):
     BTC 1D and 1W above 70, re-armed at 65. BTC since 2018: ~5 daily and ~1.5 weekly emails a year.
   - 21 Dec 2026 (owner: "alert for usdt.d & (usdt.d+usdc.d) for D/W when they reaches greed & fear zones ... greed zone around 75
     & fear zone 25"): USDT.D and USDT.D+USDC.D 1D and 1W above 75 (re-armed at 70) and below 25 (re-armed at 30).
     These are the board's inverted scores: greed = stablecoin dominance falling, fear = rising. Since 2016 / 2020 about
     6-7 daily and 2-3 weekly emails a year per gauge and zone.
   How a rule fires: a closed bar's score past `level` while the rule is armed sends one email and disarms it; it re-arms only
   when a closed bar is back past `rearm`, so a wobble around the level does not send a stream of emails.
   Only bars newer than the last one checked are looked at (history/fg_alerts.json), so a rebuild never repeats an email, and
   a bar counts only once its period is over (a candle in progress is never read). A new rule's first run walks the whole
   history to set the armed state and sends nothing.
   Each email carries the past record of the same signal: how BTC moved over the next 30 / 90 days (1W: 4 / 13 weeks).
   - 29 Dec 2026 (owner: "i also need email alerts" for the short-term BTC risk): runRisk() reads public/btc-valuation/risk.json
     (built just before, closed daily candles) and sends one email for each new bull or bear sign, about 3 to 4 a year.
     The first run only notes the last day and sends nothing. The email says the signs are under test and not proven.
   Output: fg_alerts.json in the repo root (not committed), [{title, body}]; the workflow opens one GitHub issue per alert. */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const VAL = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'valuation.json'), 'utf8'));
const CFG = VAL.cfgi, A = CFG.alert;
const DIR = path.join(ROOT, 'public', 'btc-valuation');
const { zone } = require('./cfgi');
const DAY = 86400, PERIOD = { '1D': DAY, '1W': 7 * DAY };

const dd = t => new Date(t * 1000).toISOString().slice(0, 10);
const fmt = v => v == null || !isFinite(v) ? '–' : v >= 1000 ? '$' + Math.round(v).toLocaleString('en-US') : '$' + v.toFixed(v >= 1 ? 2 : 4);
const pct = v => v == null ? '–' : (v >= 0 ? '+' : '') + v.toFixed(1) + '%';
const med = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const fileOf = (R, id) => path.join(R.src === 'gauges' ? 'gauges' : 'cfgi', id.replace(/\+/g, '_') + '.json');
const keyOf = (R, id, tf) => R.src === 'cfgi' && R.side === 'above' && R.level === 70 ? id + '|' + tf : `${R.src}:${id}|${tf}|${R.side}${R.level}`;   // BTC keeps its 20 Dec key
const label = id => { const g = ((VAL.gauges || {}).list || []).find(x => x.id === id); return g ? `${id} (${g.label})` : id; };

// Walk bars [t, score, close] from `armed`; returns the bars that fired and the armed state after the last bar.
function walk(bars, armed, R) {
  const hits = [], past = s => R.side === 'below' ? s < R.level : s > R.level, back = s => R.side === 'below' ? s >= R.rearm : s <= R.rearm;
  for (let i = 0; i < bars.length; i++) {
    const s = bars[i][1];
    if (s == null) continue;
    if (armed && past(s)) { hits.push(i); armed = false; } else if (!armed && back(s)) armed = true;
  }
  return { hits, armed };
}

// Past record of the signal: BTC's move h bars after each past firing (BTC closes by bar time, same timeframe).
function record(hist, R, btc, hs, step) {
  const { hits } = walk(hist, true, R);
  return { total: hits.length, from: hist.length ? hist[0][0] : null, rows: hs.map(h => {
    const F = []; for (const i of hits) { const a = btc.get(hist[i][0]), b = btc.get(hist[i][0] + h * step); if (a && b) F.push(b / a - 1); }
    return { h, n: F.length, med: F.length ? med(F) * 100 : null, up: F.length ? Math.round(F.filter(x => x > 0).length / F.length * 100) : null };
  }) };
}

function run(statePath, outPath, now, dir = DIR, nowT = Math.floor(Date.now() / 1000)) {
  let st = { seen: {}, log: [] };
  try { st = JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch (e) { /* first run */ }
  st.seen = st.seen || {};
  const out = [], load = f => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { return null; } };
  const btcDet = load(path.join('cfgi', 'BTC.json')) || {};
  for (const R of A.rules) for (const id of R.ids) {
    const det = load(fileOf(R, id));
    if (!det) { console.log(`F&G alert: no ${fileOf(R, id)}, skipped.`); continue; }
    for (const tf of R.tfs) {
      const step = PERIOD[tf], hist = ((det[tf] && det[tf].hist) || []).filter(b => b[0] + step <= nowT);   // closed bars only
      if (!hist.length) continue;
      const key = keyOf(R, id, tf), S = st.seen[key], last = hist[hist.length - 1];
      if (!S) {   // first run of this rule: set the armed state from the whole history, no email
        const w = walk(hist, true, R);
        st.seen[key] = { t: last[0], armed: w.armed };
        console.log(`F&G alert ${key}: started at ${dd(last[0])}, score ${last[1]}, ${w.armed ? 'armed' : 'waiting for a close back past ' + R.rearm}.`);
        continue;
      }
      const fresh = hist.filter(b => b[0] > S.t);
      if (!fresh.length) continue;
      const w = walk(fresh, S.armed, R);
      S.t = fresh[fresh.length - 1][0]; S.armed = w.armed;
      if (!w.hits.length) continue;
      const b = fresh[w.hits[w.hits.length - 1]], i = hist.findIndex(x => x[0] === b[0]), prev = i > 0 ? hist[i - 1] : null;
      const W = tf === '1W', unit = W ? 'week' : 'day', hs = CFG.tf[tf].horizons, z = zone(b[1], CFG.zones), gauge = R.src === 'gauges';
      const btcH = (btcDet[tf] && btcDet[tf].hist) || [], btc = new Map(btcH.map(x => [x[0], x[2]])), btcNow = btc.get(b[0]);
      const other = R.tfs.filter(x => x !== tf).map(x => { const h = ((det[x] && det[x].hist) || []).filter(y => y[0] + PERIOD[x] <= nowT), l = h[h.length - 1]; return l ? `${x} score ${l[1]} (${dd(l[0])})` : null; }).filter(Boolean);
      const rec = record(hist.slice(0, i), R, btc, hs, step);
      const recRows = rec.rows.map(r => `| ${r.h} ${unit}s later | ${r.n} | ${pct(r.med)} | ${r.up == null ? '–' : r.up + '%'} |`).join('\n');
      const verb = R.side === 'below' ? 'below' : 'above';
      const what = gauge ? `${R.name} (${verb} ${R.level})` : `${verb} ${R.level}`;
      S.last = { t: b[0], score: b[1], close: b[2], at: now };
      out.push({ title: `${id} Fear & Greed ${tf} ${what}: ${b[1]} (${z})`, body:
`**${label(id)} ${W ? 'weekly' : 'daily'} Fear & Greed closed at ${b[1]} (${z}), ${verb} ${R.level}.**

${W ? 'Week starting' : 'Day'} ${dd(b[0])}: score ${b[1]}${prev ? ` (previous ${unit} ${prev[1]})` : ''}, ${gauge ? `${id} at ${(+b[2]).toFixed(2)}%` : `${id} close ${fmt(b[2])}`}${gauge && btcNow ? `, BTC ${fmt(btcNow)}` : ''}.${other.length ? ' Latest ' + other.join(', ') + '.' : ''}
${gauge ? `\nThis score is inverted, as on the board: ${R.side === 'below' ? `fear = ${id} rising hard (money hiding in stablecoins)` : `greed = ${id} falling hard (money leaving stablecoins for crypto)`}.\n` : ''}
Past record of this signal since ${rec.from ? dd(rec.from).slice(0, 4) : '–'} (the first close ${verb} ${R.level} of a run; ${rec.total} past cases), BTC's move afterwards:

| After | Cases | BTC median move | BTC went up |
|---|---|---|---|
${recRows}

Not advice.
You will get the next ${id} ${tf} ${gauge ? R.name + ' ' : ''}email after the score closes ${R.side === 'below' ? 'at or above' : 'at or below'} ${R.rearm} and then ${verb} ${R.level} again.

Board: ${R.board}

@${A.mention}` });
      console.log('F&G alert: ' + out[out.length - 1].title);
    }
  }
  st.log = (st.log || []).concat(out.map(x => ({ at: now, title: x.title }))).slice(-200);
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  fs.writeFileSync(statePath, JSON.stringify(st, null, 1) + '\n');
  try { fs.unlinkSync(outPath); } catch (e) {}
  if (out.length) fs.writeFileSync(outPath, JSON.stringify(out));
  return out;
}

// Short-term BTC risk signs: one email per sign on a day newer than the last one checked. Call after run(); adds to its output file.
function runRisk(statePath, outPath, now, dir = DIR) {
  let D = null, st = { seen: {}, log: [] }, all = [];
  try { D = JSON.parse(fs.readFileSync(path.join(dir, 'risk.json'), 'utf8')); } catch (e) { /* not built */ }
  if (!D || !D.short) { console.log('BTC short-term risk alert: no reading, skipped.'); return []; }
  try { st = JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch (e) { /* first run */ }
  st.seen = st.seen || {};
  const S = D.short, key = 'risk:BTC|1D|short', seen = st.seen[key], name = { bull: 'bull-market', bear: 'bear-market' };
  if (!seen) { st.seen[key] = { t: D.t }; console.log(`BTC short-term risk alert: started at ${dd(D.t)}.`); }
  else if (D.t > seen.t) {
    for (const q of S.signs.filter(x => x.t > seen.t)) {
      const h = S.hist.find(x => x[0] === q.t), R = S.record.find(x => x.type === q.type), U = S.unseen;
      seen.last = { t: q.t, type: q.type, price: q.price, at: now };
      all.push({ title: `BTC short-term risk: ${name[q.type]} bottom sign at ${fmt(q.price)} (under test)`, body:
`**BTC gave a ${name[q.type]} sign of a possible local bottom at the ${dd(q.t)} close, ${fmt(q.price)}.**

${q.type === 'bull' ? `The short-term risk closed at ${h[1].toFixed(2)}, under ${S.low} for the first time since it was last over 0.5, in a bull market.` : `The short-term risk had been under ${S.low}, and BTC has now closed at least 10% above its 30-day lowest close, in a bear market. The score is ${h[1].toFixed(2)}.`}

**Under test, not proven. Do not buy on it alone.** ${q.type === 'bull' ? 'In past prices this sign did only slightly better than any bull-market day.' : 'This rule was picked on the same past prices shown here, and on 28 other coins it did worse than any day.'}

| Since ${S.from.slice(0, 4)} | Signs | BTC closed +10% before -10% |
|---|---|---|
| ${name[q.type][0].toUpperCase() + name[q.type].slice(1)} signs | ${R.n} | ${R.hit}% |
| Any ${name[q.type]} day | | ${R.any}% |
| All new signs since ${S.unseen_from} | ${U.n} | ${U.hit == null ? 'not decided yet' : U.hit + '%'} |

The worst fall in the 30 days after a past sign was ${Math.min(...S.signs.map(x => x.worst == null ? 0 : x.worst))}%.

Not advice. The next email comes with the next new sign, about ${S.per_year} a year on average.

Board: https://dashboards.mbzazad.workers.dev/fear-greed/#risk (choose Short term)

@${A.mention}` });
      console.log('BTC short-term risk alert: ' + all[all.length - 1].title);
    }
    seen.t = D.t;
  }
  st.log = (st.log || []).concat(all.map(x => ({ at: now, title: x.title }))).slice(-200);
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  fs.writeFileSync(statePath, JSON.stringify(st, null, 1) + '\n');
  if (all.length) { let o = []; try { o = JSON.parse(fs.readFileSync(outPath, 'utf8')); } catch (e) { /* none from run() */ } fs.writeFileSync(outPath, JSON.stringify(o.concat(all))); }
  return all;
}

module.exports = { run, runRisk, walk, record, fileOf, keyOf, A, PERIOD };

if (require.main === module) {
  if (!A || !A.rules) { console.log('F&G alert: no cfgi.alert.rules in config/valuation.json.'); process.exit(0); }
  const at = [path.join(ROOT, 'history', 'fg_alerts.json'), path.join(ROOT, 'fg_alerts.json'), new Date().toISOString().slice(0, 16) + 'Z'];
  const n = run(...at).concat(runRisk(...at));
  if (!n.length) console.log('F&G alert: nothing new.');
}
