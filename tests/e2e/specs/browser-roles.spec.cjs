const {
  test,
  expect,
  login,
  fixture,
  urls,
  api,
  response,
  tokens,
  customer,
  addFood,
  sendCart,
  order,
  itemId,
  approve,
  cooked,
  receive,
  sql,
  pending,
  openInvoice,
} = require('../support/fixture.cjs');
for (const role of ['admin', 'pos', 'hot', 'bar'])
  test('[AUTH-01] UI login ' + role, async ({ page }) => {
    await login(page, role);
    await expect(page.getByRole('button', { name: /Đăng xuất/ })).toBeVisible();
  });
for (const role of ['admin', 'pos', 'hot'])
  test('[AUTH-02] UI wrong password ' + role, async ({ page }) => {
    await login(page, role, 'wrong');
    await expect(page.locator('input[type="password"]')).toBeVisible();
    await expect(page.locator('[role="alert"],.login-error,.text-danger').first()).toBeVisible();
  });
test('[AUTH-03] UI invalid POS token returns to login', async ({ page }) => {
  await login(page);
  await page.evaluate(() => localStorage.setItem('accessToken', 'invalid.token'));
  await page.reload();
  await expect(page.locator('input[type="password"]')).toBeVisible();
});
test('[AUTH-04] API wrong roles blocked', async () => {
  for (const [role, url] of [
    ['hot', '/api/pos/tables'],
    ['pos', '/api/admin/foods'],
    ['pos', '/api/kds/orders'],
  ])
    expect((await response(url, { role })).status).toBe(403);
  for (const url of ['/api/pos/tables', '/api/kds/orders', '/api/admin/foods'])
    expect((await response(url, { role: null })).status).toBe(401);
});
for (const role of ['admin', 'pos', 'hot'])
  test('[AUTH-05] UI logout does not restore session on reload ' + role, async ({ page }) => {
    await login(page, role);
    await page.getByRole('button', { name: /Đăng xuất/ }).click();
    await page.reload();
    await expect(page.locator('input[type="password"]')).toBeVisible();
  });
test('[CUSTOMER-01] UI missing/invalid QR and valid table', async ({ page }) => {
  await page.goto(urls.customer);
  await expect(page.getByText(/Vui lòng quét mã QR/)).toBeVisible();
  await page.goto(urls.customer + '/?table=999999');
  await expect(page.getByRole('alert')).toBeVisible();
  await customer(page);
  await expect(page.locator('.customer-table-pill')).toContainText('E02');
});
test('[CUSTOMER-02] UI option prices and sold-out item', async ({ page }) => {
  await customer(page);
  await expect(
    page.getByRole('button', { name: 'Chọn món E2E sold out', exact: true }),
  ).toBeDisabled();
  await addFood(page, true);
  await page.getByRole('button', { name: /Xem giỏ món/ }).click();
  await expect(page.getByRole('dialog')).toContainText('25.000');
  await expect(page.getByRole('dialog')).toContainText('E2E extra portion');
});
test('[CUSTOMER-02] UI combo with option persists correct price', async ({ page }) => {
  await customer(page);
  await page.getByRole('button', { name: /Combo/ }).first().click();
  await page.getByRole('button', { name: 'Chọn combo E2E meal set', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /E2E extra portion/ })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Thêm ·/ })
    .click();
  await sendCart(page);
  expect(Number(sql('SELECT combo_price FROM order_combo'))).toBe(25000);
  expect(Number(sql('SELECT SUM(unit_price*quantity) FROM order_item'))).toBe(5000);
});
test('[CUSTOMER-07] UI lost response after commit retries same order', async ({ page }) => {
  let calls = 0;
  const keys = [];
  await page.route('**/api/customer/orders', async (route) => {
    keys.push(route.request().headers()['idempotency-key']);
    if (calls++ === 0) {
      await route.fetch();
      await route.abort('connectionfailed');
    } else await route.continue();
  });
  await customer(page);
  await addFood(page);
  await page.getByRole('button', { name: /Xem giỏ món/ }).click();
  await page.getByRole('button', { name: /Gửi đơn gọi món/ }).click();
  await expect(page.getByText('Lần gửi trước chưa rõ kết quả')).toBeVisible();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Gửi lại đơn trước/ })
    .click();
  await expect(page.getByRole('dialog', { name: 'Nhà hàng đã nhận đơn' })).toBeVisible();
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBe(keys[1]);
  expect(sql('SELECT COUNT(*) FROM customer_order')).toBe('1');
});
test('[CUSTOMER-08] UI customer cancels pending item', async ({ page }) => {
  await customer(page);
  await addFood(page);
  await sendCart(page);
  await page.getByRole('button', { name: 'Theo dõi đơn' }).click();
  page.on('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Hủy', exact: true }).first().click();
  await expect(page.locator('.customer-invoice-page')).toContainText('Đã hủy');
  expect(sql('SELECT status FROM order_item')).toBe('REJECTED');
});
test('[CUSTOMER-11] UI chat opens without losing cart', async ({ page }) => {
  await customer(page);
  await addFood(page);
  await page.getByRole('button', { name: /Hôm nay ăn gì/ }).click();
  await expect(page.getByRole('button', { name: /Xem giỏ món/ })).toBeVisible();
  expect(sql('SELECT COUNT(*) FROM customer_order')).toBe('0');
});
test('[CONCURRENT-09] UI menu API failure shows retry and recovers', async ({ page }) => {
  await page.route('**/api/customer/menu', (route) =>
    route.fulfill({
      status: 503,
      json: { code: 'TEST_UNAVAILABLE', message: 'E2E temporary unavailable' },
    }),
  );
  await page.goto(urls.customer + '/?table=900002');
  await expect(page.getByRole('alert')).toContainText('E2E temporary unavailable');
  await page.unroute('**/api/customer/menu');
  await page.getByRole('button', { name: 'Thử lại', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Thực đơn tại bàn', exact: true })).toBeVisible();
});
test('[CUSTOMER-03][POS-01][KDS-01][KDS-02][KDS-05][PAY-01][POS-07] UI full order-to-cash across three roles', async ({
  browser,
}) => {
  const contexts = await Promise.all([
    browser.newContext({ timezoneId: 'Asia/Ho_Chi_Minh', locale: 'vi-VN' }),
    browser.newContext({ timezoneId: 'Asia/Ho_Chi_Minh', locale: 'vi-VN' }),
    browser.newContext({ timezoneId: 'Asia/Ho_Chi_Minh', locale: 'vi-VN' }),
  ]);
  try {
    const [c, p, k] = await Promise.all(contexts.map((x) => x.newPage()));
    await login(p);
    await login(k, 'hot');
    await customer(c);
    await addFood(c);
    await sendCart(c);
    await c.getByRole('button', { name: 'Theo dõi đơn' }).click();
    await pending(p);
    await p.getByRole('button', { name: '✓ Duyệt', exact: true }).click();
    await expect(c.locator('.customer-invoice-page')).toContainText('Đã duyệt, chờ bếp', {
      timeout: 10000,
    });
    await k.getByRole('button', { name: 'Bắt đầu nấu', exact: true }).click();
    await expect(c.locator('.customer-invoice-page')).toContainText('Đang nấu', { timeout: 10000 });
    expect(Number(sql('SELECT stock_quantity FROM ingredient WHERE id=900001'))).toBe(99.75);
    const done = k.getByRole('button', { name: 'Hoàn thành', exact: true });
    await expect(done).toBeEnabled();
    await done.click();
    await expect(c.locator('.customer-invoice-page')).toContainText('Đã xong', { timeout: 10000 });
    await p
      .locator('.pos-navigation')
      .getByRole('button', { name: /Sơ đồ bàn/ })
      .click();
    let modal = await openInvoice(p);
    await modal.getByRole('button', { name: 'Phục vụ', exact: true }).click();
    await expect(modal).toContainText('Đã phục vụ');
    await modal.getByRole('button', { name: 'Thanh toán tiền mặt', exact: true }).click();
    await expect(modal.getByText('Ghi chú kiểm tra / lý do', { exact: true })).toHaveCount(0);
    await modal.getByLabel('Tiền khách đưa').fill('50000');
    await expect(modal.locator('.collection-cash-change')).toContainText('30.000');
    await modal.getByRole('button', { name: 'Xác nhận thu tiền mặt', exact: true }).click();
    await expect(modal.getByRole('button', { name: 'In hóa đơn', exact: true })).toBeVisible();
    p.on('dialog', (d) => d.accept());
    await modal.getByRole('button', { name: 'Đưa bàn về Trống', exact: true }).click();
    await expect
      .poll(() => sql('SELECT status FROM restaurant_table WHERE id=900002'))
      .toBe('AVAILABLE');
    expect(sql('SELECT COUNT(*) FROM collection_entry')).toBe('1');
  } finally {
    await Promise.all(contexts.map((x) => x.close()));
  }
});
test('[POS-01][CONCURRENT-01] UI reject broadcasts to second POS', async ({ browser }) => {
  await order();
  const ca = await browser.newContext({ timezoneId: 'Asia/Ho_Chi_Minh', locale: 'vi-VN' }),
    cb = await browser.newContext({ timezoneId: 'Asia/Ho_Chi_Minh', locale: 'vi-VN' });
  try {
    const a = await ca.newPage(),
      b = await cb.newPage();
    await login(a);
    await login(b);
    await pending(a);
    await pending(b);
    await expect(b.getByRole('button', { name: '✓ Duyệt', exact: true })).toHaveCount(1);
    await a.getByRole('button', { name: '✕ Từ chối', exact: true }).click();
    await a.locator('textarea').fill('E2E unavailable');
    await a.getByRole('button', { name: 'Xác nhận từ chối', exact: true }).click();
    await expect(b.getByRole('button', { name: '✓ Duyệt', exact: true })).toHaveCount(0, {
      timeout: 10000,
    });
    expect(sql('SELECT status FROM order_item')).toBe('REJECTED');
  } finally {
    await ca.close();
    await cb.close();
  }
});
test('[POS-04] UI return and undo on an open invoice', async ({ page }) => {
  await cooked({ served: true });
  await login(page);
  let m = await openInvoice(page);
  await m.getByRole('button', { name: 'Trả món', exact: true }).click();
  await page.getByPlaceholder('VD: Khách đổi ý, món làm nguội...').fill('E2E customer return');
  await page.getByRole('button', { name: /Xác nhận trả/ }).click();
  await expect(m.getByRole('button', { name: 'Hoàn tác', exact: true })).toBeVisible();
  await m.getByRole('button', { name: 'Hoàn tác', exact: true }).click();
  await expect(m.getByRole('button', { name: 'Trả món', exact: true })).toBeVisible();
  expect(sql('SELECT status FROM order_item')).toBe('SERVED');
});
test('[PAY-02] UI partial cash keeps balance due', async ({ page }) => {
  const o = await order();
  await approve(await itemId(o.invoiceId));
  await login(page);
  const m = await openInvoice(page);
  await m.getByRole('button', { name: 'Thanh toán tiền mặt', exact: true }).click();
  await m.getByLabel('Tiền khách đưa').fill('7000');
  await expect(m).toContainText('hóa đơn chưa hoàn tất');
  await m.getByRole('button', { name: 'Xác nhận thu tiền mặt', exact: true }).click();
  await expect
    .poll(async () => (await api('/api/pos/invoices/' + o.invoiceId + '/collection')).remaining)
    .toBe(13000);
  expect(sql('SELECT status FROM invoice')).toBe('OPEN');
});
