const { chromium, expect } = require(
  require('node:path').join(process.cwd(), 'frontend/admin/node_modules/@playwright/test'),
);
const assert = require('node:assert/strict');
const origin = process.env.POS_TEST_URL || 'http://127.0.0.1:15275';
(async () => {
  const b = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const width of [1440, 390]) {
      const p = await b.newPage({ viewport: { width, height: 844 } });
      await p.addInitScript(() => localStorage.setItem('accessToken', 'test'));
      let release;
      const gate = new Promise((r) => (release = r));
      let posts = 0;
      let group = {
        id: 'active-group',
        status: 'ACTIVE',
        createdAt: '2026-12-02T10:00:00',
        remaining: 200000,
        cashTender: null,
        cashChange: 0,
        payments: [],
        invoices: Array.from({ length: 20 }, (_, i) => ({
          invoiceId: i + 1,
          tableNumber: 'B' + (i + 1),
          status: 'OPEN',
          total: 10000,
          received: 0,
          remaining: 10000,
        })),
      };
      await p.route(origin + '/api/**', async (r) => {
        const u = new URL(r.request().url());
        let data = [];
        if (u.pathname === '/api/pos/payment-groups')
          data = [
            group,
            { ...group, id: 'closed', status: 'CLOSED', remaining: 0 },
            { ...group, id: 'cancelled', status: 'CANCELLED' },
            { ...group, id: 'zero', remaining: 0 },
          ];
        else if (u.pathname.endsWith('/cash')) {
          posts++;
          await gate;
          group = {
            ...group,
            status: 'CLOSED',
            remaining: 0,
            cashTender: 250000,
            cashChange: 50000,
          };
          data = group;
        } else if (u.pathname === '/api/pos/payment-groups/active-group') data = group;
        else if (u.pathname === '/api/pos/invoices')
          data = { content: [], totalPages: 1, totalElements: 0, hasNext: false };
        await r.fulfill({ json: data });
      });
      await p.goto(origin);
      await p.getByRole('button', { name: 'Hóa đơn', exact: true }).click();
      await p.getByRole('tab', { name: 'Thanh toán chung', exact: true }).click();
      const list = p.getByRole('region', { name: 'Nhóm đang thu', exact: true });
      await expect(list.locator('.group-payment-list button')).toHaveCount(1);
      await expect(list).toContainText('1 nhóm');
      await list.getByRole('button', { name: 'Thu gọn', exact: true }).click();
      await expect(list.locator('.group-payment-list')).toBeHidden();
      await expect(list).toContainText('1 nhóm');
      await list.getByRole('button', { name: 'Mở rộng', exact: true }).click();
      await expect(list.locator('.group-payment-list')).toBeVisible();
      await list.locator('.group-payment-list button').click();
      const d = p.getByRole('dialog', { name: 'Chi tiết nhóm thanh toán', exact: true });
      await expect(d).toBeVisible();
      await expect(
        d.getByRole('button', { name: 'Đóng nhóm thanh toán', exact: true }),
      ).toBeFocused();
      assert.equal(await p.evaluate(() => document.body.style.overflow), 'hidden');
      await d.locator('.group-payment-dialog-body').evaluate((e) => (e.scrollTop = e.scrollHeight));
      await expect(d.locator('.group-payment-dialog-footer')).toBeInViewport();
      await expect(
        d.getByRole('button', { name: 'Thanh toán tiền mặt', exact: true }),
      ).toBeInViewport();
      assert.equal(await d.evaluate((e) => e.scrollWidth > e.clientWidth), false);
      await p.keyboard.press('Escape');
      await expect(d).toHaveCount(0);
      assert.notEqual(await p.evaluate(() => document.body.style.overflow), 'hidden');
      await expect(list.locator('.group-payment-list button')).toBeFocused();
      await list.locator('.group-payment-list button').click();
      await d.getByRole('button', { name: 'Thanh toán tiền mặt', exact: true }).click();
      await d.getByRole('spinbutton', { name: 'Tiền khách đưa', exact: true }).fill('250000');
      await p.screenshot({
        path: require('node:path').join(
          require('node:os').tmpdir(),
          'group-dialog-' + width + '.png',
        ),
      });
      await d.getByRole('button', { name: 'Xác nhận đã thu tiền mặt', exact: true }).click();
      await expect(
        d.getByRole('button', { name: 'Đóng nhóm thanh toán', exact: true }),
      ).toBeDisabled();
      await p.keyboard.press('Escape');
      await expect(d).toBeVisible();
      assert.equal(posts, 1);
      release();
      await expect(d).toContainText('Đã thu đủ');
      await expect(list.locator('.group-payment-list button')).toHaveCount(0);
      await d.getByRole('button', { name: 'Đóng', exact: true }).click();
      await expect(d).toHaveCount(0);
      console.log(
        'PASS ' +
          width +
          'px: active-only tiles, dialog focus/Escape, fixed footer, long list and closing lock during cash submission',
      );
      await p.close();
    }
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
