// Diagnostic (Run workflow → probe = extension, start / end): opens every Back Office report tab and prints which
// ones carry the Extension column (fairs such as "UCB Fair" run by an outlet) or an extension filter, then how
// the extension rows sit beside the outlet's own rows in Store Sales Summary. Labels, counts and shares only.
export async function probeExtension(page, from, to, log) {
  const hits = new Map();
  page.on('response', async r => {
    if (!/json/.test(r.headers()['content-type'] || '')) return;
    const text = await r.text().catch(() => ''), keys = [...new Set(text.match(/"[A-Za-z_]*(?:extension|fair)[A-Za-z_]*"\s*:/gi) || [])];
    if (keys.length) hits.set(new URL(r.url()).pathname.split('/').pop().replace(/\d/g, '#'), keys.join(' '));
  });
  const lib = `const sleep=ms=>new Promise(r=>setTimeout(r,ms)),txt=e=>String(e?.innerText||e?.textContent||'').replace(/\\s+/g,' ').trim(),main=()=>document.querySelector('main')||document.body,vis=e=>e.getClientRects().length>0,
    tabs=()=>[...main().querySelectorAll('[role=tab]')].filter(vis),
    look=()=>({heads:[...main().querySelectorAll('table')].filter(vis).map(t=>[...t.querySelectorAll('thead th')].map(txt)),fair:(main().innerText.match(/[^\\n\\t]{0,20}\\bfair\\b[^\\n\\t]{0,10}/gi)||[]).slice(0,3),ext:(main().innerText.match(/[^\\n\\t]{0,20}extension[^\\n\\t]{0,20}/gi)||[]).slice(0,3),sel:[...main().querySelectorAll('select')].filter(vis).map(s=>[...s.options].map(o=>o.text).filter(t=>/fair|extension/i.test(t))).flat()});`;
  const run = (body, arg) => page.evaluate(new Function('arg', `return (async()=>{${lib}${body}})()`), arg);
  const menus = await page.evaluate(() => [...document.querySelectorAll('aside a,aside button')].filter(e => e.getClientRects().length).map(e => e.textContent.replace(/\s+/g, ' ').trim()).filter(t => t && t.length < 40));
  log('Menu: ' + menus.join(' | '));
  const groups = await run(`[...document.querySelectorAll('aside a,aside button')].find(e=>txt(e)==='Reports').click();await sleep(3000);return tabs().map(txt)`);
  log('Report groups: ' + groups.join(' | '));
  const show = (name, x) => { const h = x.heads.filter(a => a.some(c => /extension|fair/i.test(c))); if (h.length || x.fair.length || x.ext.length || x.sel.length) log('FOUND ' + name + ': ' + JSON.stringify({ ...x, heads: h }).replace(/\d[\d,]*\.\d+/g, '#')); };
  for (const g of groups) {
    const inner = await run(`const t=tabs().find(e=>txt(e)===arg);if(!t)return [];t.click();await sleep(2500);return tabs().map(txt)`, g);
    const reps = inner.filter(t => !groups.includes(t));
    show(g, await run('return look()'));
    for (const r of reps) {
      show(g + ' › ' + r, await run(`const t=tabs().find(e=>txt(e)===arg);if(!t)return look();t.click();await sleep(1500);for(let i=0;i<40&&/Loading/.test(main().innerText);i++)await sleep(500);await sleep(500);return look()`, r));
    }
    log(g + ': ' + reps.length + ' report tabs seen');
  }
  // Store Sales Summary, one range: which outlets have extension rows, and are they on top of the outlet's own row?
  const s = await run(`const go=async t=>{const e=tabs().find(e=>txt(e)===t);if(e){e.click();await sleep(2500)}return !!e};await go('Sales');await go('Store Sales Summary');
    const set=(el,v,P)=>{Object.getOwnPropertyDescriptor((P||HTMLInputElement).prototype,'value').set.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))};
    const out=[];for(let d=arg.from;d<=arg.to;d=new Date(Date.parse(d)+864e5).toISOString().slice(0,10)){
      const ps=[...main().querySelectorAll('select')].filter(vis).find(s=>[...s.options].some(o=>o.value==='500'));if(ps&&ps.value!=='500'){set(ps,'500',HTMLSelectElement);await sleep(600)}
      const [a,b]=[...main().querySelectorAll('input[type=date]')].filter(vis);if(b.value&&d>b.value){set(b,d);await sleep(100);set(a,d)}else{set(a,d);await sleep(100);set(b,d)}await sleep(200);
      const ap=[...main().querySelectorAll('button')].find(x=>vis(x)&&txt(x)==='Apply');if(ap&&!ap.disabled)ap.click();await sleep(1500);for(let i=0;i<60&&/Loading/.test(main().innerText);i++)await sleep(400);await sleep(500);
      const t=[...main().querySelectorAll('table')].filter(vis)[0];if(!t){out.push({d,none:1});continue}
      const h=[...t.querySelectorAll('thead th')].map(txt);out.push({d,h,rows:[...t.querySelectorAll('tbody tr')].map(r=>[...r.children].map(txt))})}
    return out`, { from, to });
  const num = t => parseFloat(String(t).replace(/[^0-9.\-]/g, '')) || 0;
  if (s[0]?.h) log('Store Sales Summary columns: ' + s[0].h.join(' | '));
  for (const { d, h, rows, none } of s) {
    if (none) { log(d + ': no table'); continue; }
    const c = k => h.findIndex(x => x.toLowerCase().startsWith(k)), E = c('extension'), I = c('store name'), G = c('segment'), N = c('net sales (incl'), B = c('bills');
    if (E < 0) { log(d + ': no Extension column'); continue; }
    const ex = rows.filter(r => r[E] && !/^[—-]$/.test(r[E]) && !/^total/i.test(r[0]));
    log(d + ': ' + rows.length + ' rows, ' + ex.length + ' with an extension' + ex.map(r => { const own = rows.filter(q => q[I] === r[I] && q[G] === r[G] && q !== r); return ' ; ' + r[I] + ' / ' + r[G] + ' / ' + r[E] + ' = ' + Math.round(100 * num(r[N]) / ((own.reduce((x, q) => x + num(q[N]), 0) + num(r[N])) || 1)) + '% of the outlet-segment, own rows ' + own.length + ', bills ' + (num(r[B]) > 0 ? 'yes' : 'none'); }).join(''));
  }
  await page.waitForTimeout(1500);
  log('Answers that carry an extension field: ' + ([...hits].map(([k, v]) => k + ' [' + v + ']').join(' ; ') || 'none'));
}
