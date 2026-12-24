// Coverage check (Run workflow → audit = yes): reads the published Portal data and prints, for each
// dataset the reports use, which days from 1 Nov 2026 (or the run's start date) through yesterday are present, and whether its
// daily totals agree with Daily Sales. The log is public, so it prints only dates, day/row counts and
// ratios (as %): no amounts, outlet names or item names.
export async function audit(get, log) {
  const dhaka = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
  const y = new Date(dhaka + 'T12:00:00Z'); y.setUTCDate(y.getUTCDate() - 1);
  const FROM = (process.env.PULL_FROM || '').trim() || '2026-11-01', TO = y.toISOString().slice(0, 10);
  const want = []; for (let d = new Date(FROM + 'T12:00:00Z'); d.toISOString().slice(0, 10) <= TO; d.setUTCDate(d.getUTCDate() + 1)) want.push(d.toISOString().slice(0, 10));
  const months = [...new Set(want.map(d => d.slice(0, 7)))];
  const isDay = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}/.test(s);
  const short = list => { // compress a date list into ranges
    const out = []; let a = null, b = null;
    for (const d of list.slice().sort()) { const n = new Date(d + 'T12:00:00Z'); n.setUTCDate(n.getUTCDate() - 1); if (b && n.toISOString().slice(0, 10) === b) b = d; else { if (a) out.push(a === b ? a : a + '..' + b); a = b = d; } }
    if (a) out.push(a === b ? a : a + '..' + b); return out.join(', ') || 'none';
  };
  const pct = x => (x * 100).toFixed(1) + '%';
  const lines = [];
  const say = t => { lines.push(t); log(t); };
  const cover = (name, days) => {
    const have = new Set(days), miss = want.filter(d => !have.has(d)), inRange = want.filter(d => have.has(d));
    say(name + ': ' + (inRange.length ? inRange[0] + ' to ' + inRange.at(-1) : 'no days') + ', ' + inRange.length + '/' + want.length + ' days; missing: ' + short(miss));
    return have;
  };
  // ratio check per day: a / b; flag days outside [lo, hi]
  const recon = (name, a, b, lo, hi) => {
    const off = [], rs = [];
    for (const d of want) { if (!(b.get(d) > 0)) continue; const r = (a.get(d) || 0) / b.get(d); rs.push(r); if (r < lo || r > hi) off.push(d + ' ' + pct(r)); }
    rs.sort((p, q) => p - q);
    say(name + ': ' + (off.length ? 'OFF on ' + off.length + ' days: ' + off.join(', ') : 'ok on all ' + rs.length + ' days') + (rs.length ? ' (ratio min ' + pct(rs[0]) + ', median ' + pct(rs[rs.length >> 1]) + ', max ' + pct(rs.at(-1)) + ')' : ''));
  };
  const sum = () => new Map();
  const add = (m, k, v) => m.set(k, (m.get(k) || 0) + (Number(v) || 0));

  const raw = (await get('/api/data')) || {}, data = raw.data || raw; // the API wraps the published blob in {data}
  const S = data.sales || [];
  // Daily Sales: [date, store, segment, qty, salesAmt, vat, disc, ret, cogs, net, invoices, cc, name]
  const net = sum(), gross = sum(), exVat = sum(), bills = sum(), qty = sum(), outletDays = new Map();
  const manual = id => /tej|athlete|hub/i.test(String(id)); // Tej / Hub: typed in from WhatsApp, not in Back Office
  const boNet = sum(), boExVat = sum(), boBills = sum(), boQty = sum();
  for (const r of S) if (isDay(r[0]) && !manual(r[1])) { add(boNet, r[0], r[9]); add(boExVat, r[0], (r[9] || 0) - (r[5] || 0)); add(boBills, r[0], r[10]); add(boQty, r[0], r[3]); }
  for (const r of S) { if (!isDay(r[0])) continue; add(net, r[0], r[9]); add(gross, r[0], r[4]); add(exVat, r[0], (r[9] || 0) - (r[5] || 0)); add(bills, r[0], r[10]); add(qty, r[0], r[3]); (outletDays.get(r[0]) || outletDays.set(r[0], new Set()).get(r[0])).add(r[1]); }
  say('Checked ' + FROM + ' to ' + TO + ' (' + want.length + ' days)');
  cover('Daily Sales', [...net.keys()].filter(d => net.get(d) > 0));
  const oc = want.map(d => (outletDays.get(d) || new Set()).size);
  say('Daily Sales outlets per day: ' + want.map((d, i) => d.slice(5) + '=' + oc[i]).join(' '));
  say('WhatsApp outlets (Tej/Hub) with sales per day: ' + want.map(d => d.slice(5) + '=' + new Set(S.filter(r => r[0] === d && manual(r[1]) && (r[9] || 0) > 0).map(r => r[1])).size).join(' '));
  const noCogs = want.filter(d => S.some(r => r[0] === d && (r[9] || 0) > 0 && typeof r[8] !== 'number'));
  say('Daily Sales days with some rows lacking cost (COGS): ' + short(noCogs));
  const budget = sum(); for (const b of data.budget || []) if (isDay(b[0])) add(budget, b[0], b[3]);
  cover('Budget', [...budget.keys()].filter(d => budget.get(d) > 0));

  // Hourly: [date, outletName, hour, units, bills?, ..., net(8), bills(9)]
  const hNet = sum(), hB = sum(), hU = sum();
  for (const r of data.hourly || []) if (isDay(r[0])) { add(hNet, r[0], r[8]); add(hB, r[0], r[9]); add(hU, r[0], r[3]); }
  cover('Hourly Sales', [...hNet.keys()]);
  // Hourly rows: [date, outlet, hour, bills, units, sales, disc, returns, net incl VAT, vat]
  for (const [i, lbl] of [[3, 'bills'], [4, 'units'], [5, 'sales'], [8, 'net'], [9, 'vat']]) {
    const m = sum(); for (const r of data.hourly || []) if (isDay(r[0])) add(m, r[0], r[i]);
    const base = { bills: boBills, units: boQty, net: boNet, sales: boNet, vat: boNet }[lbl];
    recon('Hourly ' + lbl + ' (col ' + i + ') vs Back-Office Daily Sales ' + (lbl === 'vat' || lbl === 'sales' ? 'net' : lbl), m, base, 0.97, 1.03);
  }
  const hOut = new Map(); for (const r of data.hourly || []) if (isDay(r[0])) (hOut.get(r[0]) || hOut.set(r[0], new Set()).get(r[0])).add(r[1]);
  say('Hourly outlets per day: ' + want.map(d => d.slice(5) + '=' + (hOut.get(d) || new Set()).size).join(' '));
  const sampleH = (data.hourly || []).find(r => isDay(r[0])); if (sampleH) say('Hourly row width ' + sampleH.length + ', numeric cols: ' + sampleH.map((v, i) => typeof v === 'number' ? i : '').filter(x => x !== '').join(','));

  // Payments: [date, outletName, group, method, amount]
  const pay = sum(); for (const r of data.payments || []) if (isDay(r[0])) add(pay, r[0], r[4]);
  cover('Payment Methods', [...pay.keys()]);
  recon('Payments vs Back-Office Daily Sales net', pay, boNet, 0.97, 1.03);

  // Fairs (Back Office "Extension"): each detail report of a day against the fair's own daily sales. Counts and agreement only.
  const fNet = sum(); for (const r of data.fairSales || []) if (isDay(r[0])) add(fNet, r[0], r[10]);
  say('Fair days: ' + short(want.filter(d => fNet.has(d))));
  for (const [key, i] of [['fairHourly', 9], ['fairPayments', 5], ['fairItems', 10]]) {
    const m = sum(); for (const r of data[key] || []) if (isDay(r[0])) add(m, r[0], r[i]);
    say(key + ': ' + (data[key] || []).length + ' rows'); recon(key + ' vs fairSales', m, fNet, 0.99, 1.01);
  }

  // Category Mix: [month, through, outletName, dept, cat, net, gp, qty] (month-to-date blocks)
  const catM = new Map();
  for (const r of data.categories || []) { const k = r[0]; const c = catM.get(k) || { through: '', net: 0, n: 0 }; if (r[1] > c.through) c.through = r[1]; c.net += Number(r[5]) || 0; c.n++; catM.set(k, c); }
  for (const m of months) {
    const c = catM.get(m);
    if (!c) { say('Category Mix ' + m + ': missing'); continue; }
    let s = 0, sx = 0; for (const d of want) if (d.slice(0, 7) === m && d <= c.through) { s += boNet.get(d) || 0; sx += boExVat.get(d) || 0; }
    say('Category Mix ' + m + ': through ' + c.through + ', ' + c.n + ' rows; vs Daily Sales net ' + (s ? pct(c.net / s) : '-') + ', vs net−VAT ' + (sx ? pct(c.net / sx) : '-'));
  }

  // Item (SKU) sales per month part: {days, outlets, items, rows: [day, outlet, item, qty, net]}
  const iNet = sum(), iQty = sum(), iDays = [];
  const cust = sum(), custBills = sum(), cDays = [];
  for (const m of months) {
    const ch = await get('/api/cat?part=month&m=' + m);
    if (ch && Array.isArray(ch.rows)) { iDays.push(...(ch.days || [])); for (const r of ch.rows) { const d = m + '-' + String(r[0]).padStart(2, '0'); add(iNet, d, r[4]); add(iQty, d, r[3]); } }
    const ci = await get('/api/cat?part=cinv&m=' + m);
    // invoices: [day, hour, outlet, customer, type(0 sale/1 return), lines, qty, regular, discount, basket, vat, ...]
    if (ci && Array.isArray(ci.rows)) { cDays.push(...(ci.days || [])); for (const r of ci.rows) { const d = m + '-' + String(r[0]).padStart(2, '0'); add(cust, d, (r[4] ? -1 : 1) * Math.abs(Number(r[9]) || 0)); if (!r[4]) add(custBills, d, 1); } }
  }
  cover('Item (SKU) sales, published days', iDays);
  recon('Item net vs Back-Office Daily Sales net−VAT', iNet, boExVat, 0.98, 1.02);
  recon('Item units vs Back-Office Daily Sales units', iQty, boQty, 0.98, 1.02);
  cover('Customer invoices, published days', cDays);
  recon('Invoice basket (sales−returns) vs Back-Office Daily Sales net', cust, boNet, 0.97, 1.03);
  recon('Invoice count vs Back-Office Daily Sales invoices', custBills, boBills, 0.97, 1.03);

  const meta = (await get('/api/cat')) || {};
  say('Catalogue: items ' + (meta.items ?? '-') + ', tree at ' + String(meta.treeAt || '-').slice(0, 10) + ', stock at ' + String(meta.stockAt || '-').slice(0, 10) + ', SKU stock day ' + (meta.stockDay || '-') + ', customers through ' + (meta.customerThrough || '-'));

  // Procurement: per list, days found in date-like columns
  const proc = (await get('/api/proc')) || {};
  const P = proc.data || proc;
  for (const [k, rows] of Object.entries(P)) {
    if (!Array.isArray(rows) || !rows.length || !Array.isArray(rows[0])) continue;
    const ds = new Set(); for (const r of rows) for (const v of r) if (isDay(v)) { ds.add(v.slice(0, 10)); break; }
    const inR = [...ds].filter(d => d >= FROM && d <= TO).sort();
    say('Procurement ' + k + ': ' + rows.length + ' rows; ' + (inR.length ? inR.length + ' days with rows, ' + inR[0] + ' to ' + inR.at(-1) : 'no dated rows in range') + (ds.size ? ' (all dates ' + [...ds].sort()[0] + ' to ' + [...ds].sort().at(-1) + ')' : ''));
  }
  const vs = new Map(); for (const r of P.vendorSales || []) { if (!vs.has(r[0]) || r[1] > vs.get(r[0])) vs.set(r[0], r[1]); }
  say('Supplier sales months: ' + ([...vs].map(([m, t]) => m + ' through ' + t).join(', ') || 'none'));
  for (const [k, v] of Object.entries((proc.meta || {}).syncReport || P.syncReport || {})) say('Procurement sync ' + k + ': ' + (v.status || '-') + ' at ' + String(v.at || '-').slice(0, 16));

  const grn = await get('/api/grn-bills');
  if (grn) { const rows = grn.rows || grn.bills || grn.data || []; const ds = new Set(); for (const r of Array.isArray(rows) ? rows : []) { const v = Object.values(r).find(isDay); if (v) ds.add(v.slice(0, 10)); } say('GRN bills: ' + (Array.isArray(rows) ? rows.length : 0) + ' rows, ' + (ds.size ? [...ds].sort()[0] + ' to ' + [...ds].sort().at(-1) : 'no dates')); }
  return lines;
}
