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
  const y = new Date(Date.now() + 6 * 36e5 - 864e5).toISOString().slice(0, 10);
  // How the cells are written (digits as #, letters as a) and whether a GRN number repeats: what a parser needs, no values.
  const shape = `const t=[...main().querySelectorAll('table')].filter(vis)[0];if(!t)return ['no table'];const h=[...t.tHead.rows[t.tHead.rows.length-1].cells].map(txt),rows=[...t.tBodies].flatMap(b=>[...b.rows]);
    const sh=v=>v.replace(/[A-Za-z]/g,'a').replace(/\\d/g,'#').replace(/a+/g,'a').slice(0,40),g=h.findIndex(x=>/^GRN NO/.test(x.toUpperCase()));
    return ['rows '+rows.length+', of '+((main().innerText.match(/([\\d,]+)\\s+rows/)||[])[1]||'?')+(g<0?'':', different GRN numbers '+new Set(rows.map(r=>txt(r.cells[g]))).size)].concat(h.map((c,i)=>{if(!/DATE|VALUE|PAY|PAID|BILLED|DAYS|%|SALES|BILL|CUSTOMERS|WEEKS|GRN NO|PO NO/.test(c.toUpperCase()))return '';const m={};for(const r of rows){const k=sh(txt(r.cells[i]));m[k]=(m[k]||0)+1}return c+' → '+Object.entries(m).sort((a,b)=>b[1]-a[1]).slice(0,6).map(([k,n])=>k||'(empty)').join('  ·  ')}).filter(Boolean))`;
  const from1 = `const d=[...main().querySelectorAll('input[type=date]')].filter(vis);if(d.length>1){set(d[0],'2026-11-24');await sleep(200);set(d[1],arg[2]);await sleep(500)}await settle(60000);const s=[...main().querySelectorAll('select')].find(s=>[...s.options].some(o=>o.value==='500'));if(s){Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'500');s.dispatchEvent(new Event('change',{bubbles:true}));await sleep(1500);await settle(20000)}`;
  const pager = `return [...main().querySelectorAll('.sdt-footer,.sdt-pager,.ins-pager')].filter(vis).map(e=>e.className+': '+txt(e).slice(0,120)+' sizes '+[...e.querySelectorAll('option')].map(txt).join('/')).concat('date boxes '+[...main().querySelectorAll('input[type=date]')].filter(vis).map(i=>i.value).join(' to '),'tables '+[...main().querySelectorAll('table')].filter(vis).length)`;
  const jobs = [['Data Quality', 'All problems'], ['Anomalies', 'Review list'], ['', '']].map(([r, t]) => async p => {
    const o = r ? await run(p, `menu().find(e=>txt(e)==='Reports').click();await sleep(2000);await settle(20000);await tab('^Analytics$');await tab('^'+arg[0]+'$');await tab('^'+arg[1]);` + pager, [r, t])
      : await run(p, `menu().find(e=>txt(e)==='Weekly Scorecard').click();await sleep(3000);await settle(90000);` + pager);
    log('— ' + (r || 'Weekly Scorecard') + ' ' + t); o.forEach(x => log('    ' + x));
  });
  await Promise.all(pages.map(async p => { for (let j; (j = jobs.shift());) try { await j(p); } catch (e) { log('⚠ ' + String(e.message).split('\n')[0].slice(0, 140)); } }));
}
