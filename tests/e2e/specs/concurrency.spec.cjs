const crypto = require('node:crypto');
const {
  test,
  expect,
  api,
  response,
  order,
  itemId,
  approve,
  cooked,
  receive,
  sql,
} = require('../support/fixture.cjs');
for (const actions of [
  ['approve', 'approve'],
  ['approve', 'reject'],
])
  test('[CONCURRENT-01] API simultaneous ' + actions.join(' vs '), async () => {
    const o = await order(),
      id = await itemId(o.invoiceId);
    const r = await Promise.all(
      actions.map((action) =>
        response('/api/pos/order-items/' + id + '/' + action, {
          method: 'PATCH',
          data: action === 'reject' ? { reason: 'E2E concurrent reject' } : undefined,
        }),
      ),
    );
    expect(r.filter((x) => x.status === 204)).toHaveLength(1);
    expect(r.filter((x) => [400, 409].includes(x.status))).toHaveLength(1);
    expect(['CONFIRMED', 'REJECTED']).toContain(
      sql('SELECT status FROM order_item WHERE id=' + id),
    );
  });
for (const action of ['served', 'return', 'undo-return'])
  test('[CONCURRENT-02] API simultaneous ' + action, async () => {
    const o = await cooked({ served: action !== 'served' });
    if (action === 'undo-return')
      await api('/api/pos/order-items/' + o.id + '/return', {
        method: 'PATCH',
        data: { reason: 'E2E return' },
      });
    const r = await Promise.all(
      [1, 2].map(() =>
        response('/api/pos/order-items/' + o.id + '/' + action, {
          method: 'PATCH',
          data: action === 'return' ? { reason: 'E2E concurrent return' } : undefined,
        }),
      ),
    );
    expect(r.filter((x) => x.status === 204)).toHaveLength(1);
    expect(r.filter((x) => [400, 409].includes(x.status))).toHaveLength(1);
    expect(sql('SELECT COUNT(*) FROM stock_transaction')).toBe('1');
  });
for (const run of [1, 2, 3])
  test('[CONCURRENT-03] API free table vs new order round ' + run, async () => {
    const old = await order();
    await approve(await itemId(old.invoiceId));
    await receive(old.invoiceId);
    const [free, next] = await Promise.all([
      response('/api/pos/tables/900002/free', { method: 'PATCH' }),
      order(),
    ]);
    expect([204, 400]).toContain(free.status);
    expect(next.invoiceId).not.toBe(old.invoiceId);
    expect(sql('SELECT status FROM restaurant_table WHERE id=900002')).toBe('SERVING');
    expect(sql("SELECT COUNT(*) FROM invoice WHERE table_id=900002 AND status='OPEN'")).toBe('1');
  });
test('[CONCURRENT-04] API two tables compete for final ingredient portion', async () => {
  sql('UPDATE ingredient SET stock_quantity=0.25 WHERE id=900001');
  const responses = await Promise.all(
    [900002, 900003].map((tableId) =>
      response('/api/customer/orders', {
        role: null,
        method: 'POST',
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        data: { tableId, items: [{ foodId: 900001, quantity: 1, optionIds: [] }], combos: [] },
      }),
    ),
  );
  expect(responses.filter((r) => r.status === 201)).toHaveLength(1);
  expect(responses.filter((r) => [400, 409].includes(r.status))).toHaveLength(1);
  expect(sql('SELECT COUNT(*) FROM customer_order')).toBe('1');
});
test('[CONCURRENT-05] API start cooking vs customer cancel', async () => {
  const o = await order(),
    id = await itemId(o.invoiceId);
  await approve(id);
  const r = await Promise.all([
    response('/api/kds/items/' + id + '/start', { role: 'hot', method: 'POST' }),
    response('/api/customer/tables/900002/order-items/' + id + '/cancel', {
      role: null,
      method: 'POST',
    }),
  ]);
  expect(r.filter((x) => x.ok)).toHaveLength(1);
  expect(r.every((x) => x.ok || [400, 409].includes(x.status))).toBe(true);
  const state = sql('SELECT status FROM order_item WHERE id=' + id);
  expect(['COOKING', 'REJECTED']).toContain(state);
  expect(Number(sql('SELECT COUNT(*) FROM stock_transaction'))).toBe(state === 'COOKING' ? 1 : 0);
});
test('[CONCURRENT-06] API partial collection vs returning served item', async () => {
  const o = await cooked({ served: true });
  const r = await Promise.all([
    response('/api/pos/invoices/' + o.invoiceId + '/collection', {
      method: 'POST',
      data: {
        requestKey: crypto.randomUUID(),
        source: 'CASH',
        amount: 20000,
        note: 'E2E collected cash',
        confirmed: true,
      },
    }),
    response('/api/pos/order-items/' + o.id + '/return', {
      method: 'PATCH',
      data: { reason: 'E2E return' },
    }),
  ]);
  expect(r.filter((x) => x.ok)).toHaveLength(1);
  expect(r.every((x) => x.ok || [400, 409].includes(x.status))).toBe(true);
  const c = await api('/api/pos/invoices/' + o.invoiceId + '/collection');
  expect(c.received === 0 || c.received === 20000).toBe(true);
  expect(c.status === 'PAID' || sql('SELECT status FROM order_item') === 'RETURNED').toBe(true);
});
test('[CONCURRENT-07] API simultaneous identical collection requests count once', async () => {
  const o = await order();
  await approve(await itemId(o.invoiceId));
  const key = crypto.randomUUID();
  const r = await Promise.all([
    receive(o.invoiceId, { requestKey: key }),
    receive(o.invoiceId, { requestKey: key }),
  ]);
  expect(r[0].received).toBe(20000);
  expect(r[1].received).toBe(20000);
  expect(sql('SELECT COUNT(*) FROM collection_entry')).toBe('1');
});

test('[CONCURRENT-10] two guests at one table submit distinct orders', async () => {
  const orders = await Promise.all([order(), order()]);
  expect(orders[0].orderId).not.toBe(orders[1].orderId);
  expect(orders[0].invoiceId).toBe(orders[1].invoiceId);
  expect(sql('SELECT COUNT(*) FROM customer_order WHERE invoice_id=' + orders[0].invoiceId)).toBe(
    '2',
  );
  expect(sql("SELECT COUNT(*) FROM invoice WHERE table_id=900002 AND status='OPEN'")).toBe('1');
});
