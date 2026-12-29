// Store Web (the outlets' own site) → Portal Report Library, once a night after the normal pull.
// Read-only: the only requests to the Store Web that are not a GET are signing in and choosing the outlet to look at.
// This repo is public, so the log names reports only: no outlet, item, amount or login text.
import { pathToFileURL } from 'node:url';

const PORTAL = 'https://fsm-bi-portal.johirulxohan.workers.dev', STORE = 'https://fsm-store-web.up.railway.app';
const GROUP = 'Store Web';
const day = v => { const t = Date.parse(v || ''); return /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : Number.isNaN(t) ? '' : new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(t); };
const taka = v => typeof v === 'number' ? Math.round(v) / 100 : '';
const val = v => v ?? '';
const area = r => /::b/.test(r.locationId || '') ? 'Backstore' : 'Shelf';
const names = lines => [...new Set(lines.map(l => l.itemNameSnapshot ?? l.itemName ?? '').filter(Boolean))].slice(0, 30).join(', ').slice(0, 900);

// need: fields every row must carry. When the site renames one, the report fails and its last copy stays.
export const REPORTS = [
  { id: 'store-web-expiring-stock', title: 'Expiring Stock', path: o => '/v1/inventory/expiring?withinDays=30&locationId=' + o, list: j => j.batches,
    need: ['sku', 'itemName', 'expiryDate', 'onHandQty', 'daysToExpiry'],
    headers: ['Outlet', 'SKU', 'Item', 'Vendor', 'Batch', 'Expiry Date', 'Days To Expiry', 'Expired', 'On Hand Qty', 'MRP (৳)', 'Stock At MRP (৳)'],
    row: (o, r) => [o, r.sku, r.itemName, val(r.vendorName), val(r.batchNo), day(r.expiryDate), r.daysToExpiry, r.expired ? 'Yes' : 'No', r.onHandQty, taka(r.mrpMinor), typeof r.mrpMinor === 'number' ? taka(r.mrpMinor * r.onHandQty) : ''] },
  { id: 'store-web-requisition-shortfalls', title: 'Requisition Shortfalls', path: o => '/v1/material-requisitions/shortfalls?originLocationId=' + o, mayBeEmpty: true, noAccess: true,
    list: j => j.shortfalls && j.shortfalls.flatMap(s => s.lines.map(l => ({ ...l, no: s.requisitionNo, made: s.createdAtIso, type: s.requisitionItemType, again: s.reRequestedByRequisitionNo, closed: s.closedAtIso, why: s.closeReason }))),
    need: ['no', 'made', 'itemName', 'shortfallQty'],
    headers: ['Outlet', 'Requisition', 'Requisition Date', 'Type', 'SKU', 'Item', 'Unit', 'Requested Qty', 'Received Qty', 'Short Qty', 'Requested Again In', 'Closed On', 'Close Reason'],
    row: (o, r) => [o, r.no, day(r.made), val(r.type), val(r.sku ?? r.itemSku), r.itemName, val(r.orderUom), val(r.requestedQty), val(r.receivedQty), r.shortfallQty, val(r.again), day(r.closed), val(r.why)] },
  { id: 'store-web-negative-stock', title: 'Negative Stock', path: o => '/v1/inventory/negative-balances?locationId=' + o, list: j => j.rows,
    need: ['sku', 'itemName', 'onHandQuantity'],
    headers: ['Outlet', 'SKU', 'Item', 'On Hand Qty', 'First Negative Sale', 'Last Change'],
    row: (o, r) => [o, r.sku, r.itemName, r.onHandQuantity, day(r.firstNegativeSaleAtIso), day(r.updatedAtIso)] },
  { id: 'store-web-write-offs', title: 'Write-offs', path: o => '/v1/write-offs?locationId=' + o, list: j => j.writeOffs,
    need: ['writeOffNo', 'sku', 'name', 'quantity', 'status', 'createdAtIso'],
    headers: ['Outlet', 'Write-off', 'Date', 'Type', 'Damage Type', 'SKU', 'Item', 'Batch', 'Qty', 'Reason', 'Status'],
    row: (o, r) => [o, r.writeOffNo, day(r.createdAtIso), val(r.writeOffType), val(r.damageType), r.sku, r.name, val(r.batchNo), r.quantity, val(r.reason), r.status] },
  // One row per document. Quantities are not added up (kg and pieces mix), and no cost or staff name is sent.
  { id: 'store-web-requisitions', title: 'Requisitions', path: o => '/v1/material-requisitions?originLocationId=' + o, list: j => j.requisitions, mayBeEmpty: true, noAccess: true,
    need: ['requisitionNo', 'status', 'createdAtIso', 'lines'],
    headers: ['Outlet', 'Requisition', 'Date', 'Type', 'Vendor', 'Needed By', 'Status', 'Fulfilment', 'Items', 'Item Names'],
    row: (o, r) => [o, r.requisitionNo, day(r.createdAtIso), val(r.requisitionType ?? (r.destinationKind === 'dc' ? 'mr' : 'pr')), val(r.vendorName), day(r.neededByDate), r.status, val(r.fulfilmentStatus), r.lines.length, names(r.lines)] },
  { id: 'store-web-receiving', title: 'Receiving', path: o => '/v1/goods-receipts?locationId=' + o, list: j => j.goodsReceipts, mayBeEmpty: true, noAccess: true,
    need: ['goodsReceiptNo', 'status', 'createdAtIso', 'lines'],
    headers: ['Outlet', 'GRN', 'Received On', 'Mode', 'Vendor', 'PO', 'Transfer', 'Challan', 'Status', 'Bill No', 'Bill Status', 'Items', 'Item Names'],
    row: (o, r) => [o, r.goodsReceiptNo, day(r.postedAtIso ?? r.createdAtIso), val(r.receiptMode), val(r.vendorName), val(r.purchaseOrderNo), val(r.transferNo), val(r.challanNo), r.status, val(r.billNo), val(r.billStatus), r.lines.length, names(r.lines)] },
  // The stock at the time of the read. keep: lines that are zero everywhere are left out, or the file is several times larger.
  { id: 'store-web-inventory', title: 'Inventory', path: o => '/v1/inventory/on-hand?locationId=' + o, list: j => j.rows, noAccess: true,
    need: ['sku', 'itemName', 'onHandQuantity', 'sellableQuantity', 'expiredQuantity'], keep: r => [r.onHandQuantity, r.sellableQuantity, r.expiredQuantity].some(Number),
    headers: ['Outlet', 'SKU', 'Item', 'Area', 'For Sale', 'On Hand Qty', 'Sellable Qty', 'Expired Qty', 'Last GRN'],
    row: (o, r) => [o, r.sku, r.itemName, area(r), r.tradingFlag === false ? 'No' : 'Yes', r.onHandQuantity, r.sellableQuantity, r.expiredQuantity, day(r.lastGrnDate)] },
  // A batch without an expiry date may come without that field, so it is not required.
  { id: 'store-web-batches', title: 'Batches', path: o => '/v1/inventory/batches?includeBackstore=1&locationId=' + o, list: j => j.batches, noAccess: true,
    need: ['sku', 'itemName', 'onHandQty'], keep: r => Number(r.onHandQty) !== 0,
    headers: ['Outlet', 'SKU', 'Item', 'Area', 'Vendor', 'Batch', 'Expiry Date', 'On Hand Qty', 'MRP (৳)', 'Received On', 'GRN'],
    row: (o, r) => [o, r.sku, r.itemName, area(r), val(r.vendorName), val(r.batchNo), day(r.expiryDate), r.onHandQty, taka(r.mrpMinor), day(r.receivedDate), val(r.grnNo)] },
];

// The Store Web answers for the outlet the session is in, whatever outlet the address names. So: go into each outlet, read all its
// reports there, and hand them out by address. A refusal or failure is kept and thrown when a report asks for that outlet.
export async function readOutlets(reports, outlets, enter, get) {
  const kept = new Map();
  for (const o of outlets) {
    let shut = null;
    try { await enter(o); } catch (e) { shut = e; }
    for (const rep of reports) {
      const path = rep.path(encodeURIComponent(o.id));
      try { if (shut) throw shut; kept.set(path, { answer: await get(path) }); } catch (error) { kept.set(path, { error }); }
    }
  }
  return async path => { const k = kept.get(path); if (k.error) throw k.error; return k.answer; };
}

// Every outlet or nothing: a report that misses an outlet would look complete and be wrong.
// Shortfalls, requisitions, receiving, inventory and batches (noAccess): an outlet the Store Web refuses for this login (403) gets a row that says so.
export async function readReport(rep, outlets, get) {
  const rows = [], lists = [];
  let refused = 0;
  for (const o of outlets) {
    let answer;
    try { answer = await get(rep.path(encodeURIComponent(o.id))); }
    catch (e) {
      if (!rep.noAccess || !/\(403\)/.test(e.message) || ++refused === outlets.length) throw e;
      rows.push(rep.headers.map((h, i) => i === 0 ? o.name : i === 1 ? 'No access for this login' : ''));
      continue;
    }
    const list = rep.list(answer);
    if (!Array.isArray(list)) throw Error('The Store Web answered in a new layout');
    if (list.length) lists.push(JSON.stringify(list));
    for (const r of list) {
      const gone = rep.need.filter(k => r[k] === undefined);
      if (gone.length) throw Error('The Store Web no longer gives: ' + gone.join(', '));
      if (!rep.keep || rep.keep(r)) rows.push(rep.row(o.name, r));
    }
  }
  // Three or more outlets never have the very same documents or stock: then the site answered for one outlet every time.
  if (lists.length > 2 && new Set(lists).size === 1) throw Error('The Store Web gave every outlet the same list');
  if (!rows.length && !rep.mayBeEmpty) throw Error('No rows for any outlet');
  return { id: rep.id, title: rep.title, group: GROUP, from: '', to: '', headers: rep.headers, rows, expected: rows.length };
}

async function main() {
  const { chromium } = await import('playwright');
  const { BO_USERNAME, BO_PASSWORD, ACTIONS_ID_TOKEN_REQUEST_URL: idUrl, ACTIONS_ID_TOKEN_REQUEST_TOKEN: idToken } = process.env;
  if (!BO_USERNAME || !BO_PASSWORD || !idUrl) throw Error('Missing secret or GitHub sign-in token');
  const browser = await chromium.launch();
  let bad = 0;
  try {
    const portal = await browser.newContext();
    const idt = await fetch(idUrl + '&audience=fsm-bi-portal', { headers: { authorization: 'bearer ' + idToken } }).then(r => r.json());
    const inn = await portal.request.post(PORTAL + '/auth/bot', { headers: { authorization: 'Bearer ' + idt.value, origin: PORTAL } });
    if (!inn.ok()) throw Error('Portal refused the robot sign-in (' + inn.status() + ')');
    const failed = (id, why) => portal.request.put(PORTAL + '/api/bo?failed=1&id=' + id, { data: { reason: why.slice(0, 180) } }).catch(() => {});

    const store = await browser.newContext({ locale: 'en-US', timezoneId: 'Asia/Dhaka', serviceWorkers: 'block' });
    await store.route('**/*', r => {
      const q = r.request();
      return ['GET', 'HEAD', 'OPTIONS'].includes(q.method()) || /\/v1\/auth\/(login|refresh)$/.test(new URL(q.url()).pathname) ? r.continue() : r.abort();
    });
    let outlets, api, auth, refresh, home;
    try {
      const page = await store.newPage();
      const mine = page.waitForResponse(r => /\/v1\/auth\/my-outlets$/.test(new URL(r.url()).pathname) && r.request().method() === 'GET' && r.ok(), { timeout: 150000 });
      mine.catch(() => {});
      const login = page.waitForResponse(r => /\/v1\/auth\/login$/.test(new URL(r.url()).pathname) && r.request().method() === 'POST' && r.ok(), { timeout: 150000 }).then(r => r.json());
      login.catch(() => {});
      await page.goto(STORE + '/dashboard', { waitUntil: 'domcontentloaded' });
      const password = page.locator('input[type=password]:visible').first();
      await password.waitFor({ timeout: 60000 });
      await page.locator('input:visible:not([type=password]):not([type=checkbox]):not([type=radio]):not([type=submit])').first().fill(BO_USERNAME);
      await password.fill(BO_PASSWORD);
      await password.press('Enter');
      const r = await mine;
      outlets = (await r.json()).outlets;
      api = r.url().replace(/\/v1\/auth\/my-outlets.*$/, '');
      auth = (await r.request().allHeaders()).authorization;
      ({ refreshToken: refresh, session: { storeId: home } = {} } = await login);
      await page.close(); // from here on only this script uses the session
      if (!refresh) throw Error('no session');
      if (!Array.isArray(outlets) || !outlets.length || !outlets.every(o => o.id && o.name)) throw Error('no outlets');
    } catch {
      for (const rep of REPORTS) await failed(rep.id, 'Store Web sign-in did not finish');
      throw Error('Store Web sign-in did not finish');
    }
    const get = async path => {
      for (let n = 1; ; n++) {
        const r = await store.request.get(api + path, { headers: auth ? { authorization: auth } : {}, timeout: 60000 }).catch(() => null);
        if (r?.ok()) return r.json();
        if (n === 3 || r?.status() === 403) throw Error('The Store Web did not answer (' + (r ? r.status() : 'no connection') + ')');
        await new Promise(done => setTimeout(done, 4000 * n));
      }
    };
    const enter = async o => {
      const r = await store.request.post(api + '/v1/auth/switch-outlet', { headers: auth ? { authorization: auth } : {}, data: { refreshToken: refresh, storeId: o.id }, timeout: 60000 }).catch(() => null);
      if (!r?.ok()) throw Error('The Store Web did not open an outlet (' + (r ? r.status() : 'no connection') + ')');
      const j = await r.json();
      if (!j.accessToken || !j.refreshToken) throw Error('The Store Web answered in a new layout');
      auth = 'Bearer ' + j.accessToken; refresh = j.refreshToken;
      if (j.session?.storeId !== o.id) throw Error('The Store Web opened another outlet');
    };
    const read = await readOutlets(REPORTS, outlets, enter, get);
    if (home) await enter({ id: home }).catch(() => {}); // leave the login in the outlet it was in
    for (const rep of REPORTS) {
      try {
        const saved = await portal.request.put(PORTAL + '/api/bo?id=' + rep.id, { data: await readReport(rep, outlets, read), timeout: 120000 });
        if (!saved.ok()) throw Error('The Portal did not save it (' + saved.status() + ')');
        console.log('Saved: ' + rep.title);
      } catch (e) {
        bad++;
        const why = /^(The |No rows)/.test(e.message) ? e.message : 'Could not be read';
        await failed(rep.id, why);
        console.log('::warning::' + rep.title + ': ' + why + '. The last saved copy stays.');
      }
    }
  } finally { await browser.close(); }
  if (bad) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => {
  console.log('::error::' + (/^(Store Web sign-in|Portal refused|Missing secret)/.test(e.message) ? e.message : 'Store Web pull stopped'));
  process.exitCode = 1;
});
