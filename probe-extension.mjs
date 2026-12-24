// Diagnostic (Run workflow → probe = extension, start = one day): sets the Back Office's own Sales filter to
// "Extensions only" (fairs run by an outlet) and checks how each Sales report answers. The log is public: it
// shows column names, row counts and yes/no checks only, never a row, a name, an amount or a share.
export async function probeExtension(page, day, log) {
  const lib = `const sleep=ms=>new Promise(r=>setTimeout(r,ms)),txt=e=>String(e?.innerText||e?.textContent||'').replace(/\\s+/g,' ').trim(),main=()=>document.querySelector('main')||document.body,vis=e=>e.getClientRects().length>0,
    tabs=()=>[...main().querySelectorAll('[role=tab]')].filter(vis),
    set=(el,v)=>{Object.getOwnPropertyDescriptor((el instanceof HTMLSelectElement?HTMLSelectElement:HTMLInputElement).prototype,'value').set.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))},
    extSel=()=>[...main().querySelectorAll('select')].filter(vis).find(s=>[...s.options].some(o=>/^extensions only$/i.test(o.text.trim()))),
    busy=()=>/Loading/.test(main().innerText);
    const open=async r=>{tabs().find(e=>txt(e)==='Sales').click();await sleep(2000);const t=tabs().find(e=>txt(e)===r);if(!t)return false;t.click();await sleep(3000);for(let i=0;i<60&&busy();i++)await sleep(500);return true};
    const read=async(a,b)=>{const ds=[...main().querySelectorAll('input[type=date]')].filter(vis);if(ds.length>1){if(ds[1].value&&a>ds[1].value){set(ds[1],b);await sleep(150);set(ds[0],a)}else{set(ds[0],a);await sleep(150);set(ds[1],b)}await sleep(300)}
      const ap=[...main().querySelectorAll('button')].find(x=>vis(x)&&/^apply\\b/i.test(txt(x)));if(ap&&!ap.disabled)ap.click();await sleep(1500);for(let i=0;i<120&&busy();i++)await sleep(500);await sleep(800);
      const t=[...main().querySelectorAll('table')].filter(vis)[0];return t?{h:[...t.querySelectorAll('thead th')].map(txt),rows:[...t.querySelectorAll('tbody tr')].map(r=>[...r.children].map(txt)).filter(q=>q.length>3&&!/^(grand )?total/i.test(q[0])),n:+((main().innerText.match(/([\\d,]+)\\s+rows/)||[])[1]||'0').replace(/,/g,'')}:null};
    const only=async()=>{const e=extSel();if(!e)return false;set(e,[...e.options].find(o=>/^extensions only$/i.test(o.text.trim())).value);await sleep(600);return true};`;
  const run = (body, arg) => page.evaluate(new Function('arg', `return (async()=>{${lib}${body}})()`), arg);
  const num = t => parseFloat(String(t).replace(/[^0-9.\-]/g, '')) || 0;
  await run(`[...document.querySelectorAll('aside a,aside button')].find(e=>txt(e)==='Reports').click();await sleep(3000)`);
  const net = t => { const N = t.h.findIndex(h => /^net( sales)? \(incl/i.test(h)); return N < 0 ? null : t.rows.reduce((a, q) => a + num(q[N]), 0); };
  let base = null;
  for (const r of ['Store Sales Summary', 'Hourly Sales', 'Outlet Payment Methods', 'Item Wise Sales', 'Multi Purpose Report', 'Customer Sales', 'Vendor Sales']) {
    const x = await run(`if(!await open(arg.r))return null;const e=extSel(),opts=e?[...e.options].length:0;if(!await only())return {opts};const t=await read(arg.d,arg.d);return {opts,kept:/only/i.test(extSel()?.selectedOptions[0]?.text||''),t}`, { r, d: day });
    if (!x) { log(r + ': tab not found'); continue; }
    if (!x.t) { log(r + ': filter options ' + x.opts + ', no table'); continue; }
    const sum = net(x.t); if (base === null) base = sum;
    log(r + ': filter options ' + x.opts + ', filter kept after Apply ' + x.kept + ', rows on page ' + x.t.rows.length + ' of ' + x.t.n + ', different first cells ' + new Set(x.t.rows.map(q => q[0])).size
      + ', first cell names a fair ' + x.t.rows.some(q => /fair/i.test(q[0])) + ', adds up to Store Sales Summary ' + (sum === null || x.t.rows.length < x.t.n ? 'not checked' : Math.abs(sum - base) <= Math.max(5, Math.abs(base) * 0.001)));
    log('  columns: ' + x.t.h.join(' | '));
  }
  const d = (n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);
  const spans = [['2026-11-01', '2026-11-30'], ['2026-12-01', d(-14)], ...Array.from({ length: 15 }, (_, i) => [d(i - 13), d(i - 13)])].filter(([a, b]) => a <= b);
  const seen = await run(`await open('Store Sales Summary');await only();const out=[];for(const [a,b] of arg){const t=await read(a,b);const E=t?t.h.findIndex(h=>/^extension/i.test(h)):-1;out.push([a,b,t?t.rows.length:-1,t&&E>=0?new Set(t.rows.map(q=>q[1]+q[E])).size:0])}return out`, spans);
  seen.forEach(([a, b, n, k]) => log(a + (b === a ? '' : ' to ' + b) + ': ' + (n < 0 ? 'no table' : n + ' extension rows, ' + k + ' outlet-extension pairs')));
}
