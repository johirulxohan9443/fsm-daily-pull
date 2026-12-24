import assert from 'node:assert/strict';
import { outletCheck } from '../outlet-check.mjs';
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date()), d = +today.slice(8);
const own = "Fresh Super Mart - Officer's Club", files = {
  '/api/master': { outlets: [{ code: 'OCL', storeCode: 'FSM-STORE-012', full: own, aliases: 'Fresh Super Mart, Officers Club', status: 'Active', main: true }] },
  '/api/data': { data: { sales: [[today, 'FSM-STORE-012', 'Grocery', 1, 1, 0, 0, 0, 1, 1, 1, 1, own], [today, 'FSM-STORE-001', 'Grocery', 1, 1, 0, 0, 0, 1, 1, 1, 1, 'Fresh Super Mart, Motijheel']], hourly: [[today, 'Fresh Super Mart - Officer’s Club', 9, 1, 1, 1, 0, 0, 0.5, 0]], payments: [[today, 'Fresh Super Mart']] } },
  ['/api/cat?part=month&m=' + today.slice(0, 7)]: { outlets: ['x', own], rows: [[d, 1, 0], [d, 0, 0]] },
};
const lines = [], found = await outletCheck(async p => files[p] || null, t => lines.push(t), 'OCL');
assert.equal(found['Daily Sales'], 1); assert.equal(found['Hourly Sales'], 1); assert.equal(found['Item sales'], 1);
assert.equal(found.Payments, 0, 'a bare "Fresh Super Mart" is not this outlet');
assert.match(lines.join('\n'), /Hourly Sales vs Daily Sales: \d\d-\d\d = 50\.0%/);
assert.match(lines.join('\n'), /Name differs.*Hourly Sales/);
await assert.rejects(outletCheck(async p => files[p] || null, () => {}, 'ZZZ'));
console.log('outlet check: ok');
