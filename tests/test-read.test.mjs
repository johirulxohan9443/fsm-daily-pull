// node tests/test-read.test.mjs [path to the Portal's js/app.js]: the test read never reaches the send step,
// and its comparison keeps the one outlet apart from the others.
import assert from 'node:assert';
import fs from 'node:fs';
import { testCode, fillCode, compare } from '../test-read.mjs';

const path = process.argv[2] || '../fsm-bi-portal/js/app.js';
if (fs.existsSync(path)) {
  const app = fs.readFileSync(path, 'utf8'), src = JSON.parse(app.match(/const BM_SRC=("(?:\\.|[^"\\])*");/)[1]);
  const scoped = new Function('BM_SRC', app.match(/const BM_SCOPES=\[[\s\S]*?\];\n/)[0] + app.match(/function scopedBookmark\(scope\)\{[\s\S]*?\n\}\n/)[0] + 'return scopedBookmark;')(src);
  for (const scope of ['morning', 'items', 'customers']) {
    const code = testCode(scoped(scope), scope, '2026-10-01', '2026-10-31');
    new Function(code); // still valid code
    assert(code.indexOf("return done('Test read finished')") < code.indexOf('w.postMessage(pack,P)'), scope + ' stops before sending');
    assert(code.includes('"2026-10-01"'), scope + ' starts at the chosen day');
  }
  const base = { hourly: [['2026-10-01', 'Shop, G', 1]], payments: [] };
  for (const scope of ['morning', 'customers']) {
    const code = fillCode(scoped(scope), scope, '2026-10-01', '2026-10-31', base);
    new Function(code);
    const a = code.indexOf('const nm='), part = code.slice(a, code.indexOf('const hasRows='));
    const run = new Function('pack', 'hourly', 'payments', 'cat', 'done', part + 'return pack;');
    const rows = [['2026-10-01', 'SHOP G', 1], ['2026-10-02', 'Shop, G', 1]];
    const out = run({ rows: [1], salesSourceDays: ['x'], proc: {} }, rows, rows, { cust: 1, cinv: { m: 1 } }, String);
    assert.deepEqual([out.rows, out.salesSourceDays, out.proc], [[], [], null], 'daily sales are never sent');
    assert.deepEqual([out.hourly.length, out.payments.length], [1, 2], 'only outlet-days the Portal does not have');
    assert.deepEqual(out.cat, { partial: true, cinv: { m: 1 } }, 'the live customer list is never replaced');
  }
} else console.log('(Portal code not found: anchors not checked)');

const G = 'FSM-STORE-003', row = (d, id, net, name) => [d, id, 'Grocery', 1, net, 0, 0, 0, 0, net, 1, 1, name];
const base = { sales: [row('2026-10-01', G, 100, 'Shop, G'), row('2026-10-01', 'X', 50, 'Shop, X')], hourly: [], payments: [] };
const month = { m: '2026-10', outlets: ['Shop, G', 'Shop, X'], rows: [[1, 0, 0, 1, 100, 0, 0], [1, 1, 0, 1, 50, 0, 0]] };
const lines = compare({ morning: { rows: [row('2026-10-01', G, 90, 'Shop, G'), row('2026-10-02', G, 10, 'Shop, G')], hourly: [], payments: [] },
  items: { cat: { months: { '2026-10': { ...month, rows: [month.rows[0]] } } } } }, base, { '2026-10': month }, '2026-10-01', '2026-10-31');
assert.match(lines[0], /outlet on 2 days in the Back Office, 1 in the Portal; Back Office \/ Portal min 90\.0%.*other outlets in the Back Office: 0 on 0 days, in the Portal: 1 on 1 days/);
assert.match(lines[3], /outlet on 1 days.*median 100\.0%/);
console.log('test-read: ok');
