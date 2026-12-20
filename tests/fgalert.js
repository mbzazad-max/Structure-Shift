/* Fear & Greed email alert checks (workflow, after build/fgalert.js): replays BTC's 1D and 1W history bar by bar through
   build/fgalert.js's state machine and checks that it sends exactly one email per run above cfgi.alert.above (re-arm at `rearm`),
   never repeats an email on a rebuild, and sends nothing on the first run. Uses scratch files in the OS temp folder only; the board's files are not touched. */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const F = require(path.join(ROOT, 'build', 'fgalert.js'));
const A = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'valuation.json'), 'utf8')).cfgi.alert;
let fail = 0; const bad = m => { fail++; console.error('FAIL ' + m); };
const det = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'btc-valuation', 'cfgi', 'BTC.json'), 'utf8'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fgalert-')), ST = path.join(tmp, 'state.json'), OUT = path.join(tmp, 'out.json');
const real = path.join(tmp, 'cfgi', 'BTC.json'); fs.mkdirSync(path.dirname(real));   // the replay feeds run() cut copies from a scratch folder
try {
  for (const tf of A.tfs) {
    const H = det[tf].hist, start = Math.floor(H.length / 2);
    const expect = (() => { const w0 = F.walk(H.slice(0, start), true, A.above, A.rearm); return F.walk(H.slice(start), w0.armed, A.above, A.rearm).hits.length; })();
    try { fs.unlinkSync(ST); } catch (e) {}
    let sent = 0;
    for (let k = start; k <= H.length; k++) {
      const cut = {}; for (const x of A.tfs) cut[x] = { hist: x === tf ? H.slice(0, k) : [] };
      fs.writeFileSync(real, JSON.stringify(cut));
      const a = F.run(ST, OUT, 'test', tmp);
      if (k === start && a.length) bad(`${tf}: first run sent ${a.length} emails`);
      if (k > start) sent += a.length;
      if (a.length > 1) bad(`${tf}: ${a.length} emails from one new bar`);
      if (a.length && !(H[k - 1][1] > A.above)) bad(`${tf}: email on a bar scoring ${H[k - 1][1]}`);
      if (k === H.length && F.run(ST, OUT, 'test', tmp).length) bad(`${tf}: a rebuild with no new bar sent an email`);
    }
    if (sent !== expect) bad(`${tf}: replay sent ${sent} emails, expected ${expect}`);
    console.log(`${tf}: replayed ${H.length - start} bars, ${sent} emails (expected ${expect}).`);
  }
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
if (fail) { console.error(fail + ' failure(s).'); process.exit(1); }
console.log('Fear & Greed alert test passed.');
