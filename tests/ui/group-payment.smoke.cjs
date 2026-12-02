const { chromium, expect } = require(
  require('node:path').join(process.cwd(), 'frontend/admin/node_modules/@playwright/test'),
);
const assert = require('node:assert/strict');
const origin = process.env.POS_TEST_URL || 'http://127.0.0.1:15275';
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const width of [1440, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 1000 } });
      await page.addInitScript(() => {
        localStorage.setItem('accessToken', 'test');
        localStorage.setItem('username', 'Test POS');
      });
      let group = null,
        creates = 0,
        cashes = 0,
        qrs = 0;
      const base = '/api/pos/payment-groups';
      const rows = [1, 2].map((id) => ({
        invoiceId: id,
        tableId: id,
        tableNumber: 'B0' + id,
        floor: 'Tầng 1',
        status: 'OPEN',
        openedAt: '2026-12-01T10:00:00',
        paidAt: null,
        totalAmount: id * 100000,
      }));
      await page.route(origin + '/api/**', async (route) => {
        const u = new URL(route.request().url()),
          method = route.request().method();
        let data = [];
        if (u.pathname === base && method === 'POST') {
          creates++;
          group = {
            id: 'e2c5dc5c-38bb-46e6-b129-ef008deee231',
            status: 'ACTIVE',
            createdAt: '2026-12-01T10:00:00',
            remaining: 300000,
            cashTender: null,
            cashChange: 0,
            invoices: rows.map((r) => ({
              ...r,
              total: r.totalAmount,
              received: 0,
              remaining: r.totalAmount,
            })),
            payments: [],
          };
          data = group;
        } else if (u.pathname.endsWith('/qr')) {
          qrs++;
          group.payments = [
            {
              txnRef: 'GRP123',
              provider: 'VNPAY',
              amount: 300000,
              status: 'PENDING',
              payUrl: 'https://example.test/pay',
              expiresAt: new Date(Date.now() + 90000).toISOString(),
            },
          ];
          data = group;
        } else if (u.pathname.endsWith('/cash')) {
          cashes++;
          const body = route.request().postDataJSON();
          group = {
            ...group,
            status: 'CLOSED',
            remaining: 0,
            cashTender: body.tender,
            cashChange: body.tender - 300000,
            invoices: group.invoices.map((r) => ({
              ...r,
              status: 'PAID',
              received: r.total,
              remaining: 0,
            })),
            payments: group.payments.map((t) => ({ ...t, payUrl: null })),
          };
          data = group;
        } else if (u.pathname === base) data = group ? [group] : [];
        else if (u.pathname.startsWith(base + '/')) data = group;
        else if (u.pathname === '/api/pos/invoices')
          data = {
            content: rows,
            page: 0,
            size: 25,
            totalElements: 2,
            totalPages: 1,
            hasNext: false,
          };
        await route.fulfill({ json: data });
      });
      await page.goto(origin);
      await page.getByRole('button', { name: 'Hóa đơn', exact: true }).click();
      await page.getByRole('tab', { name: 'Thanh toán chung', exact: true }).click();
      const create = page.getByRole('button', { name: 'Tạo nhóm thanh toán', exact: true });
      await expect(create).toBeDisabled();
      await page.getByRole('checkbox', { name: 'Chọn hóa đơn 1', exact: true }).check();
      await expect(create).toBeDisabled();
      await page.getByRole('checkbox', { name: 'Chọn hóa đơn 2', exact: true }).check();
      await create.click();
      const detail = page.getByRole('dialog', { name: 'Chi tiết nhóm thanh toán' });
      await expect(detail).toBeVisible();
      await expect(detail.locator('.group-payment-total')).toContainText('300.000đ');
      await detail.getByRole('button', { name: 'Tạo QR chung', exact: true }).click();
      await expect(detail.getByRole('link', { name: 'Mở trang VNPay' })).toBeVisible();
      await detail.getByRole('button', { name: 'Mở lại QR chung', exact: true }).click();
      assert.equal(qrs, 1);
      await detail.getByRole('button', { name: 'Thanh toán tiền mặt', exact: true }).click();
      await detail.getByRole('spinbutton', { name: 'Tiền khách đưa', exact: true }).fill('500000');
      await detail.getByRole('button', { name: 'Xác nhận đã thu tiền mặt', exact: true }).click();
      await expect(detail.locator('.group-payment-total')).toContainText('0đ');
      await expect(detail.getByText('200.000đ', { exact: true }).last()).toBeVisible();
      assert.equal(creates, 1);
      assert.equal(cashes, 1);
      assert.equal(
        await page.evaluate(() => localStorage.getItem('pos-group-payment-request-v1')),
        null,
      );
      await page.screenshot({
        path: require('node:path').join(
          require('node:os').tmpdir(),
          'patch53-group-' + width + '.png',
        ),
        fullPage: true,
      });
      console.log(
        'PASS ' + width + 'px: selection, QR resume, cash/change, persisted request cleanup',
      );
      await page.close();
    }
    const page = await browser.newPage();
    await page.addInitScript(() => localStorage.setItem('accessToken', 'test'));
    let attempts = 0,
      firstKey = '',
      savedGroup = null;
    await page.route(origin + '/api/**', async (route) => {
      const u = new URL(route.request().url());
      let data = [];
      if (u.pathname === '/api/pos/payment-groups' && route.request().method() === 'POST') {
        attempts++;
        const body = route.request().postDataJSON();
        if (attempts === 1) {
          firstKey = body.requestKey;
          savedGroup = {
            id: firstKey,
            status: 'ACTIVE',
            createdAt: '2026-12-01T10:00:00',
            remaining: 300000,
            cashTender: null,
            cashChange: 0,
            payments: [],
            invoices: [1, 2].map((id) => ({
              invoiceId: id,
              tableNumber: 'B0' + id,
              status: 'OPEN',
              total: id * 100000,
              received: 0,
              remaining: id * 100000,
            })),
          };
          await route.abort('failed');
          return;
        }
        assert.equal(body.requestKey, firstKey);
        data = savedGroup;
      } else if (u.pathname === '/api/pos/payment-groups') data = savedGroup ? [savedGroup] : [];
      else if (u.pathname === '/api/pos/invoices')
        data = {
          content: [1, 2].map((id) => ({
            invoiceId: id,
            tableId: id,
            tableNumber: 'B0' + id,
            floor: 'Tầng 1',
            status: 'OPEN',
            openedAt: '2026-12-01T10:00:00',
            paidAt: null,
            totalAmount: id * 100000,
          })),
          totalElements: 2,
          totalPages: 1,
          hasNext: false,
        };
      await route.fulfill({ json: data });
    });
    await page.goto(origin);
    await page.getByRole('button', { name: 'Hóa đơn', exact: true }).click();
    await page.getByRole('tab', { name: 'Thanh toán chung', exact: true }).click();
    for (const id of [1, 2])
      await page.getByRole('checkbox', { name: 'Chọn hóa đơn ' + id, exact: true }).check();
    await page.getByRole('button', { name: 'Tạo nhóm thanh toán', exact: true }).click();
    await expect(
      page.getByRole('button', { name: 'Gửi lại yêu cầu cũ', exact: true }),
    ).toBeVisible();
    assert.ok(await page.evaluate(() => localStorage.getItem('pos-group-payment-request-v1')));
    await expect(
      page.getByRole('button', { name: 'Tạo nhóm thanh toán', exact: true }),
    ).toBeDisabled();
    await page.getByRole('button', { name: 'Gửi lại yêu cầu cũ', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Chi tiết nhóm thanh toán' })).toBeVisible();
    assert.equal(attempts, 2);
    assert.equal(
      await page.evaluate(() => localStorage.getItem('pos-group-payment-request-v1')),
      null,
    );
    console.log('PASS lost response: request survives, new mutation blocked, retry uses same key');
    await page.close();
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
