// FSM daily pull robot: every morning it signs in to the Railway Back Office, runs the
// Portal's own "Super Pull Data" bookmark code there, and lets the Portal auto-publish.
// The Portal recognises this robot by a GitHub-signed token for this repository's main
// branch, so no Portal secret is stored here. The pull code itself is loaded from the
// signed-in Portal at run time, so no company code or data lives in this public repo.
// The logs and artifacts are public, so they show only steps, dates and counts.
import fs from 'node:fs';
import { chromium } from 'playwright';

const PORTAL = 'https://fsm-bi-portal.johirulxohan.workers.dev';
const BO = 'https://fsm-backoffice-web.up.railway.app';
const { BO_USERNAME, BO_PASSWORD, ACTIONS_ID_TOKEN_REQUEST_URL, ACTIONS_ID_TOKEN_REQUEST_TOKEN } = process.env;

const log = t => console.log(new Date().toISOString().slice(11, 19) + ' ' + t);
function fail(msg) { throw new Error(msg); }
// Public logs: keep the kind of problem, drop names and figures that follow it.
const publicText = t => String(t || '').split(/ for | · |: (?=[A-Z][a-z]+,)/)[0].replace(/\d[\d,.]{3,}/g, '#').slice(0, 160);

// Declared before the main block runs (top-level await reaches the library helpers first).
let libCode = null, libStatus = '', signedAt = 0;
// The night's work runs in groups, so the Back Office gets real breaks: the Super Pull is the first group, then the Report
// Library 20 reports at a time with 20 minutes between groups. Inside a group: 15 seconds between reports.
const GROUP = 20, BREAK = 20 * 60e3, REST = 15000;
let libRead = 0;
const browser = await chromium.launch();
let context;
try {
  if (!process.env.AUDIT && (!BO_USERNAME || !BO_PASSWORD)) fail('Missing BO_USERNAME or BO_PASSWORD secret (Settings → Secrets and variables → Actions).');
  if (!ACTIONS_ID_TOKEN_REQUEST_URL) fail('GitHub did not issue a sign-in token: the workflow needs "id-token: write".');
  context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US', timezoneId: 'Asia/Dhaka' });
  // 1. Portal: a one-hour Owner session for this run only, and Auto Publish switched on in this browser.
  await portalSignIn();
  if (process.env.AUDIT) { // coverage check only: no Back Office, nothing is published
    const { audit } = await import('./data-audit.mjs');
    const get = async path => { const r = await context.request.get(PORTAL + path); return r.ok() ? r.json() : null; };
    if (process.env.AUDIT !== 'yes') { // an outlet's short code: that outlet only
      await (await import('./outlet-check.mjs')).outletCheck(get, log, process.env.AUDIT.trim().toUpperCase());
      process.exit(0);
    }
    const lines = await audit(get, log);
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '## Data coverage check\n\n' + lines.map(l => '- ' + l).join('\n') + '\n');
    process.exit(0);
  }
  const app = await (await context.request.get(PORTAL + '/js/app.js')).text();
  const m = app.match(/const BM_SRC=("(?:\\.|[^"\\])*");/);
  if (!m) fail('Could not find the Super Pull code in the Portal.');
  const src = JSON.parse(m[1]);
  let x = 2166136261; for (const ch of src) { x ^= ch.charCodeAt(0); x = Math.imul(x, 16777619) >>> 0; }
  const anchor = "const pack={type:'fsm-rows',";
  if (src.indexOf(anchor) < 0 || src.indexOf(anchor) !== src.lastIndexOf(anchor)) fail('Super Pull code changed: version anchor not found.');
  // Optional date range (Run workflow → start / end): run the Portal's own "Morning Pull" code,
  // which re-reads Daily Sales, Hourly Sales and Payment Methods for exactly those days.
  // PULL_SCOPE=today-sales (the 30-minute job): only today's outlet-wise Daily Sales.
  const TODAY_SALES = process.env.PULL_SCOPE === 'today-sales';
  // STOCK_HISTORY=yes with start / end: only the Back Office stock report, once per day, so the Portal
  // keeps each past day's opening and closing stock (it files an earlier day as history, never as live stock).
  const STOCK_HISTORY = process.env.STOCK_HISTORY === 'yes';
  if (STOCK_HISTORY && !(process.env.PULL_FROM || '').trim()) fail('Stock history needs a start date (and an end date).');
  // DATED_SCOPE with start / end: the Portal's own dated pull of one dataset, for days or months the nightly pull no longer re-reads.
  const DATED_SCOPE = (process.env.DATED_SCOPE || '').trim();
  if (DATED_SCOPE && !['items', 'categories', 'proc-sales'].includes(DATED_SCOPE)) fail('Scope must be items, categories or proc-sales.');
  if (DATED_SCOPE && !(process.env.PULL_FROM || '').trim()) fail('A scope needs a start date (and an end date).');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
  const FILL = process.env.TEST_READ === 'publish', TEST_READ = FILL || process.env.TEST_READ === 'yes'; // see test-read.mjs; a Library run checks its own dates
  const FROM = TEST_READ || process.env.LIBRARY === 'yes' ? '' : TODAY_SALES ? today : (process.env.PULL_FROM || '').trim(), TO = TODAY_SALES ? today : (process.env.PULL_TO || FROM).trim();
  let code = src, range = null;
  if (FROM) {
    const ok = d => /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d));
    const days = Math.round((Date.parse(TO) - Date.parse(FROM)) / 864e5) + 1;
    if (!ok(FROM) || !ok(TO) || FROM < '2026-11-01' || TO < FROM || days > 31) fail('Start / end must be YYYY-MM-DD, from 2026-11-01, end not before start, at most 31 days.');
    const fn = app.match(/const BM_SCOPES=\[[\s\S]*?\];\n/)?.[0], sb = app.match(/function scopedBookmark\(scope\)\{[\s\S]*?\n\}\n/)?.[0];
    if (!fn || !sb) fail('Could not find the Morning Pull code in the Portal.');
    code = new Function('BM_SRC', fn + sb + 'return scopedBookmark(' + JSON.stringify(STOCK_HISTORY ? 'stock' : 'morning') + ');')(src);
    if (DATED_SCOPE) {
      const db = app.match(/const DATED=\[[^\]]*\];\nfunction datedBookmark\(scope\)\{[\s\S]*?\n\}\n/)?.[0];
      if (!db) fail('Could not find the dated pull code in the Portal.');
      code = new Function('BM_SRC', fn + sb + db + 'return datedBookmark(' + JSON.stringify(DATED_SCOPE) + ');')(src);
    }
    if (STOCK_HISTORY && code.split('const to=today; const scope=').length !== 2) fail('Stock pull code changed: date anchor not found.');
    if (TODAY_SALES) {
      const all = "['sales','hourly','payments'].includes(k)";
      if (code.split(all).length !== 2) fail('Morning Pull code changed: sales-only anchor not found.');
      code = code.replace(all, "['sales'].includes(k)");
    }
    range = { from: FROM, to: TO };
    if (STOCK_HISTORY && TO >= today) fail('Stock history end must be before today; today\'s stock comes with the normal daily pull.');
    log(STOCK_HISTORY ? 'Stock history: ' + FROM + ' to ' + TO + ' (' + days + ' days, stock report only).' : DATED_SCOPE ? 'Dated pull: ' + DATED_SCOPE + ', ' + FROM + ' to ' + TO + '.' : TODAY_SALES ? 'Today\'s outlet sales only: ' + FROM : 'Date range pull: ' + FROM + ' to ' + TO + ' (' + days + ' days, sales + hourly + payments).');
  }
  const bookmark = code.replace(anchor, anchor + 'bmv:' + JSON.stringify(x.toString(36)) + ',');
  await context.addInitScript(([origin, range]) => {
    if (location.origin !== origin) return;
    localStorage.setItem('fsm-autopub', '1');
    if (range) localStorage.setItem('fsm-morning-range', JSON.stringify(range));
  }, [PORTAL, STOCK_HISTORY ? null : range]);
  context.on('page', p => p.on('dialog', d => d.dismiss().catch(() => {})));

  // 2. Back Office sign-in.
  const page = await context.newPage();
  page.on('dialog', d => d.dismiss().catch(() => {}));
  await openBackOffice(page);
  if (TEST_READ) {
    const from = (process.env.PULL_FROM || '').trim(), to = (process.env.PULL_TO || from).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from || from.slice(0, 7) !== to.slice(0, 7) || to >= today) fail('Test read needs start and end (YYYY-MM-DD) inside one month, before today.');
    if (FILL && to >= '2026-11-01') fail('Publishing the missing rows is only for dates before 1 Nov 2026.');
    const { testCode, fillCode, compare } = await import('./test-read.mjs'), packs = {};
    const get = async path => { const r = await context.request.get(PORTAL + path); return r.ok() ? r.json() : null; };
    const published = async () => (await get('/api/data'))?.data || fail('Could not read the published data to compare with.');
    const scoped = new Function('BM_SRC', app.match(/const BM_SCOPES=\[[\s\S]*?\];\n/)?.[0] + app.match(/function scopedBookmark\(scope\)\{[\s\S]*?\n\}\n/)?.[0] + 'return scopedBookmark;')(src);
    for (const scope of FILL ? ['morning', 'customers'] : ['morning', 'items', 'customers']) {
      log((FILL ? 'Reading and sending the missing rows: ' : 'Test read, nothing is sent: ') + scope + ' ' + from + ' to ' + to + '…');
      await portalSignIn(); // each part can take most of the one-hour session
      let crashed = null;
      await page.evaluate(() => { delete window.__fsmPack; });
      page.evaluate(FILL ? fillCode(scoped(scope), scope, from, to, await published()) : testCode(scoped(scope), scope, from, to)).catch(e => { crashed = e; });
      const t0 = Date.now(), text = () => page.evaluate(() => document.querySelector('#fsmSt')?.textContent || '');
      let status = '';
      while (!/^(Test read finished|Published · read-back verified|Stopped:|Pull stopped:|Popup blocked|Set a valid|FSM |No re|Publication stopped|Portal validation failed|The Portal did not|Could not reach)/.test(status) && !crashed && Date.now() - t0 < 60 * 60e3) {
        await page.waitForTimeout(2000);
        const now = await text(); if (now !== status && /skipped|failed/i.test(now)) log('⚠ ' + publicText(now)); status = now;
      }
      if (/^Test read finished/.test(status)) { packs[scope] = await page.evaluate(() => window.__fsmPack); await page.waitForFunction(() => !window.__fsmSend, null, { timeout: 60000 }); }
      else if (/^Published/.test(status)) { packs[scope] = {}; log(scope + ': published and read back.'); await page.waitForFunction(() => !window.__fsmSend, null, { timeout: 60000 }); }
      else { log('⚠ ' + scope + ' did not finish: ' + publicText(crashed?.message || status)); if (await page.evaluate(() => !!window.__fsmSend)) await openBackOffice(page); }
      for (const p of context.pages()) if (p !== page) await p.close().catch(() => {});
    }
    await portalSignIn();
    const base = await published(), m = from.slice(0, 7);
    if (FILL) { // the published rows, compared with themselves: which outlet-days are there now
      const cinv = await get('/api/cat?part=cinv&m=' + m);
      compare({ morning: base, customers: cinv && { cat: { cinv: { [m]: cinv } } } }, base, {}, from, to).forEach(log);
    } else compare(packs, base, { [m]: (await get('/api/cat?part=month&m=' + m)) || { m, outlets: [], rows: [] } }, from, to).forEach(log);
    if (Object.keys(packs).length < (FILL ? 2 : 3)) fail('Some parts of the test read did not finish.');
  } else if (process.env.PROBE === 'hourly') {
    const y = new Date(Date.now() + 6 * 36e5 - 864e5).toISOString().slice(0, 10);
    await (await import('./probe-hourly.mjs')).probeHourly(page, y, log);
  } else if (process.env.PROBE === 'library') {
    const { catalog } = await libraryCode(page), from = (process.env.PULL_FROM || '').trim() || '2026-11-01';
    const to = new Date(Math.min(Date.parse(from) + 30 * 864e5, Date.now() + 6 * 36e5 - 864e5)).toISOString().slice(0, 10);
    const reps = (process.env.LIBRARY_ONLY || '').split(/[\s,]+/).filter(id => catalog[id]).map(id => catalog[id]);
    await (await import('./probe-library.mjs')).probeLibrary(page, reps, from, to, log);
  } else if (process.env.ONLY_NEW_ITEMS === 'yes') await pullNewItemCodes(page);
  else if (process.env.LIBRARY === 'yes') await pullLibrary(page); else {
  log('Back Office ready. Running ' + (STOCK_HISTORY ? 'Stock history' : range ? 'Morning Pull' : 'Super Pull') + '…');

  // 3. Run the bookmark and follow its progress box until the Portal reports publication.
  let stages = [];
  let shown = '';
  await page.exposeFunction('__fsmStage', t => {
    if (!t || t === stages.at(-1)) return;
    stages.push(t);
    const step = (t.match(/^(Sales|Hourly|Payments|Fairs|Categor\w*|Procurement[^:·]*|Stock|Customers|Extraction|Sent|Published|Opening|Navigating)/) || [''])[0];
    if (step && step !== shown) { shown = step; log(step + (/failed|skipped/i.test(t) ? ' ⚠ ' + publicText(t) : '')); }
    else if (/failed|skipped/i.test(t)) log('⚠ ' + publicText(t));
  });
  await page.evaluate(() => {
    let last = '';
    new MutationObserver(() => { const t = document.querySelector('#fsmSt')?.textContent || ''; if (t !== last) { last = t; window.__fsmStage(t); } })
      .observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  const runOnce = async bookmark => {
  // The bookmark refuses to start while the previous run in this tab is still closing down.
  await page.waitForFunction(() => !window.__fsmSend, null, { timeout: 120000 }).catch(() => fail('The previous pull in this tab did not finish.'));
  stages = []; shown = '';
  let crashed = null;
  page.evaluate(bookmark).catch(e => { crashed = e; });

  const started = Date.now();
  let lastChange = Date.now(), seen = 0;
  for (;;) {
    await page.waitForTimeout(2000);
    if (stages.length !== seen) { seen = stages.length; lastChange = Date.now(); }
    const now = stages.at(-1) || '';
    if (/^Published · read-back verified/.test(now) || /^No report is due/.test(now)) break;
    if (/^(Stopped:|Pull stopped:|Portal validation failed|The Portal did not|FSM Portal did not|FSM shared storage|Popup blocked|Could not reach|Store Sales Summary was opened|No records were collected|Publication stopped)/.test(now)) fail(publicText(now));
    if (crashed) fail('Pull code crashed: ' + publicText(crashed.message));
    if (Date.now() - lastChange > 15 * 60e3) fail('No progress for 15 minutes.');
    if (Date.now() - started > 50 * 60e3) fail('Pull took longer than 50 minutes.');
  }
  };
  if (STOCK_HISTORY) {
    for (let d = FROM; d <= TO; d = new Date(Date.parse(d + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10)) {
      log('Stock report for ' + d + '…');
      await runOnce(bookmark.replace('const to=today; const scope=', 'const to=' + JSON.stringify(d) + '; const scope='));
      if (!stages.some(t => /^Published/.test(t))) fail('Stock report for ' + d + ' was not published.');
    }
  } else await runOnce(bookmark);
  const skipped = stages.filter(t => /skipped:|failed; previous data retained/i.test(t));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '## Daily pull\n\n**Result:** ' + (/^Published/.test(stages.at(-1)) ? 'Published' : 'Nothing new to publish') + '\n');
  if (skipped.length) fail('Published, but some parts were skipped: ' + skipped.map(publicText).join(' | '));
  // 4. SKU creation dates: the Report Library's "New Item Codes" only lists codes created inside the
  // chosen dates, so read from 1 Nov 2026 (at most the last 365 days) every morning (the Portal joins 31-day windows).
  if (!range && !STOCK_HISTORY) await pullNewItemCodes(page);
  }
  log('Done.');
} catch (e) {
  console.log('::error::' + e.message);
  process.exitCode = 1;
} finally {
  if (process.env.PULL_SCOPE !== 'today-sales') await writeHealth().catch(e => console.log('::warning::Data health summary unavailable: ' + publicText(e.message)));
  await browser.close();
}

// The Portal gives the robot a one-hour Owner session; long Library runs sign in again before it ends.
async function portalSignIn() {
  const idt = await fetch(ACTIONS_ID_TOKEN_REQUEST_URL + '&audience=fsm-bi-portal', { headers: { authorization: 'bearer ' + ACTIONS_ID_TOKEN_REQUEST_TOKEN } }).then(r => r.json());
  const signIn = await context.request.post(PORTAL + '/auth/bot', { headers: { authorization: 'Bearer ' + idt.value, origin: PORTAL } });
  if (!signIn.ok()) fail('Portal refused the robot sign-in (' + signIn.status() + ').');
  signedAt = Date.now();
}

// Opens the Back Office in this tab (signing in when it asks) and waits for its menu.
async function openBackOffice(page) {
  await page.goto(BO + '/', { waitUntil: 'domcontentloaded' });
  const password = page.locator('input[type=password]:visible').first();
  const nav = page.locator('aside, nav').first();
  await Promise.race([password.waitFor({ timeout: 60000 }), nav.waitFor({ timeout: 60000 })]).catch(() => {});
  if (await password.isVisible().catch(() => false)) {
    log('Signing in to Back Office…');
    await page.locator('input:visible:not([type=password]):not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=button])').first().fill(BO_USERNAME);
    await password.fill(BO_PASSWORD);
    await password.press('Enter');
    // Say what the sign-in page shows (e.g. a wrong-password or locked-account notice), never what was typed.
    await password.waitFor({ state: 'hidden', timeout: 60000 }).catch(async () => {
      const note = await page.locator('[role=alert], .error, .alert, .toast, [class*=error], [class*=invalid]').allInnerTexts().catch(() => []);
      fail('Back Office sign-in did not finish' + (note.join(' ').trim() ? ' (page says: ' + publicText(note.join(' ').split(BO_USERNAME).join('•••')).slice(0, 160) + ')' : ' (no message on the page)') + '. Check BO_USERNAME and BO_PASSWORD.');
    });
  }
  await nav.waitFor({ timeout: 60000 }).catch(() => fail('Back Office menu did not appear after sign-in.'));
  await page.waitForTimeout(3000);
}

// The Portal's Report Library pull code (js/bo-library.js), loaded at run time like the Super Pull.
async function libraryCode(page) {
  if (libCode) return libCode;
  const lib = await (await context.request.get(PORTAL + '/js/bo-library.js')).text();
  const a = lib.indexOf('function pull(cfg){'), b = lib.indexOf('\nfunction bookmarklet(');
  const g = lib.indexOf('const GROUPS='), c = lib.indexOf('const byId='), h = lib.match(/const HEAVY=new Set\(\[[^\]]*\]\);/)?.[0], w = lib.match(/const WHOLE=new Set\(\[[^\]]*\]\);/)?.[0], x = lib.match(/const GONE=new Set\(\[[^\]]*\]\);/)?.[0];
  if (a < 0 || b < a || g < 0 || c < g || !h) fail('Could not find the Report Library pull code in the Portal.');
  const { CATALOG, HEAVY, WHOLE, GONE } = new Function(lib.slice(g, c) + h + (w || 'const WHOLE=null;') + (x || 'const GONE=new Set();') + 'return {CATALOG,HEAVY,WHOLE,GONE};')();
  await page.exposeFunction('__fsmLibStage', t => { libStatus = t; });
  await watchLibrary(page);
  return libCode = { pull: lib.slice(a, b), catalog: Object.fromEntries(CATALOG.map(r => [r.id, { id: r.id, g: r.g, r: r.r, m: r.m, t: r.t, now: r.now }])), heavy: HEAVY, whole: WHOLE, gone: GONE };
}

// Follows the Library's status box; a function, not a const: the main block above runs before this line.
function watchLibrary(page) {
  return page.evaluate(() => {
    new MutationObserver(() => { const t = document.querySelector('#fxS')?.textContent || ''; if (t) window.__fsmLibStage(t); })
      .observe(document.body, { subtree: true, childList: true, characterData: true });
  });
}

// Leaves the Back Office for the break, then opens it again (and signs in if it asks).
async function groupBreak(page) {
  log('Break of ' + BREAK / 60e3 + ' minutes before the next group.');
  await page.goto('about:blank');
  await page.waitForTimeout(BREAK);
  await openBackOffice(page);
  await watchLibrary(page);
}

// Runs one Library report and returns 'complete', 'incomplete' or 'failed' (public log: name, dates, state).
async function libraryReport(page, id, from, to, maxMin, had = true) {
  const { pull, catalog } = await libraryCode(page);
  // "<id>--<start date>" is one part (a week or a month) of a report's history: same Back Office tab, own record.
  const base = id.replace(/--\d{4}-\d{2}-\d{2}$/, ''), rep = catalog[id] || (catalog[base] && { ...catalog[base], id });
  if (!rep) fail('Report Library has no report ' + id + '.');
  if (libRead && libRead % GROUP === 0) await groupBreak(page); else await page.waitForTimeout(REST);
  libRead++;
  if (Date.now() - signedAt > (60 - maxMin - 5) * 60e3) await portalSignIn(); // the session must outlast this report
  // A report that was too slow or crashed is still running in this tab: reload it, so only that report is lost.
  if (await page.evaluate(() => !!window.__fsmLib)) {
    log('Reloading the Back Office after the unfinished report.');
    for (const p of context.pages()) if (p !== page) await p.close().catch(() => {});
    await openBackOffice(page);
    await watchLibrary(page);
  }
  await page.evaluate(() => document.querySelectorAll('#fxS').forEach(e => e.parentElement.remove())); // the next status box must be the only one
  libStatus = '';
  let crashed = null;
  page.evaluate('(' + pull + ')(' + JSON.stringify({ P: PORTAL, ids: [id], from, to, catalog: { [id]: rep } }) + ')').catch(e => { crashed = e; });
  const started = Date.now();
  // The Library code tells the Portal about its own failures; these are the ones it cannot report itself.
  const lost = async why => {
    log('⚠ ' + rep.r + ': ' + publicText(why));
    await context.request.put(PORTAL + '/api/bo?failed=1&id=' + id, { data: { reason: why.slice(0, 180) } }).catch(() => {});
    return 'failed';
  };
  for (;;) {
    await page.waitForTimeout(2000);
    if (/^Done:/.test(libStatus)) break;
    if (/^(Popup blocked|Portal handshake|Portal confirmed|Portal identity)/.test(libStatus)) { return lost(libStatus); }
    if (crashed) { return lost('pull code crashed: ' + crashed.message); }
    if (Date.now() - started > maxMin * 60e3) { return lost('took longer than ' + maxMin + ' minutes.'); }
  }
  const lines = await page.locator('#fxL li').allInnerTexts().catch(() => []);
  for (const p of context.pages()) if (p !== page) await p.close().catch(() => {}); // each run opens a Portal tab
  const state = /^Done: 1 complete/.test(libStatus) ? 'complete' : /^Done: 0 complete, 1 incomplete/.test(libStatus) ? 'incomplete' : 'failed';
  log((state === 'complete' ? '' : '⚠ ') + rep.r + ' (' + (from || 'current') + (from ? ' to ' + to : '') + '): ' + (lines.at(-1) || libStatus).replace(/^[^:]*: /, '').slice(0, 160));
  // The Back Office itself does not show this report (Reconciliation is an empty page, Client vouchers is not in this
  // login's menu) and it was never saved, or the Portal lists it as removed (GONE): nothing the robot can fix, so it does not turn the night red.
  if (state === 'failed' && !had && /tab not found|is empty in the Back Office/.test(lines.at(-1))) return 'unavailable';
  return state;
}

async function pullNewItemCodes(page) {
  const dhaka = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
  // Railway Back Office holds codes from 1 Nov 2026; earlier empty windows never finish loading there.
  const yearBack = new Date(Date.parse(dhaka + 'T00:00:00Z') - 364 * 864e5).toISOString().slice(0, 10);
  const from = yearBack > '2026-11-01' ? yearBack : '2026-11-01';
  log('New Item Codes (SKU creation dates): ' + from + ' to ' + dhaka + '…');
  if (await libraryReport(page, 'merchandising-new-item-codes', from, dhaka, 20) !== 'complete') fail('New Item Codes was not saved completely.');
}

// Every Report Library report, so it no longer needs a laptop: 1 Nov 2026 (or the start date) to yesterday.
// Heavy reports (tens of thousands of rows a week) read only their last 7 days: the Portal keeps at most
// 120,000 rows per report. One report per run of the Library code, as each run stops itself after 45 minutes.
async function pullLibrary(page) {
  const dhaka = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
  const day = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const to = (process.env.PULL_TO || '').trim() || day(dhaka, -1), from = (process.env.PULL_FROM || '').trim() || '2026-11-01';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from || to >= dhaka) fail('Library start / end must be YYYY-MM-DD, end before today.');
  // A range that ends before 1 Nov 2026 (the period only some outlets were on this Back Office) is history only:
  // one record per month (heavy reports: per week), and the reports' normal records stay as they are.
  const past = to < '2026-11-01';
  const { catalog, heavy, whole, gone } = await libraryCode(page);
  const only = (process.env.LIBRARY_ONLY || '').split(/[\s,]+/).filter(Boolean);
  // Reports asked for by name are read again, saved months and weeks included.
  const ids = Object.keys(catalog).filter(id => !only.length || only.includes(id));
  log('Report Library: ' + ids.length + ' reports, ' + from + ' to ' + to + ' (heavy reports: last 7 days).');
  if (!only.length) await groupBreak(page); // the night's Super Pull has just finished
  const tally = { complete: 0, incomplete: 0, failed: 0, unavailable: 0 };
  const saved = await (await context.request.get(PORTAL + '/api/bo')).json().then(j => j.reports || {}, () => ({}));
  for (const id of past ? [] : ids) {
    // Lot Margin (~10,500 rows a day) never finishes loading for 7 days in the Back Office: read only the last day.
    const back = id === 'sales-lot-margin' ? 0 : heavy.has(id) ? 6 : null;
    let f = back !== null && day(to, -back) > from ? day(to, -back) : from;
    // A dated report no Portal page needs from the first day: each closed month is saved once as its own record
    // ("<id>--<month start>"), then the nightly record reads the current month only. If a month could not be
    // saved completely, the nightly record keeps reading from the start, so no day is lost.
    if (back === null && whole && !whole.has(id) && !catalog[id].now && saved[id]?.from) {
      let sealed = true;
      for (let m = from; m.slice(0, 7) < to.slice(0, 7); m = day(m.slice(0, 7) + '-28', 4).slice(0, 7) + '-01') {
        const end = day(day(m.slice(0, 7) + '-28', 4).slice(0, 7) + '-01', -1), pid = id + '--' + m, had = saved[pid];
        if (!only.length && had?.complete && had.from === m && had.to === end && end < day(to, -7)) continue;
        const state = await libraryReport(page, pid, m, end, 40);
        tally[state]++; if (state !== 'complete') sealed = false;
      }
      if (sealed && to.slice(0, 7) + '-01' > f) f = to.slice(0, 7) + '-01';
    }
    tally[await libraryReport(page, id, f, to, 40, !!saved[id] && !gone.has(id))]++;
  }
  // Heavy reports' history from the start date, one record per week (1-7, 8-15, 16-22, 23-end): Item Wise Sales
  // takes ~2 minutes a day, so a half month passed the 40-minute limit. A closed, complete part is kept; parts
  // touching the last 7 days are read again. Lot Margin (~10,500 rows a day) is left out: too many rows.
  // Parts not reached in time are read on the next run.
  const parts = [];
  for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = day(m + '-28', 4).slice(0, 7)) {
    const end = day(day(m + '-28', 4).slice(0, 7) + '-01', -1);
    for (const [a, b] of [[m + '-01', m + '-07'], [m + '-08', m + '-15'], [m + '-16', m + '-22'], [m + '-23', end]]) {
      const f = a < from ? from : a, t = b > to ? to : b;
      if (f <= t) parts.push([f, t, b]);
    }
  }
  let history = 0;
  if (past) for (const id of ids.filter(id => !heavy.has(id) && id !== 'sales-lot-margin' && saved[id]?.from)) {
    const pid = id + '--' + from, had = saved[pid];
    if (!only.length && had?.complete && had.from === from && had.to === to) continue;
    if (process.uptime() > 200 * 60) { log('Report Library: time is up; run it again for the rest.'); break; }
    tally[await libraryReport(page, pid, from, to, 6)]++; history++; // a report with no October data may never finish loading
  }
  // Batch Management and SKU Status have no dates in the Back Office (saved with an empty start): always today's list, no history.
  heavyHistory: for (const id of ids.filter(id => heavy.has(id) && id !== 'sales-lot-margin' && saved[id]?.from !== '')) {
    for (const [f, t, end] of parts) {
      const pid = id + '--' + f, had = saved[pid];
      if (!only.length && had?.complete && had.from === f && had.to === end && end < day(to, -7)) continue;
      if (process.uptime() > 280 * 60) { log('Report Library: time is up; the remaining history parts are read on the next run.'); break heavyHistory; }
      tally[await libraryReport(page, pid, f, t, 40)]++; history++;
    }
  }
  log('Report Library history: ' + history + ' parts read.');
  log('Report Library done: ' + tally.complete + ' complete, ' + tally.incomplete + ' incomplete, ' + tally.failed + ' failed, ' + tally.unavailable + ' not shown by the Back Office.');
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '## Report Library\n\n' + tally.complete + ' complete, ' + tally.incomplete + ' incomplete, ' + tally.failed + ' failed (' + from + ' to ' + to + ')\n');
  if (tally.failed) fail(tally.failed + ' Report Library reports were not saved; their previous copies are kept.');
}

// After the run, read the published Portal data so a later check can see how fresh each
// dataset is: health.json + the job summary (dates, row counts and status only).
async function writeHealth() {
  if (!context) throw Error('no browser session');
  const get = async path => { const r = await context.request.get(PORTAL + path); if (!r.ok()) throw Error(path + ' ' + r.status()); return (await r.json()).data || {}; };
  const [data, proc] = [await get('/api/data'), await get('/api/proc')];
  const dhaka = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
  const d = new Date(dhaka + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - 1);
  const expected = d.toISOString().slice(0, 10), month = expected.slice(0, 7);
  const latest = rows => (rows || []).reduce((m, r) => Array.isArray(r) && typeof r[0] === 'string' && r[0] > m ? r[0] : m, '');
  const day = rows => { const l = latest(rows); return { latest: l, behind: !l || l < expected }; };
  const monthThrough = rows => { const t = (rows || []).reduce((m, r) => Array.isArray(r) && r[0] === month && typeof r[1] === 'string' && r[1] > m ? r[1] : m, ''); return { month, through: t, behind: !t || t < expected }; };
  const health = {
    checkedAt: new Date().toISOString(), expectedThrough: expected,
    datasets: { dailySales: day(data.sales), hourlySales: day(data.hourly), payments: day(data.payments), categorySales: monthThrough(data.categories), vendorSales: monthThrough(proc.vendorSales) },
    procurement: Object.fromEntries(Object.entries(proc.syncReport || {}).map(([k, v]) => [k, { status: v.status, rows: v.rows ?? null, at: v.at || '', reason: publicText(v.reason || ''), behind: v.status !== 'received' }]))
  };
  fs.writeFileSync('health.json', JSON.stringify(health, null, 2));
  const rows = [...Object.entries(health.datasets), ...Object.entries(health.procurement).map(([k, v]) => ['procurement ' + k, v])]
    .map(([k, v]) => '| ' + k + ' | ' + (v.latest ?? v.through ?? v.at ?? '') + ' | ' + (v.behind ? '⚠ behind' + (v.reason ? ': ' + v.reason : '') : 'ok') + ' |');
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, ['', '### Data health (expected through ' + expected + ')', '', '| Dataset | Latest | State |', '|---|---|---|', ...rows, ''].join('\n'));
  rows.forEach(r => log(r));
}
