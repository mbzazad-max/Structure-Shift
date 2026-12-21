/* Fear & Greed email alert checks (workflow, after build/fgalert.js): for every rule, series and timeframe in
   config/valuation.json cfgi.alert.rules, replays the second half of its history bar by bar through build/fgalert.js and checks
   that it sends exactly one email per run past the level (re-armed at `rearm`), only on a bar past the level, never repeats an
   email on a rebuild, sends nothing on a rule's first run, and never reads a bar whose period is not over.
   Uses scratch files in the OS temp folder only; the board's files are not touched. */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const ROOT = path.resolve(__dirname, '..'), PUB = path.join(ROOT, 'public', 'btc-valuation');
const F = require(path.join(ROOT, 'build', 'fgalert.js'));
let fail = 0; const bad = m => { fail++; console.error('FAIL ' + m); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fgalert-')), ST = path.join(tmp, 'state.json'), OUT = path.join(tmp, 'out.json');
const only = (R, id) => Object.assign({}, R, { ids: [id] });
try {
  fs.mkdirSync(path.join(tmp, 'cfgi')); fs.mkdirSync(path.join(tmp, 'gauges'));
  fs.copyFileSync(path.join(PUB, 'cfgi', 'BTC.json'), path.join(tmp, 'cfgi', 'BTC.json'));   // BTC closes for the past record
  const rules = F.A.rules.slice();
  for (const R0 of rules) for (const id of R0.ids) {
    const R = only(R0, id), det = JSON.parse(fs.readFileSync(path.join(PUB, F.fileOf(R, id)), 'utf8')), file = path.join(tmp, F.fileOf(R, id));
    const keep = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    for (const tf of R.tfs) {
      const H = det[tf].hist, start = Math.floor(H.length / 2), step = F.PERIOD[tf];
      const w0 = F.walk(H.slice(0, start), true, R), expect = F.walk(H.slice(start), w0.armed, R).hits.length;
      F.A.rules = [Object.assign({}, R, { tfs: [tf] })];
      try { fs.unlinkSync(ST); } catch (e) {}
      let sent = 0;
      for (let k = start; k <= H.length; k++) {
        const cut = {}; for (const x of R.tfs) cut[x] = { hist: x === tf ? H.slice(0, k) : [] };
        fs.writeFileSync(file, JSON.stringify(cut));
        const nowT = H[k - 1][0] + step;   // the newest bar has just closed
        if (k > start && F.run(ST, OUT, 'test', tmp, nowT - 1).length) bad(`${id} ${tf}: an email from a bar still in progress`);
        const a = F.run(ST, OUT, 'test', tmp, nowT);
        if (k === start && a.length) bad(`${id} ${tf} ${R.name}: first run sent ${a.length} emails`);
        if (k > start) sent += a.length;
        if (a.length > 1) bad(`${id} ${tf} ${R.name}: ${a.length} emails from one new bar`);
        const s = H[k - 1][1];
        if (a.length && !(R.side === 'below' ? s < R.level : s > R.level)) bad(`${id} ${tf} ${R.name}: email on a bar scoring ${s}`);
        if (k === H.length && F.run(ST, OUT, 'test', tmp, nowT).length) bad(`${id} ${tf} ${R.name}: a rebuild with no new bar sent an email`);
      }
      if (sent !== expect) bad(`${id} ${tf} ${R.name}: replay sent ${sent} emails, expected ${expect}`);
      console.log(`${id} ${tf} ${R.name}: replayed ${H.length - start} bars, ${sent} emails (expected ${expect}).`);
    }
    if (keep != null) fs.writeFileSync(file, keep);
  }
  F.A.rules = rules;
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
if (fail) { console.error(fail + ' failure(s).'); process.exit(1); }
console.log('Fear & Greed alert test passed.');
