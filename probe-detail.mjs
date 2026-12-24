// Diagnostic (Run workflow → probe = detail): looks closer at the pages and inner tabs that are new to the Portal.
// Public log: labels, column names, counts and the words of status columns only; digits masked, no names, no amounts.
export async function probeDetail(pages, log) {
  const lib = `const sleep=ms=>new Promise(r=>setTimeout(r,ms)),txt=e=>String(e?.innerText||e?.textContent||'').replace(/\\s+/g,' ').trim(),
    main=()=>document.querySelector('main')||document.body,vis=e=>e.getClientRects().length>0,
    menu=()=>[...document.querySelectorAll('aside a,aside button')].filter(e=>vis(e)&&txt(e)),
    tabs=()=>[...main().querySelectorAll('[role=tab]')].filter(vis),
    settle=async ms=>{const t0=Date.now();let was='',since=Date.now();while(Date.now()-t0<ms){await sleep(300);const n=main().innerText;if(n!==was||/Loading/.test(n)){was=n;since=Date.now()}else if(Date.now()-since>2000)return true}return false},
    tab=async re=>{const e=tabs().find(e=>new RegExp(re).test(txt(e)));if(!e)return false;e.click();await sleep(1200);await settle(30000);return true},
    set=(i,v)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,v);i.dispatchEvent(new Event('input',{bubbles:true}));i.dispatchEvent(new Event('change',{bubbles:true}))};`;
  const run = (page, body, arg) => page.evaluate(new Function('arg', `return (async()=>{${lib}${body}})()`), arg);
  const look = `const ST=/STATUS|SUBMITTED|GENERATED|MATURITY|AGEING|SEVERITY|PRIORITY|^TYPE|GROUP|FIXED/;
    return {heads:[...main().querySelectorAll('h1,h2,h3,h4')].filter(vis).map(txt).filter(t=>!/morning|afternoon|evening/i.test(t)).slice(0,20),
     inner:tabs().map(txt),pager:[...main().querySelectorAll('.sdt-footer,.sdt-pager,.ins-pager')].filter(vis).map(e=>(txt(e).match(/[\\d,]+ rows|of [\\d,]+/)||[''])[0].length).join('/'),
     opts:[...main().querySelectorAll('select')].filter(vis).filter(s=>s.options.length>6&&s.options.length<14&&/^any|^all /i.test(txt(s.options[0]))).slice(0,4).map(s=>[...s.options].map(txt).join('/')),
     tables:[...main().querySelectorAll('table')].filter(vis).slice(0,6).map(t=>{const h=[...(t.tHead?.rows[t.tHead.rows.length-1]?.cells||[])].map(txt),rows=[...t.tBodies].flatMap(b=>[...b.rows]);
      return {h:h.join(' | '),n:rows.length,words:h.map((c,i)=>{if(!ST.test(c.toUpperCase()))return '';const v=[...new Set(rows.map(r=>txt(r.cells[i]).slice(0,40)))];return v.length&&v.length<=14?c+' = '+v.join('/'):''}).filter(Boolean)}})}`;
  const say = (name, r) => { const m = t => log(t.replace(/\d/g, '#')); m('— ' + name); if (!r) return; m('    headings: ' + r.heads.join(' | ')); m('    tabs: ' + r.inner.join(' | ')); r.opts.forEach(o => m('    choices: ' + o)); r.tables.forEach(t => { log('    ' + t.n + ' rows on page'); m('    columns: ' + t.h); t.words.forEach(w => m('      ' + w)); }); };
  const y = new Date(Date.now() + 6 * 36e5 - 864e5).toISOString().slice(0, 10);
  const jobs = [
    ...[['Vendor & Payables', 'GRN Bill Status'], ['Procurement', 'Consignment']].map(([g, r]) => async p => {
      await run(p, `menu().find(e=>txt(e)==='Reports').click();await sleep(2000);await settle(20000);await tab('^'+arg[0]+'$');await tab('^'+arg[1]+'$');const d=[...main().querySelectorAll('input[type=date]')].filter(vis);if(d.length>1){set(d[0],'2026-11-01');await sleep(200);set(d[1],arg[2]);await sleep(500)}const a=[...main().querySelectorAll('button')].find(b=>vis(b)&&/^Apply$/.test(txt(b)));if(a&&!a.disabled)a.click();await sleep(1500);await settle(60000);const s=[...main().querySelectorAll('select')].find(s=>[...s.options].some(o=>o.value==='500'));if(s){Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'500');s.dispatchEvent(new Event('change',{bubbles:true}));await sleep(1500);await settle(20000)}`, [g, r, y]);
      say(g + ' › ' + r + ' (from 1 Nov)', await run(p, look));
    }),
    ...[['Data Quality', ['By group', 'Who is responsible', 'All problems', 'Negative stock']], ['Anomalies', ['Review list', 'Checks']]].map(([r, inner]) => async p => {
      await run(p, `menu().find(e=>txt(e)==='Reports').click();await sleep(2000);await settle(20000);await tab('^Analytics$');await tab('^'+arg+'$')`, r);
      for (const t of inner) say(r + ' › ' + t, await run(p, `if(!await tab('^'+arg))return null;` + look, t));
    }),
    async p => { await run(p, `menu().find(e=>txt(e)==='Weekly Scorecard').click();await sleep(3000);await settle(90000)`); say('Weekly Scorecard', await run(p, look)); },
    ...['Sales', 'Items', 'Vendors', 'Pricing', 'Customers', 'Inventory / Stock', 'Procurement'].map(m => async p => {
      const inner = await run(p, `menu().find(e=>txt(e)===arg).click();await sleep(2000);await settle(20000);return tabs().map(txt)`, m);
      for (const t of inner.slice(1)) say('PAGE ' + m + ' › ' + t, await run(p, `const e=tabs().find(e=>txt(e)===arg);if(!e)return null;e.click();await sleep(1200);await settle(20000);` + look, t));
    })
  ];
  await Promise.all(pages.map(async p => { for (let j; (j = jobs.shift());) try { await j(p); } catch (e) { log('⚠ ' + String(e.message).split('\n')[0].slice(0, 140)); } }));
}
