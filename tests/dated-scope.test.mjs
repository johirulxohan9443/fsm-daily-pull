// The "scope" input runs the Portal's own dated pull of one dataset. Needs the Portal's js/app.js: PORTAL_APP=<path> node tests/dated-scope.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const robot = fs.readFileSync(new URL('../daily-pull.mjs', import.meta.url), 'utf8');
const find = name => { const m = robot.match(new RegExp('\\b' + name + ' = app\\.match\\((/.*?/)\\)\\?\\.\\[0\\]')); assert(m, name); return new Function('return ' + m[1])(); };
const stub = "const BM_SCOPES=[['items','x','y']];\nfunction scopedBookmark(scope){\n  return BM_SRC+scope;\n}\nconst DATED=['items'];\nfunction datedBookmark(scope){\n  return scopedBookmark(scope)+DATED[0];\n}\n";
const build = (app, src, scope) => new Function('BM_SRC', ['fn', 'sb', 'db'].map(n => app.match(find(n))[0]).join('') + 'return datedBookmark(' + JSON.stringify(scope) + ');')(src);
assert.equal(build(stub, '/**/', 'items'), '/**/itemsitems');
if (process.env.PORTAL_APP) {
  const app = fs.readFileSync(process.env.PORTAL_APP, 'utf8'), src = JSON.parse(app.match(/const BM_SRC=("(?:\\.|[^"\\])*");/)[1]);
  for (const scope of ['items', 'categories', 'proc-sales']) {
    const code = build(app, src, scope);
    new vm.Script(code);
    assert(code.includes('info.morningRange') && code.includes("const scope=" + JSON.stringify(scope === 'items' ? 'morning' : scope)), scope);
    if (scope === 'items') assert(code.includes('["items"].includes(k)') && code.includes('cFrom=R.from;'), 'items only, from the start date');
  }
  console.log('PASS with the Portal code');
}
console.log('PASS: dated scope');
