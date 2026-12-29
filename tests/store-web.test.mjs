import assert from 'node:assert/strict';
import { REPORTS, readOutlets, readReport } from '../store-web.mjs';
const outlets = [{ id: 'a 1', name: 'Outlet A' }, { id: 'b', name: 'Outlet B' }], by = Object.fromEntries(REPORTS.map(r => [r.id.replace('store-web-', ''), r]));
const answers = {
  expiring: { batches: [{ sku: '1', itemName: 'Milk', expiryDate: '2027-01-02', onHandQty: 3, daysToExpiry: 4, expired: false, mrpMinor: 10050, tpMinor: 9000, vendorName: null, batchNo: 'x' }] },
  shortfalls: { shortfalls: [{ requisitionNo: 'R1', createdAtIso: '2026-12-27T20:00:00Z', closedAtIso: null, lines: [{ itemId: 'i', itemName: 'Rice', shortfallQty: 2 }, { itemId: 'j', itemName: 'Oil', shortfallQty: 1 }] }] },
  'negative-balances': { rows: [{ sku: '2', itemName: 'Egg', onHandQuantity: -4, updatedAtIso: '2026-12-28T01:00:00Z' }] },
  'on-hand': { rows: [{ locationId: 'b', sku: '1', itemName: 'Milk', onHandQuantity: 5, sellableQuantity: 3, expiredQuantity: 2, tradingFlag: true, lastGrnDate: null }, { sku: '2', itemName: 'Zero', onHandQuantity: 0, sellableQuantity: 0, expiredQuantity: 0 }] },
  batches: { batches: [{ locationId: 'b::backstore', sku: '1', itemName: 'Milk', batchNo: 'x', onHandQty: 2, tpMinor: 9000, mrpMinor: 10050, vendorName: 'V', receivedDate: '2026-12-01', grnNo: 'G1' }, { sku: '1', itemName: 'Milk', batchNo: 'y', expiryDate: null, onHandQty: 0 }] },
  'material-requisitions': { requisitions: [{ requisitionNo: 'Q1', requisitionType: null, destinationKind: 'dc', status: 'approved', fulfilmentStatus: 'x', vendorName: null, neededByDate: '2026-12-30', createdAtIso: '2026-12-27T20:00:00Z', createdByUserName: 'Someone', lines: [{ itemNameSnapshot: 'Rice', tpMinor: 500 }, { itemNameSnapshot: 'Rice' }, {}] }] },
  'goods-receipts': { goodsReceipts: [{ goodsReceiptNo: 'G1', receiptMode: 'dsd', status: 'posted', vendorName: 'V', purchaseOrderNo: 'P1', transferNo: null, challanNo: 'C', billNo: null, billStatus: null, receivedByName: 'Someone', postedAtIso: null, createdAtIso: '2026-12-28T01:00:00Z', lines: [{ itemNameSnapshot: 'Oil', unitCostMinor: 500 }] }] },
  'write-offs': { writeOffs: [{ writeOffNo: 'W1', sku: '3', name: 'Bread', quantity: 1, valueMinor: 700, status: 'posted', createdAtIso: '2026-12-28T01:00:00Z' }] },
};
const asked = [], get = async p => { asked.push(p); return answers[Object.keys(answers).find(k => p.includes('/' + k + '?'))]; };
for (const rep of REPORTS) {
  const r = await readReport(rep, outlets, get);
  assert.ok(r.rows.length >= 2 && r.rows.every(x => x.length === rep.headers.length), rep.id + ': a value per column');
  assert.deepEqual([...new Set(r.rows.map(x => x[0]))], ['Outlet A', 'Outlet B']);
  assert.ok(!/cost|TP\b/i.test(rep.headers.join()), 'purchase cost is not sent: every portal user can open these');
}
assert.ok(asked.every(p => /^\/v1\/[a-z/-]+\?/.test(p)) && asked.some(p => p.endsWith('a%201')));
assert.deepEqual((await readReport(by['expiring-stock'], outlets.slice(1), get)).rows[0], ['Outlet B', '1', 'Milk', '', 'x', '2027-01-02', 4, 'No', 3, 100.5, 301.5]);
assert.equal((await readReport(by['requisition-shortfalls'], outlets.slice(1), get)).rows[0][2], '2026-12-28', 'Dhaka date');
await assert.rejects(readReport(by['write-offs'], outlets, async p => { if (p.endsWith('=b')) throw Error('The Store Web did not answer (500)'); return answers['write-offs']; }), /did not answer/, 'one missing outlet stops the report');
await assert.rejects(readReport(by['negative-stock'], outlets, async () => ({ rows: [{ sku: '1', itemName: 'x' }] })), /no longer gives: onHandQuantity/);
await assert.rejects(readReport(by['negative-stock'], outlets, async () => ({ data: [] })), /new layout/);
await assert.rejects(readReport(by['write-offs'], outlets, async () => ({ writeOffs: [] })), /No rows/);
assert.equal((await readReport(by['requisition-shortfalls'], outlets, async () => ({ shortfalls: [] }))).rows.length, 0, 'no shortfall is a real answer');
assert.deepEqual((await readReport(by.requisitions, outlets.slice(1), get)).rows, [['Outlet B', 'Q1', '2026-12-28', 'mr', '', '2026-12-30', 'approved', 'x', 3, 'Rice']]);
assert.deepEqual((await readReport(by.receiving, outlets.slice(1), get)).rows, [['Outlet B', 'G1', '2026-12-28', 'dsd', 'V', 'P1', '', 'C', 'posted', '', '', 1, 'Oil']], 'no cost and no staff name');
assert.deepEqual((await readReport(by.inventory, outlets.slice(1), get)).rows, [['Outlet B', '1', 'Milk', 'Shelf', 'Yes', 5, 3, 2, '']], 'zero lines are left out');
assert.deepEqual((await readReport(by.batches, outlets.slice(1), get)).rows, [['Outlet B', '1', 'Milk', 'Backstore', 'V', 'x', '', 2, 100.5, '2026-12-01', 'G1']], 'no purchase price');
const no = Error('The Store Web did not answer (403)'), half = answer => async p => { if (p.endsWith('=b')) throw no; return answer; };
const part = await readReport(by['requisition-shortfalls'], outlets, half(answers.shortfalls));
assert.deepEqual(part.rows.map(r => r.slice(0, 2)), [['Outlet A', 'R1'], ['Outlet A', 'R1'], ['Outlet B', 'No access for this login']], 'a refused outlet is named');
assert.ok(part.rows.every(r => r.length === part.headers.length));
await assert.rejects(readReport(by['requisition-shortfalls'], outlets, async () => { throw no; }), /403/, 'refused everywhere is a failure');
await assert.rejects(readReport(by['write-offs'], outlets, half(answers['write-offs'])), /403/, 'other reports still need every outlet');
// A site that answers for the outlet the session is in, whatever the address says.
{
  const three = ['a', 'b', 'c'].map(id => ({ id, name: 'Outlet ' + id })), rep = by['write-offs'];
  let inside = 'c'; const steps = [];
  const site = async () => { steps.push(inside); return { writeOffs: [{ ...answers['write-offs'].writeOffs[0], writeOffNo: 'W-' + inside }] }; };
  await assert.rejects(readReport(rep, three, site), /same list/, 'one outlet read three times is never saved');
  steps.length = 0;
  const read = await readOutlets([rep, by.inventory], three, async o => { inside = o.id; }, site);
  assert.deepEqual((await readReport(rep, three, read)).rows.map(r => r.slice(0, 2)), [['Outlet a', 'W-a'], ['Outlet b', 'W-b'], ['Outlet c', 'W-c']], 'every outlet has its own list');
  assert.deepEqual(steps, ['a', 'a', 'b', 'b', 'c', 'c'], 'all reports of an outlet are read while in it');
  const partly = await readOutlets([rep], three, async o => { if (o.id === 'b') throw Error('The Store Web did not open an outlet (403)'); inside = o.id; }, site);
  await assert.rejects(readReport(rep, three, partly), /did not open an outlet/, 'an outlet that does not open is never filled with another one');
}
console.log('ok store-web');
