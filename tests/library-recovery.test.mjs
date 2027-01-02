// A Library report that never finishes must cost only itself: the robot reloads the Back Office and reads the rest.
// Runs the real daily-pull.mjs against a small local stand-in for the Portal and the Back Office.
// Needs playwright, installed as in the workflow: node tests/library-recovery.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import { spawn } from 'node:child_process';

const asked = [], failures = [], saved = { next: { from: '2026-11-01' }, undated: { from: '' }, empty: { from: '2026-11-01' } }; // empty: saved once, then removed from the Back Office
function pull(cfg){ // stand-in for the Portal's Library code: "slow" hangs, everything else completes
  window.__fsmLib = 1;
  const box = document.createElement('div'); box.innerHTML = '<div id="fxS">Starting</div><ol id="fxL"></ol>'; document.body.append(box);
  fetch('/asked?' + cfg.ids[0] + ' ' + cfg.from + ' ' + cfg.to);
  if (cfg.ids[0] === 'slow') return;
  if (cfg.ids[0] === 'empty') { box.querySelector('#fxL').innerHTML = '<li>x: failed — Page is empty in the Back Office</li>'; box.querySelector('#fxS').textContent = 'Done: 0 complete, 0 incomplete, 1 failed.'; window.__fsmLib = 0; return; }
  setTimeout(() => { box.querySelector('#fxL').innerHTML = '<li>x: 5 rows</li>'; box.querySelector('#fxS').textContent = 'Done: 1 complete, 0 incomplete, 0 failed.'; window.__fsmLib = 0; }, 100);
}
const cat = [['slow', 'Slow'], ['next', 'Next'], ['empty', 'Empty'], ['sales-item-wise-sales', 'Item Wise Sales'], ['undated', 'Undated']].map(([id, r]) => ({ id, g: 'G', r }));
const library = "const GROUPS=[];const CATALOG=" + JSON.stringify(cat) + ";\nconst byId={};\nconst HEAVY=new Set(['sales-item-wise-sales','undated']);\nconst WHOLE=new Set(['slow','empty']);\nconst GONE=new Set(['empty']);\n" + pull + '\nfunction bookmarklet(){}';
const server = http.createServer((q, s) => {
  const u = decodeURIComponent(q.url);
  if (u.startsWith('/asked?')) asked.push(u.slice(7));
  if (u === '/js/app.js') return s.end('const BM_SRC=' + JSON.stringify("const pack={type:'fsm-rows',};") + ';\nconst BM_SCOPES=[];\nfunction scopedBookmark(scope){\n return BM_SRC\n}\n');
  if (u === '/js/bo-library.js') return s.end(library);
  if (q.method === 'PUT') failures.push(u);
  if (u === '/api/bo') return s.end(JSON.stringify({ reports: saved }));
  if (u.startsWith('/api/') || u.startsWith('/token')) return s.end('{"value":"t","data":{}}');
  s.setHeader('content-type', 'text/html'); s.end('<nav>Reports</nav>');
}).listen(0);
const url = 'http://localhost:' + server.address().port;
const src = fs.readFileSync(new URL('../daily-pull.mjs', import.meta.url), 'utf8');
const quick = src.replace(/const PORTAL = '[^']*'/, `const PORTAL = '${url}'`).replace(/const BO = '[^']*'/, `const BO = '${url}'`).replace('> maxMin * 60e3', '> maxMin * 100').replace('GROUP = 20, BREAK = 20 * 60e3, REST = 15000', 'GROUP = 5, BREAK = 600, REST = 300');
assert.notEqual(quick, src);
const file = new URL('../.library-recovery-run.mjs', import.meta.url);
fs.writeFileSync(file, quick);
const run = async (from, to, only = '') => {
  let out = ''; asked.length = 0;
  const p = spawn(process.execPath, [file.pathname], { env: { ...process.env, BO_USERNAME: 'test', BO_PASSWORD: 'test', ACTIONS_ID_TOKEN_REQUEST_URL: url + '/token?', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 't', LIBRARY: 'yes', LIBRARY_ONLY: only, PULL_FROM: from, PULL_TO: to, GITHUB_STEP_SUMMARY: '' }, cwd: fs.mkdtempSync(os.tmpdir() + '/lib-') });
  p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d);
  return { code: await new Promise(r => p.on('close', r)), get out() { return out; } };
};
let last;
try {
  last = await run('2026-11-01', '2026-12-10');
  assert.match(last.out, /Slow: took longer than/);
  assert.match(last.out, /Reloading the Back Office/);
  assert.equal(last.out.match(/Break of/g).length, 3, 'a break before the first group and after every 5 reports');
  assert.deepEqual(failures, ['/api/bo?failed=1&id=slow'], 'the Portal is told which report failed');
  assert.match(last.out, /Report Library done: 10 complete, 0 incomplete, 1 failed, 1 not shown/);
  assert.equal(last.code, 1, 'the run still ends red, because one report was not saved');
  assert.deepEqual(asked.slice(0, 3), ['slow 2026-11-01 2026-12-10', 'next--2026-11-01 2026-11-01 2026-11-30', 'next 2026-12-01 2026-12-10'], 'a closed month is saved once, then only the current month is read; a report a page needs whole keeps its range');
  assert.deepEqual(asked.slice(6, 10), ['2026-11-01 2026-11-07', '2026-11-08 2026-11-15', '2026-11-16 2026-11-22', '2026-11-23 2026-11-30'].map(d => 'sales-item-wise-sales--' + d.slice(0, 10) + ' ' + d), 'heavy history is read week by week');
  last = await run('2026-10-01', '2026-10-31');
  assert.equal(last.code, 0, 'a range before 1 Nov is allowed for the Library');
  assert.equal(asked[0], 'next--2026-10-01 2026-10-01 2026-10-31', 'and it is saved as history only');
  assert.equal(asked.length, 6);
  assert.equal(asked.filter(a => a.startsWith('undated')).length, 0);
  saved['next--2026-11-01'] = { from: '2026-11-01', to: '2026-11-30', complete: true };
  await run('2026-11-01', '2026-12-10', 'empty'); assert.equal(asked.length, 1);
  last = await run('2026-11-01', '2026-12-10', 'next');
  assert.equal(last.code, 0);
  assert.equal(asked[0], 'next--2026-11-01 2026-11-01 2026-11-30', 'a report asked for by name is read again, its saved month too');
  console.log('PASS: a stuck Library report costs only itself; closed months and heavy weeks are saved as parts');
} catch (e) { console.log(last?.out); throw e; } finally { fs.rmSync(file, { force: true }); server.close(); }
