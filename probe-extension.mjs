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
  const net = (t, keep = () => true) => { const N = t.h.findIndex(h => /^(net( sales)? \(incl|total$|basket value|net payable)/i.test(h)); return N < 0 ? null : t.rows.filter(keep).reduce((a, q) => a + num(q[N]), 0); };
  // Views the pull uses: outlet by hour, payment details, one row per bill; the largest page size.
  const prep = `for(const v of ['outlet-hour','details','bill']){const s=[...main().querySelectorAll('select')].filter(vis).find(s=>[...s.options].some(o=>o.value===v));if(s&&s.value!==v&&!(v==='details'&&arg.r!=='Outlet Payment Methods')){set(s,v);await sleep(900)}}`;
  const big = `const ps=[...main().querySelectorAll('select')].filter(vis).find(s=>[...s.options].some(o=>o.value==='500'));if(ps&&ps.value!=='500'){set(ps,'500');await sleep(2500)}`;
  const same = (a, b) => a !== null && Math.abs(a - b) <= Math.max(5, Math.abs(b) * 0.002);
  let fair = 0, own = 0;
  for (const [r, pick] of [['Store Sales Summary', 'all'], ['Store Sales Summary', 'only'], ['Hourly Sales', 'only'], ['Outlet Payment Methods', 'only'], ['Item Wise Sales', 'only'], ['Customer Sales', 'only']]) {
    const x = await run(`if(!await open(arg.r))return null;const o=[...extSel().options].map(o=>txt(o));${prep}if(arg.pick==='only')await only();else{set(extSel(),extSel().options[0].value);await sleep(600)}await read(arg.d,arg.d);${big}return {o,t:await read(arg.d,arg.d)}`, { r, d: day, pick });
    if (!x?.t) { log(r + ' (' + pick + '): no table'); continue; }
    const t = x.t, E = t.h.findIndex(h => /^extension/i.test(h)), S = t.h.findIndex(h => /^store name/i.test(h)), named = q => E >= 0 && q[E] && !/^[—–-]$/.test(q[E]);
    if (pick === 'all') { log('Filter choices: ' + x.o.join(' | ')); const hosts = new Set(t.rows.filter(named).map(q => q[S])); fair = net(t, named); own = net(t, q => hosts.has(q[S]) && !named(q)); }
    const sum = net(t);
    log(r + ' (' + pick + '): ' + t.rows.length + ' of ' + (t.n || t.rows.length) + ' rows' + (E >= 0 ? ', named a fair ' + t.rows.filter(named).length : '') + ', total = fair rows ' + same(sum, fair) + ', = host outlet with fair ' + same(sum, fair + own) + ', = host outlet alone ' + same(sum, own));
    log('  columns: ' + t.h.join(' | '));
  }
}
