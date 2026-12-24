// Diagnostic (Run workflow → probe = survey): walks every menu page and every Reports tab of the Back Office and
// prints what each one offers now, to compare with the Portal, a few tabs side by side. It only opens pages and tabs, never another button.
// The log is public: labels, column names and counts only, digits masked; long option lists (names) are only counted.
export async function probeSurvey(pages, log) {
  const skip = /log ?out|sign ?out|@/i;
  const lib = `const sleep=ms=>new Promise(r=>setTimeout(r,ms)),txt=e=>String(e?.innerText||e?.textContent||'').replace(/\\s+/g,' ').trim(),
    main=()=>document.querySelector('main')||document.body,vis=e=>e.getClientRects().length>0,
    menu=()=>[...document.querySelectorAll('aside a,aside button')].filter(e=>vis(e)&&txt(e)&&txt(e).length<50),
    tabs=()=>[...main().querySelectorAll('[role=tab]')].filter(vis),
    settle=async ms=>{const t0=Date.now();let was='',since=Date.now();while(Date.now()-t0<ms){await sleep(300);const n=main().innerText;if(n!==was||/Loading/.test(n)){was=n;since=Date.now()}else if(Date.now()-since>1500)return true}return false};`;
  const call = page => (body, arg) => page.evaluate(new Function('arg', `return (async()=>{${lib}${body}})()`), arg);
  const mask = t => t.replace(/\d/g, '#');
  // One page as it stands: what a reader can choose and which columns come back.
  const show = async (run, name, known) => {
    const r = await run(`await settle(30000);const own=e=>vis(e)&&!e.closest('table,[role=tablist],aside');
      return {loading:/Loading/.test(main().innerText),heads:[...main().querySelectorAll('h1,h2,h3,h4')].filter(vis).map(e=>txt(e).slice(0,60)).filter(t=>!/^good /i.test(t)).slice(0,14),
      tabs:tabs().map(txt).filter(t=>!arg.includes(t)),dates:[...main().querySelectorAll('input[type=date],input[type=month]')].filter(vis).length,
      sel:[...main().querySelectorAll('select')].filter(vis).map(s=>s.options.length<=6?'['+[...s.options].map(txt).join('/')+']':'['+txt(s.options[0])+' +'+(s.options.length-1)+']'),
      btn:[...main().querySelectorAll('button')].filter(b=>own(b)&&b.getAttribute('role')!=='tab').map(b=>txt(b).slice(0,24)||b.title||b.getAttribute('aria-label')||'').filter((t,i,a)=>t&&a.indexOf(t)===i).slice(0,24),
      tables:[...main().querySelectorAll('table')].filter(vis).slice(0,8).map(t=>[...(t.tHead?.rows[t.tHead.rows.length-1]?.cells||[])].map(c=>txt(c).slice(0,40)).join(' | ')),
      rows:!!main().querySelector('tbody tr'),
      empty:[...main().querySelectorAll('p,div,span,td')].filter(e=>vis(e)&&!e.children.length&&/^(no |nothing|not )/i.test(txt(e))&&txt(e).length<80).map(txt).slice(0,2)}`, known);
    const out = ['— ' + name + (r.loading ? ' (still loading)' : '') + ': ' + (r.dates ? r.dates + ' date boxes' : 'no dates') + (r.rows ? ', has rows' : ', no rows')].concat(
      r.heads.length ? '    headings: ' + r.heads.join(' | ') : [], r.tabs.length ? '    tabs: ' + r.tabs.join(' | ') : [], r.sel.length ? '    filters: ' + r.sel.join(' ') : [],
      r.btn.length ? '    buttons: ' + r.btn.join(' | ') : [], r.tables.map((t, i) => '    columns' + (i ? ' (next table)' : '') + ': ' + t), r.empty.length ? '    note: ' + r.empty.join(' | ') : []);
    out.forEach((t, i) => log(i ? mask(t) : t));
  };
  // Every tab takes the next piece of work; one that fails is named and the rest go on.
  const share = async (list, name, f) => { const left = [...list]; await Promise.all(pages.map(async page => { const run = call(page); for (let x; (x = left.shift()) !== undefined;) try { await f(run, x); } catch (e) { log('⚠ ' + name(x) + ': ' + String(e.message).split('\n')[0].slice(0, 120)); } })); };
  const openMenu = async (run, t) => { if (!await run(`const e=menu().find(e=>txt(e)===arg);if(!e)return false;e.click();await sleep(1500);return true`, t)) throw Error('menu entry not found'); };

  // Closed menu groups are opened first, so their pages are listed too.
  for (const p of pages) await call(p)(`for(const b of [...document.querySelectorAll('aside [aria-expanded="false"]')].filter(vis)){b.click();await sleep(400)}`);
  const items = (await call(pages[0])(`return menu().map(txt)`)).filter((t, i, a) => !skip.test(t) && a.indexOf(t) === i);
  log('Menu: ' + mask(items.join(' | ')));
  await share(items.filter(t => t !== 'Reports'), t => t, async (run, t) => { await openMenu(run, t); await show(run, 'PAGE ' + t, []); });

  // The first tab list is the report groups, the second the reports of the group that is open.
  const list = n => `const l=[...main().querySelectorAll('[role=tablist]')].filter(vis)[${n}],ts=l?[...l.querySelectorAll('[role=tab]')]:[];`;
  const tab = async (run, n, t) => { if (!await run(list(n) + `const e=ts.find(e=>txt(e)===arg);if(!e)return false;e.click();await sleep(1200);return true`, t)) throw Error('tab not found'); };
  for (const p of pages) { await openMenu(call(p), 'Reports'); await call(p)(`await settle(20000)`); }
  const first = call(pages[0]), groups = await first(list(0) + 'return ts.map(txt)'), work = [];
  log('REPORT GROUPS: ' + groups.join(' | '));
  for (const g of groups) {
    await tab(first, 0, g); await first(`await settle(8000)`);
    const reps = await first(list(1) + 'return ts.map(txt)');
    log('GROUP ' + g + ': ' + (reps.join(' | ') || 'no report tabs'));
    work.push(...(reps.length ? reps.map(r => [g, r, reps]) : [[g, '', []]]));
  }
  await share(work, ([g, r]) => g + ' › ' + r, async (run, [g, r, reps]) => { await tab(run, 0, g); if (r) { await run(`await settle(8000)`); await tab(run, 1, r); } await show(run, g + ' › ' + r, [...groups, ...reps]); });
}
