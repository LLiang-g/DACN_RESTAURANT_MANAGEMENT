const { test, expect, api, order, itemId, sql, login, urls } = require('../support/fixture.cjs');
test('[POS-10] @auto-cancel scheduler closes empty rejected invoice', async () => {
  const o = await order();
  await api('/api/pos/order-items/' + (await itemId(o.invoiceId)) + '/reject', {
    method: 'PATCH',
    data: { reason: 'E2E all rejected' },
  });
  await expect
    .poll(() => sql('SELECT status FROM invoice WHERE id=' + o.invoiceId), { timeout: 12000 })
    .toBe('CANCELLED');
  expect(sql('SELECT status FROM restaurant_table WHERE id=900002')).toBe('AVAILABLE');
});
test('[POS-10] @auto-cancel active new order survives empty-invoice scan', async () => {
  const o = await order();
  await api('/api/pos/order-items/' + (await itemId(o.invoiceId)) + '/reject', {
    method: 'PATCH',
    data: { reason: 'E2E all rejected' },
  });
  const next = await order();
  await new Promise((r) => setTimeout(r, 2500));
  expect(sql('SELECT status FROM invoice WHERE id=' + next.invoiceId)).toBe('OPEN');
  expect(sql('SELECT status FROM restaurant_table WHERE id=900002')).toBe('SERVING');
});
