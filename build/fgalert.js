/* Fear & Greed email alert (owner request 20 Dec 2026: "in Fear & Greed dashboard for BTC in Daily & weekly i need email when
   greed goes to above 70"). Runs after build/cfgi.js and reads its output, public/btc-valuation/cfgi/<SYM>.json (closed candles only).
   - Fires when a closed 1D (or 1W) bar's score is above config/valuation.json cfgi.alert.above (70) while the alert is armed.
   - One email per run above 70: after an email the alert re-arms only when a closed bar scores at or below `rearm` (65).
     On BTC's history since 2018 that turns 59 daily emails (re-arm at 70, ~7 a year) into 42 (~5 a year); weekly stays 10.
   - Only bars newer than the last one checked are looked at (history/fg_alerts.json), so a rebuild never repeats an email.
     The first run walks the whole history to set the armed state and sends nothing.
   - The email carries the past record of the same signal (first close above 70 of a run, same re-arm rule) on that coin's own history:
     how BTC moved over the next 30 / 90 days (1W: 4 / 13 weeks).
   Output: fg_alerts.json in the repo root (not committed), [{title, body}]; the workflow opens one GitHub issue per alert. */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'valuation.json'), 'utf8')).cfgi;
const A = CFG.alert;
const DIR = path.join(ROOT, 'public', 'btc-valuation');
const { zone } = require('./cfgi');

const dd = t => new Date(t * 1000).toISOString().slice(0, 10);
const fmt = v => v == null || !isFinite(v) ? '–' : v >= 1000 ? '$' + Math.round(v).toLocaleString('en-US') : '$' + v.toFixed(v >= 1 ? 2 : 4);
const pct = v => v == null ? '–' : (v >= 0 ? '+' : '') + v.toFixed(1) + '%';
const med = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// Walk bars [t, score, close] from `armed`; returns the crossings and the armed state after the last bar.
function walk(bars, armed, above, rearm) {
  const hits = [];
  for (let i = 0; i < bars.length; i++) {
    const s = bars[i][1];
    if (s == null) continue;
    if (armed && s > above) { hits.push(i); armed = false; } else if (!armed && s <= rearm) armed = true;
  }
  return { hits, armed };
}

// Past record of the signal: forward return of the close h bars after each past crossing.
function record(hist, above, rearm, hs) {
  const { hits } = walk(hist, true, above, rearm);
  return hs.map(h => {
    const F = hits.filter(i => i + h < hist.length).map(i => hist[i + h][2] / hist[i][2] - 1);
    return { h, n: F.length, med: F.length ? med(F) * 100 : null, up: F.length ? Math.round(F.filter(x => x > 0).length / F.length * 100) : null };
  }).concat([{ total: hits.length, from: hist.length ? hist[0][0] : null }]);
}

function run(statePath, outPath, now, dir = DIR) {
  let st = { seen: {}, log: [] };
  try { st = JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch (e) { /* first run */ }
  st.seen = st.seen || {};
  const out = [];
  for (const sym of A.assets) {
    let det;
    try { det = JSON.parse(fs.readFileSync(path.join(dir, 'cfgi', sym + '.json'), 'utf8')); } catch (e) { console.log(`F&G alert: no cfgi/${sym}.json, skipped.`); continue; }
    for (const tf of A.tfs) {
      const hist = (det[tf] && det[tf].hist) || [];
      if (!hist.length) continue;
      const key = sym + '|' + tf, S = st.seen[key];
      if (!S) {   // first run: set the armed state from the whole history, no email
        const w = walk(hist, true, A.above, A.rearm);
        st.seen[key] = { t: hist[hist.length - 1][0], armed: w.armed };
        console.log(`F&G alert ${key}: started at ${dd(hist[hist.length - 1][0])}, score ${hist[hist.length - 1][1]}, ${w.armed ? 'armed' : 'waiting for a close at or below ' + A.rearm}.`);
        continue;
      }
      const fresh = hist.filter(b => b[0] > S.t);
      if (!fresh.length) continue;
      const w = walk(fresh, S.armed, A.above, A.rearm);
      S.t = fresh[fresh.length - 1][0]; S.armed = w.armed;
      if (!w.hits.length) continue;
      const b = fresh[w.hits[w.hits.length - 1]], i = hist.findIndex(x => x[0] === b[0]), prev = i > 0 ? hist[i - 1] : null;
      const W = tf === '1W', unit = W ? 'week' : 'day', hs = CFG.tf[tf].horizons;
      const other = A.tfs.filter(x => x !== tf).map(x => { const h = (det[x] && det[x].hist) || [], l = h[h.length - 1]; return l ? `${x} score ${l[1]} (${dd(l[0])})` : null; }).filter(Boolean);
      const rec = record(hist.slice(0, i), A.above, A.rearm, hs), tot = rec.pop();
      const recRows = rec.map(r => `| ${r.h} ${unit}s later | ${r.n} | ${pct(r.med)} | ${r.up == null ? '–' : r.up + '%'} |`).join('\n');
      S.last = { t: b[0], score: b[1], close: b[2], at: now };
      out.push({ title: `${sym} Fear & Greed ${tf} above ${A.above}: ${b[1]} (${zone(b[1], CFG.zones)})`, body:
`**${sym} ${W ? 'weekly' : 'daily'} Fear & Greed closed at ${b[1]} (${zone(b[1], CFG.zones)}), above ${A.above}.**

${W ? 'Week starting' : 'Day'} ${dd(b[0])}: score ${b[1]}${prev ? ` (previous ${unit} ${prev[1]})` : ''}, ${sym} close ${fmt(b[2])}.${other.length ? ' Latest ' + other.join(', ') + '.' : ''}

Past record of this signal on ${sym}'s own history since ${tot.from ? dd(tot.from).slice(0, 4) : '–'} (the first close above ${A.above} of a run; ${tot.total} past cases):

| After | Cases | Median move | Went up |
|---|---|---|---|
${recRows}

Not advice.
You will get the next ${tf} email after the score closes at or below ${A.rearm} and then above ${A.above} again.

Board: ${A.board}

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

module.exports = { run, walk, record };

if (require.main === module) {
  if (!A) { console.log('F&G alert: no cfgi.alert in config/valuation.json.'); process.exit(0); }
  const n = run(path.join(ROOT, 'history', 'fg_alerts.json'), path.join(ROOT, 'fg_alerts.json'), new Date().toISOString().slice(0, 16) + 'Z');
  if (!n.length) console.log('F&G alert: nothing new above ' + A.above + '.');
}
