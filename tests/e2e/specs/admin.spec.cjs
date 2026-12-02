const path = require('node:path');
const { root } = require('../support/runtime.cjs');
const {
  test,
  expect,
  login,
  urls,
  api,
  response,
  sql,
  fixture,
} = require('../support/fixture.cjs');
const get = (r) => api('/api/admin/' + r, { role: 'admin' });
const post = (r, data) => api('/api/admin/' + r, { role: 'admin', method: 'POST', data });
async function admin(page, route) {
  await login(page, 'admin');
  await page.goto(urls.admin + '/#/' + route);
}
test('[ADMIN-01] UI create and edit food persists after reload', async ({ page }) => {
  await admin(page, 'menu');
  await page.getByRole('button', { name: /Thêm món/ }).click();
  let d = page.getByRole('dialog');
  await d.getByLabel('Tên món', { exact: true }).fill('E2E UI created food');
  await d.getByLabel('Danh mục', { exact: true }).selectOption('900001');
  await d.getByLabel('Giá (VND)', { exact: true }).fill('17000');
  await d.getByRole('button', { name: 'Lưu món', exact: true }).click();
  await expect(d).toHaveCount(0);
  let row = page.getByRole('row').filter({ hasText: 'E2E UI created food' });
  await row.getByRole('button', { name: 'Sửa', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Giá (VND)', { exact: true }).fill('18000');
  await page.getByRole('dialog').getByRole('button', { name: 'Lưu món', exact: true }).click();
  await page.reload();
  await expect(row).toContainText('18.000');
  expect((await get('foods')).find((f) => f.name === 'E2E UI created food').price).toBe(18000);
});
test('[ADMIN-02] UI incomplete food rejected without creating record', async ({ page }) => {
  await admin(page, 'menu');
  await page.getByRole('button', { name: /Thêm món/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Lưu món', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect((await get('foods')).length).toBe(3);
});
test('[ADMIN-05] UI image upload is persisted and downloadable', async ({ page }) => {
  await admin(page, 'menu');
  await page
    .getByRole('row')
    .filter({ hasText: 'E2E main food' })
    .getByRole('button', { name: 'Sửa', exact: true })
    .click();
  let d = page.getByRole('dialog');
  await d.locator('input[type=file]').setInputFiles(path.join(root, 'tests/api/fixtures/food.png'));
  await expect(d.getByAltText('Ảnh món ăn đã chọn')).toBeVisible();
  await d.getByRole('button', { name: 'Lưu món', exact: true }).click();
  await expect
    .poll(async () => (await get('foods/900001')).image)
    .toMatch(/^\/api\/customer\/media\//);
  const image = (await get('foods/900001')).image;
  expect((await fetch(urls.api + image)).status).toBe(200);
});
test('[ADMIN-07] UI recipe change persists', async ({ page }) => {
  await admin(page, 'menu');
  await page
    .getByRole('row')
    .filter({ hasText: 'E2E main food' })
    .getByRole('button', { name: 'Sửa', exact: true })
    .click();
  const editor = page.getByRole('dialog').locator('.recipe-editor');
  await editor.getByRole('combobox').selectOption('900002');
  await editor.getByRole('spinbutton').fill('0.5');
  await editor.getByRole('button', { name: 'Thêm nguyên liệu', exact: true }).click();
  await expect
    .poll(async () => (await get('foods/900001/recipes')).some((r) => r.quantityRequired === 0.5))
    .toBe(true);
  await expect(editor.getByRole('cell', { name: '0.5 kg', exact: true })).toBeVisible();
});
test('[ADMIN-09] UI combo item add persists', async ({ page }) => {
  const c = await post('combos', {
    name: 'E2E new combo',
    discountType: 'PERCENT',
    discountValue: 10,
  });
  await admin(page, 'menu');
  await page.getByRole('tab', { name: 'Combo', exact: true }).click();
  await page
    .getByRole('row')
    .filter({ hasText: 'E2E new combo' })
    .getByRole('button', { name: /Quản lý món/ })
    .click();
  const d = page.getByRole('dialog');
  await d.locator('select').selectOption('900001');
  await d.getByRole('spinbutton').fill('2');
  await d.getByRole('button', { name: '+ Thêm', exact: true }).click();
  await expect(d.getByRole('cell', { name: 'E2E main food', exact: true })).toBeVisible();
  expect((await get('combos/' + c.id + '/items'))[0].quantity).toBe(2);
});
test('[ADMIN-12] UI ingredient create/edit prevents direct stock overwrite', async ({ page }) => {
  await admin(page, 'inventory');
  await page.getByRole('button', { name: 'Thêm nguyên liệu', exact: true }).click();
  let d = page.getByRole('dialog');
  await d.getByLabel('Tên nguyên liệu', { exact: true }).fill('E2E UI ingredient');
  await d.getByLabel('Đơn vị', { exact: true }).fill('kg');
  await d.getByLabel('Tồn kho ban đầu', { exact: true }).fill('10');
  await d.getByRole('button', { name: 'Lưu nguyên liệu', exact: true }).click();
  const row = page.getByRole('row').filter({ hasText: 'E2E UI ingredient' });
  await row.getByRole('button', { name: 'Sửa', exact: true }).click();
  await expect(
    page.getByRole('dialog').getByLabel('Tồn kho (thay đổi qua giao dịch kho)', { exact: true }),
  ).toBeDisabled();
});
test('[ADMIN-13] UI stock import writes inventory and journal', async ({ page }) => {
  await admin(page, 'inventory');
  await page.getByRole('button', { name: 'Ghi nhận giao dịch kho', exact: true }).click();
  const d = page.getByRole('dialog');
  await d.getByRole('combobox').nth(0).selectOption('900001');
  await d.getByRole('combobox').nth(1).selectOption('IMPORT');
  await d.getByLabel(/Số lượng/).fill('2');
  await d.getByLabel(/Ghi chú/).fill('E2E received stock');
  await d.getByRole('button', { name: 'Lưu giao dịch', exact: true }).click();
  await expect
    .poll(() => Number(sql('SELECT stock_quantity FROM ingredient WHERE id=900001')))
    .toBe(102);
  expect(sql('SELECT COUNT(*) FROM stock_transaction')).toBe('1');
});
test('[ADMIN-16] UI creates receptionist account that can login', async ({ page }) => {
  await admin(page, 'staff');
  await page.getByRole('button', { name: /Thêm tài khoản/ }).click();
  const d = page.getByRole('dialog');
  await d.locator('input[type=text]').fill('new.pos.e2e');
  await d.locator('input[type=password]').fill(fixture.password);
  await d.locator('select').selectOption('RECEPTIONIST');
  await d.getByRole('button', { name: 'Lưu tài khoản', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: 'new.pos.e2e' })).toBeVisible();
  expect(
    (
      await response('/api/auth/login', {
        role: null,
        method: 'POST',
        data: { username: 'new.pos.e2e', password: fixture.password },
      })
    ).status,
  ).toBe(200);
});
test('[ADMIN-17] UI creates a kitchen station', async ({ page }) => {
  await admin(page, 'kitchen');
  await page.getByRole('button', { name: /Thêm khu bếp/ }).click();
  const d = page.getByRole('dialog');
  await d.locator('input[type=text]').fill('E2E cold kitchen');
  await d.getByRole('button', { name: 'Lưu khu bếp', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: 'E2E cold kitchen' })).toBeVisible();
  expect((await get('kitchen-stations')).some((x) => x.name === 'E2E cold kitchen')).toBe(true);
});
test('[ADMIN-18] UI new table always AVAILABLE', async ({ page }) => {
  await admin(page, 'tables');
  await page.getByRole('button', { name: /Thêm bàn/ }).click();
  const d = page.getByRole('dialog');
  await expect(d.locator('option[value="SERVING"]')).toHaveCount(0);
  await d.locator('input[type=text]').nth(0).fill('E2E');
  await d.locator('input[type=text]').nth(1).fill('E99');
  await d.getByRole('button', { name: 'Lưu bàn', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: 'E99' })).toBeVisible();
  expect((await get('tables')).find((x) => x.tableNumber === 'E99').status).toBe('AVAILABLE');
});
test('[ADMIN-19] UI individual and batch QR print', async ({ page }, testInfo) => {
  await admin(page, 'tables');
  await page.getByRole('button', { name: 'Mã QR', exact: true }).first().click();
  await expect(page.getByRole('dialog').getByAltText('Mã QR gọi món')).toBeVisible();
  await expect(
    page.getByRole('dialog').getByRole('link', { name: 'Mở giao diện khách' }),
  ).toHaveAttribute('href', urls.customer + '/?table=900001');
  await page.evaluate(() => {
    window.__printCalls = 0;
    window.print = () => window.__printCalls++;
  });
  await page.getByRole('button', { name: 'In mã bàn này' }).click();
  expect(await page.evaluate(() => window.__printCalls)).toBe(1);
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('#root')).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath('qr-print.png'), fullPage: true });
  await page.emulateMedia({ media: 'screen' });
  await page.getByRole('dialog').getByRole('button', { name: 'Đóng', exact: true }).click();
  await page.getByRole('button', { name: 'Bộ lọc & Mã QR', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Chọn bàn E01', exact: true }).check();
  await page.getByRole('checkbox', { name: 'Chọn bàn E02', exact: true }).check();
  await page.getByRole('button', { name: /In mã QR \(2\)/ }).click();
  await expect(page.getByRole('dialog').getByAltText('Mã QR gọi món')).toHaveCount(2);
});
test('[ADMIN-20] UI journal contains actual stock action', async ({ page }) => {
  await post('stock-transactions', {
    ingredientId: 900001,
    type: 'IMPORT',
    quantity: 1,
    note: 'E2E unique journal receipt',
  });
  await login(page, 'admin');
  await expect(page.locator('.journal-feed')).toBeVisible();
  await expect(page.locator('.journal-feed')).toContainText(/E2E main ingredient|Nhập kho/);
});
// API counterparts verify data constraints rather than presenting them as browser coverage.
for (const [name, route, data, update] of [
  [
    'ADMIN-04',
    'categories',
    { name: 'E2E temp category', stationId: 900001 },
    { name: 'E2E renamed category', stationId: 900002 },
  ],
  [
    'ADMIN-11',
    'option-groups',
    { name: 'E2E single choice', selectionType: 'SINGLE_CHOICE' },
    { name: 'E2E multi choice', selectionType: 'MULTI_CHOICE' },
  ],
  [
    'ADMIN-12',
    'ingredients',
    { name: 'E2E temp stock', unit: 'kg', stockQuantity: 0, minThreshold: 1 },
    { name: 'E2E renamed stock', unit: 'g', minThreshold: 2 },
  ],
  [
    'ADMIN-16',
    'staff-accounts',
    { username: 'api.pos.e2e', password: 'E2eOnly!2026', role: 'RECEPTIONIST' },
    { username: 'api.renamed.e2e', role: 'RECEPTIONIST' },
  ],
  [
    'ADMIN-17',
    'kitchen-accounts',
    { username: 'api.kitchen.e2e', password: 'E2eOnly!2026', stationId: 900001 },
    { username: 'api.kitchen.renamed.e2e', stationId: 900002 },
  ],
])
  test('[' + name + '] API CRUD ' + route, async () => {
    const created = await post(route, data);
    await api('/api/admin/' + route + '/' + created.id, {
      role: 'admin',
      method: 'PUT',
      data: update,
    });
    expect(
      (await get(route)).some(
        (x) => x.id === created.id && (x.name === update.name || x.username === update.username),
      ),
    ).toBe(true);
    await api('/api/admin/' + route + '/' + created.id, { role: 'admin', method: 'DELETE' });
    expect((await get(route)).some((x) => x.id === created.id)).toBe(false);
  });
test('[ADMIN-03] API deletes unused food', async () => {
  const f = await post('foods', {
    name: 'E2E temporary food',
    categoryId: 900001,
    price: 1000,
    estimatedCookingTime: 1,
  });
  await api('/api/admin/foods/' + f.id, { role: 'admin', method: 'DELETE' });
  expect((await response('/api/admin/foods/' + f.id, { role: 'admin' })).status).toBe(404);
});
test('[ADMIN-14] API cannot export more than stock', async () => {
  expect(
    (
      await response('/api/admin/stock-transactions', {
        role: 'admin',
        method: 'POST',
        data: { ingredientId: 900001, type: 'EXPORT', quantity: 101, note: 'E2E invalid' },
      })
    ).status,
  ).toBe(400);
  expect(Number(sql('SELECT stock_quantity FROM ingredient WHERE id=900001'))).toBe(100);
  expect(sql('SELECT COUNT(*) FROM stock_transaction')).toBe('0');
});
test('[ADMIN-08] API invalid recipe cannot persist', async () => {
  const r = await response('/api/admin/recipes', {
    role: 'admin',
    method: 'POST',
    data: { foodId: 900001, ingredientId: 900002, quantityRequired: -1 },
  });
  expect([400, 409]).toContain(r.status);
  expect((await get('foods/900001/recipes')).length).toBe(1);
});
test('[ADMIN-16] @known-gap duplicate username must return business error, not HTTP 500', async () => {
  const r = await response('/api/admin/staff-accounts', {
    role: 'admin',
    method: 'POST',
    data: { username: 'pos.e2e', password: fixture.password, role: 'RECEPTIONIST' },
  });
  expect([400, 409]).toContain(r.status);
  expect(sql("SELECT COUNT(*) FROM staff_account WHERE username='pos.e2e'")).toBe('1');
});
