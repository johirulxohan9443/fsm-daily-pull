// Test read (Run workflow → test_read = yes, start / end, one month at most): reads the Back Office with the
// Portal's own pull code and stops BEFORE anything is sent, then compares one outlet with what the Portal
// already shows. Nothing is published. Public log: dates, counts and ratios only, no names or amounts.
// test_read = publish: the same read for a period before 1 Nov 2026, but it sends the hourly, payment and invoice rows
// the Portal does not have yet (fillCode). Daily and item sales of that period are complete and are never sent.
const OUTLET = 'FSM-STORE-003'; // the only outlet whose October 2026 sales are in the Railway Back Office
const swap = (code, a, b) => { if (code.split(a).length !== 2) throw Error('Pull code changed: ' + a.slice(0, 50)); return code.replace(a, () => b); };

// The Portal's scoped pull code, held to from..to, ending with the collected rows kept in this tab.
export function testCode(code, scope, from, to, before = "window.__fsmPack=pack;return done('Test read finished');") {
  code = swap(code, 'const hasRows=pack.salesSourceDays.length', before + 'const hasRows=pack.salesSourceDays.length');
  if (scope === 'morning') {
    code = swap(code, 'const R=info.morningRange||{}', 'const R=' + JSON.stringify({ from, to }));
    return swap(code, "||R.from<'2026-11-01')", ')');
  }
  code = swap(code, 'const to=today; const scope=', 'const to=' + JSON.stringify(to) + '; const scope=');
  return scope === 'items' ? swap(code, "if(cFrom<'2026-11-01')cFrom='2026-11-01';", 'cFrom=' + JSON.stringify(from) + ';')
    : swap(code, "if(iFrom<'2026-11-01')iFrom='2026-11-01';", 'iFrom=' + JSON.stringify(from) + ';');
}

// Sends only what is missing: hourly and payment rows of an outlet-day the Portal has none for, and the invoices.
export function fillCode(code, scope, from, to, base) {
  const have = rows => JSON.stringify([...new Set((rows || []).filter(r => r[0] >= from && r[0] <= to).map(r => r[0] + '|' + norm(r[1])))]);
  return testCode(code, scope, from, to, 'const nm=' + norm + ',H=new Set(' + have(base.hourly) + '),Y=new Set(' + have(base.payments) + ');'
    + "pack.rows=[];pack.salesSourceDays=[];pack.categories=[];pack.proc=null;pack.hourly=hourly.filter(r=>!H.has(r[0]+'|'+nm(r[1])));pack.payments=payments.filter(r=>!Y.has(r[0]+'|'+nm(r[1])));"
    + 'pack.cat=cat&&cat.cinv?{partial:true,cinv:cat.cinv}:null;' + (scope === 'customers' ? "if(!pack.cat)return done('Stopped: no invoices were read');" : ''));
}

function norm(s) { return String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); } // also sent into the pull code
const pct = x => (x * 100).toFixed(1) + '%';

// packs: {morning, items, customers} from the Back Office; base: the published /api/data; months: published item parts.
export function compare(packs, base, months, from, to) {
  const lines = [], inR = d => d >= from && d <= to, sales = packs.morning?.sales || packs.morning?.rows || [];
  const names = new Set([OUTLET, ...[...(base.sales || []), ...sales].filter(r => r[1] === OUTLET).map(r => r[12])].map(norm));
  const mine = n => names.has(norm(n));
  const byDay = (rows, value) => { const m = new Map(); for (const [d, out, v] of rows.map(value)) if (inR(d)) { const k = mine(out) ? 'one' : 'rest'; (m.get(d) || m.set(d, { one: 0, rest: 0, oneN: 0, outs: new Set() }).get(d))[k] += Number(v) || 0; if (k === 'one') m.get(d).oneN++; else m.get(d).outs.add(norm(out)); } return m; };
  const parts = (chs, i) => Object.values(chs || {}).flatMap(c => c.rows.map(r => [c.m + '-' + String(r[0]).padStart(2, '0'), c.outlets[r[i.out]], i.v(r)]));
  const report = (name, got, had) => {
    const days = [...got].filter(([, v]) => v.oneN), rs = days.filter(([d]) => had.get(d)?.one > 0).map(([d, v]) => v.one / had.get(d).one).sort((a, b) => a - b);
    lines.push(name + ': outlet on ' + days.length + ' days in the Back Office, ' + [...had].filter(([, v]) => v.oneN).length + ' in the Portal'
      + (rs.length ? '; Back Office / Portal min ' + pct(rs[0]) + ', median ' + pct(rs[rs.length >> 1]) + ', max ' + pct(rs.at(-1)) : '')
      + '; other outlets in the Back Office: ' + new Set([...got.values()].flatMap(v => [...v.outs])).size + ' on ' + [...got].filter(([, v]) => v.outs.size).length + ' days'
      + ', in the Portal: ' + new Set([...had.values()].flatMap(v => [...v.outs])).size + ' on ' + [...had].filter(([, v]) => v.outs.size).length + ' days');
  };
  const net = r => [r[0], r[1], r[9]], had = byDay(base.sales || [], net);
  if (packs.morning) {
    report('Daily Sales net', byDay(sales, net), had);
    report('Hourly net', byDay(packs.morning.hourly || [], r => [r[0], r[1], r[8]]), byDay(base.hourly || [], r => [r[0], r[1], r[8]]));
    report('Payments', byDay(packs.morning.payments || [], r => [r[0], r[1], r[4]]), byDay(base.payments || [], r => [r[0], r[1], r[4]]));
  }
  const exVat = byDay(base.sales || [], r => [r[0], r[1], (r[9] || 0) - (r[5] || 0)]), item = { out: 1, v: r => r[4] };
  if (packs.items) {
    const got = byDay(parts(packs.items.cat?.months, item), r => r);
    report('Item sales', got, byDay(parts(months, item), r => r));
    report('Item sales against Daily Sales without VAT', got, exVat);
  }
  if (packs.customers) report('Invoices against Daily Sales net', byDay(parts(packs.customers.cat?.cinv, { out: 2, v: r => (r[4] ? -1 : 1) * Math.abs(r[9] || 0) }), r => r), had);
  return lines;
}
