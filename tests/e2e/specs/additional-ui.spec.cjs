const {
  test,
  expect,
  login,
  customer,
  urls,
  api,
  response,
  order,
  itemId,
  approve,
  cooked,
  receive,
  sql,
  pending,
  openInvoice,
} = require('../support/fixture.cjs');
test('[CUSTOMER-09] UI staff call reaches POS and is resolved', async ({ browser }) => {
  const a = await browser.newContext({ timezoneId: 'Asia/Ho_Chi_Minh', locale: 'vi-VN' }),
    b = await browser.newContext({ timezoneId: 'Asia/Ho_Chi_Minh', locale: 'vi-VN' });
  try {
    const c = await a.newPage(),
      p = await b.newPage();
    await login(p);
    await p
      .locator('.pos-navigation')
      .getByRole('button', { name: /Gọi nhân viên/ })
      .click();
    await customer(c);
    await c.getByRole('button', { name: 'Gọi nhân viên', exact: true }).click();
    await expect(p.locator('.call-staff-card')).toHaveCount(1, { timeout: 10000 });
    await p.getByRole('button', { name: 'Đã xử lý', exact: true }).click();
    await expect(p.locator('.call-staff-card')).toHaveCount(0);
    expect(sql("SELECT COUNT(*) FROM call_staff_request WHERE status='PENDING'")).toBe('0');
  } finally {
    await a.close();
    await b.close();
  }
});
test('[KDS-03] UI foreign kitchen cannot start another station item', async ({ page }) => {
  const o = await order();
  await approve(await itemId(o.invoiceId));
  await login(page, 'bar');
  await expect(page.getByRole('button', { name: 'Bắt đầu nấu', exact: true })).toHaveCount(0);
  expect(sql('SELECT status FROM order_item')).toBe('CONFIRMED');
});
test('[KDS-05] API finishing auto-starts only next order of same station', async () => {
  const a = await order(),
    b = await order({ tableId: 900003 }),
    drink = await order({ tableId: 900004, foodId: 900002 });
  const ids = await Promise.all([a, b, drink].map((x) => itemId(x.invoiceId)));
  for (const id of ids) await approve(id);
  await api('/api/kds/items/' + ids[0] + '/start', { role: 'hot', method: 'POST' });
  await api('/api/kds/items/' + ids[0] + '/finish', { role: 'hot', method: 'POST' });
  expect(sql('SELECT status FROM order_item WHERE id=' + ids[1])).toBe('COOKING');
  expect(sql('SELECT status FROM order_item WHERE id=' + ids[2])).toBe('CONFIRMED');
  expect(sql('SELECT COUNT(*) FROM stock_transaction')).toBe('2');
});
test('[KDS-06] UI SLA warning then late using controlled browser clock', async ({ page }) => {
  const o = await order();
  const id = await itemId(o.invoiceId);
  await approve(id);
  await api('/api/kds/items/' + id + '/start', { role: 'hot', method: 'POST' });
  await login(page, 'hot');
  await expect(page.locator('.tile--cooking')).toHaveCount(1);
  const now = Date.now();
  await page.clock.install({ time: new Date(now) });
  await page.clock.setSystemTime(new Date(now + 4 * 60000));
  await page.clock.runFor(1000);
  await expect(page.locator('.tile--sla-warn')).toHaveCount(1);
  await page.clock.setSystemTime(new Date(now + 6 * 60000));
  await page.clock.runFor(1000);
  await expect(page.locator('.tile--sla-late')).toHaveCount(1);
});
test('[KDS-06] UI highlights an order from yesterday', async ({ page }) => {
  const o = await order();
  await approve(await itemId(o.invoiceId));
  sql('UPDATE customer_order SET created_at=DATE_SUB(NOW(),INTERVAL 1 DAY)');
  await login(page, 'hot');
  await expect(page.locator('.card__warn')).toContainText('Đây là đơn hôm qua');
});
test('[ADMIN-06] UI rejects a non-image upload', async ({ page }) => {
  await login(page, 'admin');
  await page.goto(urls.admin + '/#/menu');
  await page
    .getByRole('row')
    .filter({ hasText: 'E2E main food' })
    .getByRole('button', { name: 'Sửa', exact: true })
    .click();
  const upload = page.waitForResponse(
    (r) => r.url().endsWith('/api/admin/food-images') && r.request().method() === 'POST',
  );
  await page
    .getByRole('dialog')
    .locator('input[type=file]')
    .setInputFiles({
      name: 'invalid.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('not an image'),
    });
  expect((await upload).status()).toBe(400);
  await expect(page.locator('.toast-error')).toBeVisible();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect((await api('/api/admin/foods/900001', { role: 'admin' })).image).toBeFalsy();
});
test('[ADMIN-15] UI stock history date filter', async ({ page }) => {
  await api('/api/admin/stock-transactions', {
    role: 'admin',
    method: 'POST',
    data: { ingredientId: 900001, type: 'IMPORT', quantity: 1, note: 'E2E stock filter receipt' },
  });
  await login(page, 'admin');
  await page.goto(urls.admin + '/#/inventory');
  await page.getByRole('button', { name: 'Lịch sử kho', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: 'E2E stock filter receipt' })).toHaveCount(
    1,
  );
  await page.getByLabel('Ngày giao dịch', { exact: true }).fill('2000-01-01');
  await expect(page.getByRole('row').filter({ hasText: 'E2E stock filter receipt' })).toHaveCount(
    0,
  );
  await page.getByRole('button', { name: 'Tất cả ngày', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: 'E2E stock filter receipt' })).toHaveCount(
    1,
  );
});
test('[ADMIN-09][ADMIN-10] API fixed/percent combo price and invalid quantity', async () => {
  const menu = () => api('/api/customer/menu', { role: null });
  expect((await menu()).combos.find((c) => c.id === 900001).price).toBe(25000);
  await api('/api/admin/combos/900001', {
    role: 'admin',
    method: 'PUT',
    data: { name: 'E2E meal set', discountType: 'PERCENT', discountValue: 10 },
  });
  expect((await menu()).combos.find((c) => c.id === 900001).price).toBe(27000);
  expect(
    (
      await response('/api/admin/combos', {
        role: 'admin',
        method: 'POST',
        data: { name: 'bad combo', discountType: 'PERCENT', discountValue: 101 },
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await response('/api/admin/combos/900001/items', {
        role: 'admin',
        method: 'POST',
        data: { foodId: 900001, quantity: -1 },
      })
    ).status,
  ).toBe(400);
});
test('[ADMIN-11] API option group and ingredient surcharge contract', async () => {
  const d = await api('/api/customer/foods/900001', { role: null });
  expect(d.optionGroups.find((g) => g.id === 900001).selectionType).toBe('MULTI_CHOICE');
  const o = await order({ optionIds: [900001] });
  expect(o.totalAmount).toBe(25000);
});
test('[POS-08] UI provisional and paid receipt show correct money', async ({ page }) => {
  const o = await order();
  await approve(await itemId(o.invoiceId));
  await login(page);
  let m = await openInvoice(page);
  await page.evaluate(() => {
    window.__printed = [];
    window.print = () =>
      window.__printed.push(
        document.querySelector('.receipt')?.textContent || document.body.textContent,
      );
  });
  await m.getByRole('button', { name: 'In phiếu tạm tính', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__printed.length)).toBe(1);
  await receive(o.invoiceId, { amount: 50000 });
  await expect(m.getByRole('button', { name: 'In hóa đơn', exact: true })).toBeVisible();
  await m.getByRole('button', { name: 'In hóa đơn', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__printed.length)).toBe(2);
  expect(await page.evaluate(() => window.__printed[1])).toContain('30.000');
  expect(await page.evaluate(() => window.__printed[1])).toContain('50.000');
});

test('[CONCURRENT-08] UI reconnect refreshes POS after missed event', async ({ page }) => {
  const o = await order();
  let firstSocket;
  await page.routeWebSocket(/\/ws\//, (socket) => {
    socket.connectToServer();
    if (!firstSocket) firstSocket = socket;
  });
  await login(page);
  await pending(page);
  await expect(page.locator('.pos-connection')).toContainText('Kết nối trực tiếp');
  expect(firstSocket).toBeTruthy();
  await firstSocket.close({ code: 1001, reason: 'E2E reconnect' });
  await expect(page.locator('.pos-connection')).toContainText('Đang kết nối lại');
  await approve(await itemId(o.invoiceId));
  await expect(page.locator('.pos-connection')).toContainText('Kết nối trực tiếp', {
    timeout: 15000,
  });
  await expect(page.getByRole('button', { name: '✓ Duyệt', exact: true })).toHaveCount(0);
});
