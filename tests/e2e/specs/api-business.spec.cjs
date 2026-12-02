const crypto = require('node:crypto');
const {
  test,
  expect,
  api,
  response,
  order,
  itemId,
  items,
  approve,
  cooked,
  receive,
  sql,
} = require('../support/fixture.cjs');
const count = (table) => Number(sql('SELECT COUNT(*) FROM ' + table + ';'));
const state = (id) => sql('SELECT status FROM order_item WHERE id=' + Number(id) + ';');
test('[CUSTOMER-03] API: order reserves stock but does not export it', async () => {
  const o = await order({ optionIds: [900001] });
  expect(o.totalAmount).toBe(25000);
  expect(state(await itemId(o.invoiceId))).toBe('PENDING');
  expect(Number(sql('SELECT stock_quantity FROM ingredient WHERE id=900001'))).toBe(100);
  expect(count('stock_transaction')).toBe(0);
  const m = await api('/api/customer/menu', { role: null });
  expect(m.categories.flatMap((c) => c.foods).find((f) => f.id === 900001).remainingPortions).toBe(
    398,
  );
});
for (const data of [{ foodId: 900003 }, { quantity: 0 }, { quantity: -1 }, { foodId: 999999 }])
  test('[CUSTOMER-04] API invalid order ' + JSON.stringify(data), async () => {
    const r = await response('/api/customer/orders', {
      role: null,
      method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      data: {
        tableId: 900002,
        items: [{ foodId: 900001, quantity: 1, optionIds: [], ...data }],
        combos: [],
      },
    });
    expect([400, 404, 409]).toContain(r.status);
    expect(count('customer_order')).toBe(0);
  });
test('[CUSTOMER-05] API retry and concurrent same-key return one order', async () => {
  const key = crypto.randomUUID();
  const a = await Promise.all([order({ key }), order({ key })]);
  expect(a[0]).toEqual(a[1]);
  expect(await order({ key })).toEqual(a[0]);
  expect(count('customer_order')).toBe(1);
});
test('[CUSTOMER-06] API conflicting, missing and malformed keys', async () => {
  const key = crypto.randomUUID();
  await order({ key });
  const body = {
    tableId: 900002,
    items: [{ foodId: 900001, quantity: 2, optionIds: [] }],
    combos: [],
  };
  for (const [headers, status] of [
    [{ 'Idempotency-Key': key }, 409],
    [{}, 400],
    [{ 'Idempotency-Key': 'bad' }, 400],
  ]) {
    const r = await response('/api/customer/orders', {
      role: null,
      method: 'POST',
      headers,
      data: body,
    });
    expect(r.status).toBe(status);
  }
  expect(count('customer_order')).toBe(1);
});
test('[CUSTOMER-08] API cancellation releases reservation; cannot cancel cooking', async () => {
  const o = await order();
  const id = await itemId(o.invoiceId);
  await api('/api/customer/tables/900002/order-items/' + id + '/cancel', {
    role: null,
    method: 'POST',
  });
  expect(state(id)).toBe('REJECTED');
  const n = await order();
  const next = await itemId(n.invoiceId);
  const pending = (await items(n.invoiceId)).find((i) => i.status === 'PENDING').orderItemId;
  await approve(pending);
  await api('/api/kds/items/' + pending + '/start', { role: 'hot', method: 'POST' });
  const r = await response('/api/customer/tables/900002/order-items/' + pending + '/cancel', {
    role: null,
    method: 'POST',
  });
  expect([400, 409]).toContain(r.status);
  expect(state(pending)).toBe('COOKING');
});
test('[POS-02] API reject/return require reason', async () => {
  const o = await order();
  const id = await itemId(o.invoiceId);
  const r = await response('/api/pos/order-items/' + id + '/reject', {
    method: 'PATCH',
    data: { reason: '' },
  });
  expect(r.status).toBe(400);
  expect(state(id)).toBe('PENDING');
});
test('[POS-03] API serve only DONE, repeated serve rejected', async () => {
  const o = await order();
  const id = await itemId(o.invoiceId);
  expect(
    (await response('/api/pos/order-items/' + id + '/served', { method: 'PATCH' })).status,
  ).toBe(400);
  await approve(id);
  await api('/api/kds/items/' + id + '/start', { role: 'hot', method: 'POST' });
  await api('/api/kds/items/' + id + '/finish', { role: 'hot', method: 'POST' });
  await api('/api/pos/order-items/' + id + '/served', { method: 'PATCH' });
  expect(
    (await response('/api/pos/order-items/' + id + '/served', { method: 'PATCH' })).status,
  ).toBe(400);
  expect(state(id)).toBe('SERVED');
});
test('[POS-04] API return/undo updates total without restoring cooked stock', async () => {
  const o = await cooked({ served: true });
  await api('/api/pos/order-items/' + o.id + '/return', {
    method: 'PATCH',
    data: { reason: 'E2E return' },
  });
  expect((await api('/api/pos/invoices/' + o.invoiceId)).totalAmount).toBe(0);
  expect(Number(sql('SELECT stock_quantity FROM ingredient WHERE id=900001'))).toBe(99.75);
  await api('/api/pos/order-items/' + o.id + '/undo-return', { method: 'PATCH' });
  expect((await api('/api/pos/invoices/' + o.invoiceId)).totalAmount).toBe(20000);
});
test('[POS-05] API cancel pending invoice ends items and releases table', async () => {
  const o = await order();
  await api('/api/pos/invoices/' + o.invoiceId + '/cancel', { method: 'PATCH' });
  expect(sql('SELECT status FROM invoice WHERE id=' + o.invoiceId)).toBe('CANCELLED');
  expect(sql('SELECT status FROM restaurant_table WHERE id=900002')).toBe('AVAILABLE');
  expect(sql('SELECT status FROM order_item')).toBe('REJECTED');
});
test('[POS-06] API cannot cancel invoice after cooking', async () => {
  const o = await cooked();
  expect(
    (await response('/api/pos/invoices/' + o.invoiceId + '/cancel', { method: 'PATCH' })).status,
  ).toBe(400);
  expect(sql('SELECT status FROM invoice WHERE id=' + o.invoiceId)).toBe('OPEN');
});
test('[POS-07] API free requires no OPEN invoice', async () => {
  const o = await order();
  expect((await response('/api/pos/tables/900002/free', { method: 'PATCH' })).status).toBe(400);
  await approve(await itemId(o.invoiceId));
  await receive(o.invoiceId);
  await api('/api/pos/tables/900002/free', { method: 'PATCH' });
  expect(sql('SELECT status FROM restaurant_table WHERE id=900002')).toBe('AVAILABLE');
});
test('[KDS-02] API cooking exports BOM + option exactly once', async () => {
  const o = await order({ optionIds: [900001] });
  const id = await itemId(o.invoiceId);
  await approve(id);
  await api('/api/kds/items/' + id + '/start', { role: 'hot', method: 'POST' });
  expect(Number(sql('SELECT stock_quantity FROM ingredient WHERE id=900001'))).toBe(99.65);
  expect(count('stock_transaction')).toBe(1);
  expect(
    (await response('/api/kds/items/' + id + '/start', { role: 'hot', method: 'POST' })).status,
  ).toBe(400);
  expect(count('stock_transaction')).toBe(1);
});
test('[KDS-03] API station ownership rejects foreign cooking', async () => {
  const o = await order();
  const id = await itemId(o.invoiceId);
  await approve(id);
  const r = await response('/api/kds/items/' + id + '/start', { role: 'bar', method: 'POST' });
  expect([400, 403]).toContain(r.status);
  expect(count('stock_transaction')).toBe(0);
  expect(state(id)).toBe('CONFIRMED');
});
test('[KDS-04] API missing stock rolls back cooking', async () => {
  const o = await order();
  const id = await itemId(o.invoiceId);
  await approve(id);
  sql('UPDATE ingredient SET stock_quantity=0 WHERE id=900001;');
  expect(
    (await response('/api/kds/items/' + id + '/start', { role: 'hot', method: 'POST' })).status,
  ).toBe(400);
  expect(state(id)).toBe('CONFIRMED');
  expect(count('stock_transaction')).toBe(0);
});
test('[CUSTOMER-10] API order blocked after collection starts', async () => {
  const o = await order();
  await approve(await itemId(o.invoiceId));
  await receive(o.invoiceId, { amount: 10000 });
  const r = await response('/api/customer/orders', {
    role: null,
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    data: { tableId: 900002, items: [{ foodId: 900001, quantity: 1, optionIds: [] }], combos: [] },
  });
  expect(r.status).toBe(409);
  expect(count('customer_order')).toBe(1);
});
