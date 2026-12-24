// One outlet's data in every published dataset (Run workflow → audit = its short code, such as OCL): for the last
// 7 days, today included, how many rows each dataset holds for it. The log is public: dates and row counts only.
const norm = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');

export async function outletCheck(get, log, code) {
  const all = (await get('/api/master'))?.outlets || [], master = all.find(o => o.code === code);
  if (!master) throw Error('No outlet with this short code in the outlet master.');
  log(code + ' in the outlet master: ' + (master.status || '-') + ', ' + (master.main ? 'Main' : 'Other') + ' outlets.');
  const keys = new Set([master.code, master.storeCode, master.full, ...String(master.aliases || '').split(/\s*[,;|]\s*(?=[A-Za-z])/)].map(norm).filter(n => n && n !== 'freshsupermart'));
  const exact = new Set([master.storeCode, master.full]), is = v => keys.has(norm(v)), other = new Set();
  const day = n => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date(Date.now() - n * 864e5));
  const days = [6, 5, 4, 3, 2, 1, 0].map(day), found = {};
  // rows: [day, outlet name or ID] pairs
  const show = (name, rows) => {
    const own = rows.filter(r => is(r[1])), n = {};
    own.forEach(r => { n[r[0]] = (n[r[0]] || 0) + 1; if (!exact.has(r[1])) other.add(name); });
    found[name] = own.length;
    log(name + ': ' + (own.length ? days.filter(d => n[d]).map(d => d.slice(5) + ' = ' + n[d] + ' rows').join(', ') || own.length + ' rows, none in the last 7 days' : 'no rows') + '; newest day in the dataset ' + (rows.reduce((m, r) => r[0] > m ? r[0] : m, '') || '-'));
  };
  const data = (await get('/api/data'))?.data || {};
  show('Daily Sales', (data.sales || []).map(r => [r[0], is(r[1]) ? r[1] : r[12]]));
  show('Hourly Sales', data.hourly || []);
  show('Payments', data.payments || []);
  show('Category Mix', (data.categories || []).map(r => [r[1], r[2]]));
  show('Budget', data.budget || []);
  const month = day(0).slice(0, 7), date = r => month + '-' + String(r[0]).padStart(2, '0');
  const items = await get('/api/cat?part=month&m=' + month), inv = await get('/api/cat?part=cinv&m=' + month);
  show('Item sales', (items?.rows || []).map(r => [date(r), items.outlets[r[1]]]));
  show('Invoices', (inv?.rows || []).map(r => [date(r), inv.outlets[r[2]]]));
  const stock = await get('/api/cat?part=stock'), sku = await get('/api/cat?part=skustock');
  show('Stock (item report)', (stock?.rows || []).map(r => [String(stock.at).slice(0, 10), stock.outlets[r[0]]]));
  show('Stock report', (sku?.rows || []).map(r => [sku.day, sku.stores[r[0]]]));
  const proc = (await get('/api/proc'))?.data || {};
  for (const k of ['pos', 'poList', 'prs', 'rns']) log('Procurement ' + k + ': ' + (proc[k] || []).filter(r => r.some(v => typeof v === 'string' && v.split('|').some(is))).length + ' rows name this outlet');
  // The Portal credits a name without a place to one outlet only by chance: none should exist.
  const bare = [...(data.sales || []).map(r => r[12]), ...(data.hourly || []).map(r => r[1]), ...(data.payments || []).map(r => r[1]), ...(data.categories || []).map(r => r[2]), ...(items?.outlets || []), ...(inv?.outlets || []), ...(stock?.outlets || []), ...(sku?.stores || [])].filter(n => norm(n) === 'freshsupermart').length;
  log('Rows named only "Fresh Super Mart", with no place: ' + bare);
  // Each Back Office report against Daily Sales: this outlet's ratio, then the range over the other outlets (no amounts).
  const codes = new Map(all.flatMap(o => [o.code, o.storeCode, o.full, ...String(o.aliases || '').split(/\s*[,;|]\s*(?=[A-Za-z])/)].map(norm).filter(n => n && n !== 'freshsupermart').map(n => [n, o.code])));
  const sums = rows => rows.reduce((m, [d, name, v]) => { const k = d + '|' + (is(name) ? code : codes.get(norm(name))); m[k] = (m[k] || 0) + (Number(v) || 0); return m; }, {});
  const sale = f => sums((data.sales || []).map(r => [r[0], is(r[1]) || codes.has(norm(r[1])) ? r[1] : r[12], f(r)]));
  const net = sale(r => r[9]), exVat = sale(r => r[9] - (r[5] || 0)), bills = sale(r => r[10]), units = sale(r => r[3]);
  const pct = x => (x * 100).toFixed(1) + '%';
  const ratio = (name, part, base) => log(name + ': ' + (days.filter(d => base[d + '|' + code] || part[d + '|' + code]).map(d => {
    const own = base[d + '|' + code], rest = Object.keys(part).filter(k => k.startsWith(d) && k !== d + '|' + code && base[k] > 0).map(k => part[k] / base[k]);
    return d.slice(5) + ' = ' + (own ? pct((part[d + '|' + code] || 0) / own) : 'no sales') + (rest.length ? ' (others ' + pct(Math.min(...rest)) + ' to ' + pct(Math.max(...rest)) + ')' : '');
  }).join(', ') || 'no days'));
  const itemRows = i => sums((items?.rows || []).map(r => [date(r), items.outlets[r[1]], r[i]])), invRows = f => sums((inv?.rows || []).map(r => [date(r), inv.outlets[r[2]], f(r)]));
  ratio('Hourly Sales vs Daily Sales', sums((data.hourly || []).map(r => [r[0], r[1], r[8]])), net);
  ratio('Payments vs Daily Sales', sums((data.payments || []).map(r => [r[0], r[1], r[4]])), net);
  ratio('Item sales vs Daily Sales without VAT', itemRows(4), exVat);
  ratio('Item units vs Daily Sales units', itemRows(3), units);
  ratio('Invoice totals vs Daily Sales', invRows(r => (r[4] ? -1 : 1) * Math.abs(Number(r[9]) || 0)), net);
  ratio('Invoice count vs Daily Sales bills', invRows(r => r[4] ? 0 : 1), bills);
  show('Item rows with units or sales (the rest are stock movements)', (items?.rows || []).filter(r => r[3] || r[4]).map(r => [date(r), items.outlets[r[1]]]));
  show('Return invoices', (inv?.rows || []).filter(r => r[4]).map(r => [date(r), inv.outlets[r[2]]]));
  const zero = (data.sales || []).filter(r => is(r[1]) && !(r[9] > 0)).map(r => r[0]);
  log('Daily Sales days with a zero or negative net: ' + (zero.join(', ') || 'none'));
  if (other.size) log('Name differs from the outlet master (matched by its letters only): ' + [...other].join(', '));
  return found;
}
