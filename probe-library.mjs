// Diagnostic (Run workflow → probe = library, library_only = report ids, start / end): opens each Report
// Library tab like the Portal's pull does, applies the first 31 days, and prints what the page shows after
// up to 3 minutes (tabs, tables, headers, pager, short notices, buttons). UI labels and counts only: digits are masked.
export async function probeLibrary(page, reports, from, to, log) {
  // What the page asks the Back Office for while a report opens: time and answer code.
  let t0 = 0, calls = [];
  page.on('response', r => { if (['xhr', 'fetch'].includes(r.request().resourceType())) calls.push(((Date.now() - t0) / 1000).toFixed(1) + 's ' + r.status()); });
  for (const rep of reports) {
    t0 = Date.now(); calls = [];
    const info = await page.evaluate(async ({ rep, from, to }) => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      const txt = e => String(e?.innerText || e?.textContent || '').replace(/\s+/g, ' ').trim();
      const main = () => document.querySelector('main') || document.body;
      const tabs = () => [...main().querySelectorAll('[role=tab]')].filter(e => e.offsetParent);
      const out = [], plain = [];
      const nav = [...document.querySelectorAll('aside button,aside a')].find(b => txt(b) === 'Reports');
      if (!nav) return ['Reports menu not found'];
      nav.click(); await sleep(2500);
      out.push('Group tabs: ' + tabs().map(txt).join(' | '));
      const g = tabs().find(t => txt(t) === rep.g); if (!g) return out.concat('Group tab "' + rep.g + '" not found');
      g.click(); await sleep(2000);
      if (rep.r !== rep.g) {
        out.push('Report tabs: ' + tabs().map(txt).join(' | '));
        const s = tabs().find(t => txt(t) === rep.r); if (!s) return out.concat('Report tab not found');
        s.click(); await sleep(3000);
      }
      const ds = [...main().querySelectorAll('input[type=date]')].filter(i => i.offsetParent);
      const set = (i, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, v); i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); };
      out.push('Date inputs: ' + ds.length + '; selects: ' + [...main().querySelectorAll('select')].filter(s => s.offsetParent).map(s => '[' + [...s.options].map(o => txt(o)).slice(0, 8).join('|') + ']').join(' '));
      // Row counts and pager totals every quarter second after the dates change: shows when old rows give way to new ones.
      const snap = () => { const t = [...main().querySelectorAll('table')].filter(t => t.offsetParent)[0]; return (/Loading/.test(main().innerText) ? 'Loading, ' : '') + (t ? (t.tBodies[0]?.rows.length || 0) + ' rows' : 'no table') + ', pager totals ' + ([...main().querySelectorAll('.sdt-footer,.ins-pager')].map(f => (txt(f).match(/of ([\d,]+)|([\d,]+) rows/) || [''])[0]).join('/') || 'none') + ', text ' + main().innerText.length; };
      const track = []; const watch = async ms => { const s0 = Date.now(); let last = track.at(-1)?.[1]; while (Date.now() - s0 < ms) { const n = snap(); if (n !== last) { track.push([Date.now(), n]); last = n; } await sleep(250); } };
      track.push([Date.now(), snap()]); const w0 = Date.now();
      if (ds.length >= 2 && from) { set(ds[0], from); await sleep(150); set(ds[1], to); await watch(300); }
      const ap = [...main().querySelectorAll('button')].find(b => b.offsetParent && /^Apply$/.test(txt(b)));
      out.push('Apply button: ' + (ap ? (ap.disabled ? 'disabled' : 'clicked') : 'none')); if (ap && !ap.disabled) ap.click();
      await watch(15000);
      track.forEach(([t, n]) => plain.push(((t - w0) / 1000).toFixed(1) + 's: ' + n));
      const t0 = Date.now(); let seen = '';
      for (let i = 0; i < 180; i++) { await sleep(1000); seen = /Loading/.test(main().innerText) ? 'still "Loading"' : main().querySelector('table') ? 'table' : 'no table, no "Loading"'; if (seen === 'table') break; }
      out.push('After ' + Math.round((Date.now() - t0) / 1000) + ' s: ' + seen + '; dates kept: ' + (ds.length >= 2 && from ? ds[0].value === from && ds[1].value === to : 'n/a'));
      const tables = [...main().querySelectorAll('table')].filter(t => t.offsetParent);
      out.push('Tables: ' + tables.length + (tables.length ? ' — ' + tables.map(t => (t.tBodies[0]?.rows.length || 0) + ' rows [' + [...(t.tHead?.rows[t.tHead.rows.length - 1]?.cells || [])].map(c => txt(c).slice(0, 18)).join('|') + ']').join(' ; ') : ''));
      out.push('Pager: ' + [...main().querySelectorAll('.sdt-footer,.sdt-pager,.ins-pager')].map(txt).join(' | '));
      out.push('Headings: ' + [...main().querySelectorAll('h1,h2,h3,h4')].filter(e => e.offsetParent).map(e => txt(e).slice(0, 40)).slice(0, 10).join(' | '));
      out.push('Notices: ' + [...main().querySelectorAll('p,div,span')].filter(e => e.offsetParent && !e.children.length && /\b(no |nothing|empty|error|failed|select|choose|timed? ?out)/i.test(txt(e)) && txt(e).length < 90).map(e => txt(e)).slice(0, 8).join(' | '));
      const own = e => e.offsetParent && !e.closest('[role=tab],[role=tablist],aside,select,table');
      out.push('Buttons: ' + [...main().querySelectorAll('button')].filter(b => own(b) && b.getAttribute('role') !== 'tab').map(b => txt(b).slice(0, 20) || b.title || b.getAttribute('aria-label') || '?').slice(0, 25).join(' | '));
      out.push('Labels / texts: ' + [...main().querySelectorAll('label,legend,p,span,div,small,strong')].filter(e => own(e) && !e.children.length && txt(e).length > 1 && txt(e).length < 70).map(txt).filter((t, i, a) => a.indexOf(t) === i).slice(0, 20).join(' | '));
      return [...out, ...plain.map(p => '=' + p)];
    }, { rep, from, to });
    log('— ' + rep.r + ' (' + rep.g + ')');
    info.forEach(t => log('  ' + (t[0] === '=' ? 'After the dates, ' + t.slice(1) : t.replace(/\d/g, '#')))); // counts and seconds only
    log('  Answers: ' + calls.join(' | '));
  }
}
