// Diagnostic (Run workflow → probe = hourly): opens Reports → Sales → Hourly Sales for one day and
// prints how the table is laid out (page-size options, pager buttons, row and outlet counts) so a
// pull that reads only part of the table can be fixed. Prints UI labels and counts only, no figures.
export async function probeHourly(page, day, log) {
  const info = await page.evaluate(async d => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const norm = s => String(s || '').replace(/\s+/g, ' ').trim();
    const findUI = (sel, t) => [...document.querySelectorAll(sel)].find(el => norm(el.textContent).toLowerCase() === t.toLowerCase() && el.getClientRects().length);
    const click = (sel, t) => { const el = findUI(sel, t); if (el) el.click(); return !!el; };
    const out = [];
    (click('aside a, aside button, nav a, nav button', 'Reports') || click('button,a', 'Reports')); await sleep(2500);
    click('[role=tab]', 'Sales'); await sleep(1500);
    out.push('Hourly tab found: ' + click('[role=tab]', 'Hourly Sales')); await sleep(3000);
    const main = () => document.querySelector('main');
    const sels = () => [...main().querySelectorAll('select')].filter(s => s.getClientRects().length);
    out.push('Selects: ' + sels().map(s => '[' + [...s.options].map(o => o.value).join('|') + '] = ' + s.value).join(' ; '));
    const setSel = (s, v) => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, v); s.dispatchEvent(new Event('change', { bubbles: true })); };
    const g = sels().find(s => [...s.options].some(o => o.value === 'outlet-hour')); if (g) { setSel(g, 'outlet-hour'); await sleep(600); }
    const setVal = (el, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
    const [a, b] = [...main().querySelectorAll('input[type=date]')].filter(el => el.getClientRects().length); if (a && b) { setVal(a, d); setVal(b, d); }
    await sleep(300);
    const ap = [...main().querySelectorAll('button')].find(el => /^apply\b/i.test(norm(el.textContent)) && el.getClientRects().length); if (ap && !ap.disabled) ap.click();
    for (let i = 0; i < 120; i++) { await sleep(250); if (!/Loading/i.test(main().innerText) && main().querySelector('table tbody tr')) break; }
    await sleep(1500);
    const describe = label => {
      const tables = [...main().querySelectorAll('table')].filter(t => t.getClientRects().length);
      out.push(label + ': visible tables ' + tables.length + '; ' + tables.map(t => { const rows = [...t.querySelectorAll('tbody tr')]; return rows.length + ' rows, ' + new Set(rows.map(r => norm(r.children[0]?.textContent))).size + ' distinct first cells, headers [' + [...t.querySelectorAll('thead th')].map(h => norm(h.textContent).slice(0, 20)).join('|') + ']'; }).join(' ; '));
    };
    describe('Default page size');
    out.push('Selects now: ' + sels().map(s => '[' + [...s.options].map(o => o.value).join('|') + '] = ' + s.value).join(' ; '));
    const btns = [...main().querySelectorAll('button')].filter(el => el.getClientRects().length).map(el => norm(el.textContent || el.getAttribute('aria-label') || el.title).slice(0, 25)).filter(t => t.length < 25);
    out.push('Buttons: ' + btns.join(' | '));
    out.push('Pager text: ' + (main().innerText.match(/(page\s*\d+\s*(of|\/)\s*\d+|\d+\s*[–-]\s*\d+\s*of\s*\d+|showing[^\n]{0,40}|rows per page[^\n]{0,20})/ig) || []).join(' | '));
    const pz = sels().find(s => [...s.options].some(o => /^\d+$/.test(o.value)));
    if (pz) { const max = [...pz.options].map(o => o.value).filter(v => /^\d+$/.test(v)).sort((x, y) => y - x)[0]; setSel(pz, max); await sleep(2500); describe('Largest page size ' + max); }
    return out;
  }, day);
  info.forEach(t => log(t.replace(/\d[\d,]*\.\d+/g, '#')));
}
