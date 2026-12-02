const {
  test,
  expect,
  api,
  response,
  order,
  itemId,
  approve,
  sql,
} = require('../support/fixture.cjs');

for (const [caseId, method, route, role] of [
  ['UC05-02', 'GET', '/api/customer/tables/999999999/invoice', null],
  ['UC07-02', 'POST', '/api/customer/tables/999999999/call-staff', null],
  ['UC18-02', 'GET', '/api/pos/invoices/999999999', 'pos'],
]) {
  test(caseId + ' missing record returns HTTP 404', async () => {
    expect((await response(route, { role, method })).status).toBe(404);
  });
}

test('UC06-02 customer cannot cancel a cooking item', async () => {
  const placed = await order();
  const id = await itemId(placed.invoiceId);
  await approve(id);
  await api('/api/kds/items/' + id + '/start', { role: 'hot', method: 'POST' });
  const result = await response('/api/customer/tables/900002/order-items/' + id + '/cancel', {
    role: null,
    method: 'POST',
  });
  expect(result.status).toBe(400);
  expect((await result.json()).message).toContain('Bếp đã bắt đầu chế biến món này');
  expect(sql('SELECT status FROM order_item WHERE id=' + id)).toBe('COOKING');
});

test('UC10-02 reject records the reason and removes the item from the total', async () => {
  const placed = await order();
  const id = await itemId(placed.invoiceId);
  const reason = 'Hết hàng lạnh';
  await api('/api/pos/order-items/' + id + '/reject', { method: 'PATCH', data: { reason } });
  expect(sql('SELECT status FROM order_item WHERE id=' + id)).toBe('REJECTED');
  expect(sql('SELECT HEX(note) FROM order_item WHERE id=' + id)).toBe(
    Buffer.from(reason, 'utf8').toString('hex').toUpperCase(),
  );
  expect((await api('/api/pos/invoices/' + placed.invoiceId)).totalAmount).toBe(0);
});

test('UC13-02 duplicate staff call resolution is rejected', async () => {
  await api('/api/customer/tables/900002/call-staff', { role: null, method: 'POST' });
  const id = Number(sql('SELECT id FROM call_staff_request WHERE table_id=900002'));
  const route = '/api/pos/call-staff-requests/' + id + '/resolve';
  await api(route, { method: 'PATCH' });
  const repeated = await response(route, { method: 'PATCH' });
  expect(repeated.status).toBe(400);
  expect((await repeated.json()).code).toBe('CALL_STAFF_REQUEST_ALREADY_RESOLVED');
});

test('UC14-01 serving a completed item sets the served timestamp', async () => {
  const placed = await order();
  const id = await itemId(placed.invoiceId);
  await approve(id);
  await api('/api/kds/items/' + id + '/start', { role: 'hot', method: 'POST' });
  await api('/api/kds/items/' + id + '/finish', { role: 'hot', method: 'POST' });
  await api('/api/pos/order-items/' + id + '/served', { method: 'PATCH' });
  expect(
    sql(
      'SELECT COUNT(*) FROM order_item WHERE id=' +
        id +
        " AND status='SERVED' AND served_at IS NOT NULL",
    ),
  ).toBe('1');
});

test('UC16-02 a table with an open invoice cannot be freed', async () => {
  await order();
  const result = await response('/api/pos/tables/900002/free', { method: 'PATCH' });
  expect(result.status).toBe(400);
  expect((await result.json()).code).toBe('TABLE_HAS_OPEN_INVOICE');
  expect(sql('SELECT status FROM restaurant_table WHERE id=900002')).toBe('SERVING');
});

test('UC23-02 inventory adjustment requires ADD or REMOVE', async () => {
  const result = await response('/api/admin/options', {
    role: 'admin',
    method: 'POST',
    data: {
      name: 'E2E invalid adjustment',
      foodId: 900001,
      groupId: 900001,
      ingredientId: 900001,
      adjustAmount: 0.1,
    },
  });
  expect(result.status).toBe(400);
  expect((await result.json()).message).toMatch(/Adjust type is required/i);
});

test('UC03-02 a required single-choice group rejects zero or two selections', async () => {
  sql("UPDATE option_group SET selection_type='SINGLE_CHOICE' WHERE id=900001");
  sql(
    "INSERT INTO food_option(id,food_id,group_id,name) VALUES(900002,900001,900001,'E2E second choice')",
  );
  for (const [optionIds, message] of [
    [[], 'Vui lòng chọn'],
    [[900001, 900002], 'chỉ được chọn một tùy chọn'],
  ]) {
    const result = await response('/api/customer/orders', {
      role: null,
      method: 'POST',
      headers: { 'Idempotency-Key': require('node:crypto').randomUUID() },
      data: { tableId: 900002, items: [{ foodId: 900001, quantity: 1, optionIds }], combos: [] },
    });
    expect(result.status).toBe(400);
    expect((await result.json()).message).toContain(message);
  }
  expect(sql('SELECT COUNT(*) FROM customer_order')).toBe('0');
});

test('UC27-02 deleting a table with an invoice returns a conflict', async () => {
  const placed = await order();
  const result = await response('/api/admin/tables/900002', { role: 'admin', method: 'DELETE' });
  expect(result.status).toBe(409);
  expect((await result.json()).code).toBe('TABLE_HAS_INVOICES');
  expect(sql('SELECT COUNT(*) FROM restaurant_table WHERE id=900002')).toBe('1');
  expect(sql('SELECT table_id FROM invoice WHERE id=' + placed.invoiceId)).toBe('900002');
});
