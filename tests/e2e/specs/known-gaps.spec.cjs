const {
  test,
  expect,
  login,
  urls,
  api,
  order,
  itemId,
  approve,
  sql,
} = require('../support/fixture.cjs');
test('[POS-09] @known-gap pending urgency changes without another business event', async ({
  page,
}) => {
  await order();
  const now = Date.now();
  await page.clock.install({ time: new Date(now) });
  await login(page);
  await page.locator('.pos-navigation').getByRole('button', { name: /Duyệt/ }).click();
  await expect(page.locator('.order-card')).toHaveCount(1);
  await expect(page.locator('.pos-connection')).toContainText('Kết nối trực tiếp');
  await page.clock.setSystemTime(new Date(now + 6 * 60000));
  await page.clock.runFor(1000);
  await expect(page.locator('.order-card')).toHaveClass(/warm/, { timeout: 2000 });
  expect(sql('SELECT status FROM order_item')).toBe('PENDING');
});
// Explicitly tests the postponed snapshot defect; not silently expected to pass.
test('[ADMIN-09] @known-gap historical combo deduction survives food price change', async () => {
  const o = await order({ foodId: null, combos: [{ comboId: 900001, quantity: 1, items: [] }] });
  const before = Number(sql('SELECT price FROM food WHERE id=900001'));
  const id = Number(sql('SELECT id FROM order_item WHERE food_id=900001 LIMIT 1'));
  await api('/api/pos/order-items/' + id + '/reject', {
    method: 'PATCH',
    data: { reason: 'E2E component removed' },
  });
  const get = () => api('/api/customer/tables/900002/invoice', { role: null });
  const first = (await get()).totalAmount;
  await api('/api/admin/foods/900001', {
    role: 'admin',
    method: 'PUT',
    data: {
      name: 'E2E main food',
      categoryId: 900001,
      price: before + 1000,
      estimatedCookingTime: 5,
    },
  });
  expect((await get()).totalAmount).toBe(first);
});
