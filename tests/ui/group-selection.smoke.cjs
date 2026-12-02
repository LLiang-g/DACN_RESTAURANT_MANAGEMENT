const { chromium, expect } = require(
  require('node:path').join(process.cwd(), 'frontend/admin/node_modules/@playwright/test'),
);
const assert = require('node:assert/strict');
const origin = process.env.POS_TEST_URL || 'http://127.0.0.1:15275';
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const width of [1440, 390]) {
      const p = await browser.newPage({ viewport: { width, height: 900 } });
      await p.addInitScript(() => localStorage.setItem('accessToken', 'test'));
      let created = null,
        posts = 0,
        release;
      const gate = new Promise((r) => (release = r));
      const row = (id) => ({
        invoiceId: id,
        tableId: id,
        tableNumber: 'B' + id,
        floor: 'Tầng 1',
        status: 'OPEN',
        openedAt: '2026-12-02T10:00:00',
        paidAt: null,
        totalAmount: 1000000,
      });
      await p.route(origin + '/api/**', async (r) => {
        const u = new URL(r.request().url());
        let data = [];
        if (u.pathname === '/api/pos/invoices') {
          const page = Number(u.searchParams.get('page'));
          data = {
            content: page === 0 ? Array.from({ length: 25 }, (_, i) => row(i + 1)) : [row(26)],
            totalPages: 2,
            totalElements: 26,
            hasNext: page === 0,
          };
        } else if (u.pathname.match(/invoices\/\d+\/collection$/)) {
          const id = Number(u.pathname.split('/').at(-2));
          data = { remaining: id * 1000 };
        } else if (u.pathname === '/api/pos/payment-groups' && r.request().method() === 'POST') {
          posts++;
          assert.deepEqual(r.request().postDataJSON().invoiceIds, [25, 26]);
          await gate;
          created = {
            id: 'selection-test',
            status: 'ACTIVE',
            createdAt: '2026-12-02T10:00:00',
            remaining: 51000,
            cashTender: null,
            cashChange: 0,
            payments: [],
            invoices: [25, 26].map((id) => ({
              ...row(id),
              total: 1000000,
              received: 1000000 - id * 1000,
              remaining: id * 1000,
            })),
          };
          data = created;
        } else if (u.pathname === '/api/pos/payment-groups') data = created ? [created] : [];
        else if (u.pathname.startsWith('/api/pos/payment-groups/')) data = created;
        await r.fulfill({ json: data });
      });
      await p.goto(origin);
      await p.getByRole('button', { name: 'Hóa đơn', exact: true }).click();
      await p.getByRole('tab', { name: 'Thanh toán chung', exact: true }).click();
      const bar = p.getByRole('region', { name: 'Thao tác hóa đơn đã chọn', exact: true });
      await expect(bar).toHaveCount(0);
      await p.getByRole('checkbox', { name: 'Chọn hóa đơn 25', exact: true }).check();
      await expect(bar).toBeInViewport();
      await expect(
        bar.getByRole('button', { name: 'Tạo nhóm thanh toán', exact: true }),
      ).toBeDisabled();
      await expect(bar).toContainText('25.000đ');
      await p.getByRole('button', { name: 'Trang sau', exact: true }).click();
      await p.getByRole('checkbox', { name: 'Chọn hóa đơn 26', exact: true }).check();
      await expect(bar).toBeInViewport();
      await expect(bar).toContainText('Đã chọn 2 hóa đơn');
      await expect(bar).toContainText('51.000đ');
      await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await expect(bar).toBeInViewport();
      const bottom = await p.locator('.invoice-history-pagination').boundingBox(),
        barBox = await bar.boundingBox();
      assert.ok(bottom.y + bottom.height <= barBox.y);
      await bar.getByRole('button', { name: 'Bỏ chọn', exact: true }).click();
      await expect(bar).toHaveCount(0);
      await expect(
        p.getByRole('checkbox', { name: 'Chọn hóa đơn 26', exact: true }),
      ).not.toBeChecked();
      await p.getByRole('button', { name: 'Trang trước', exact: true }).click();
      await expect(
        p.getByRole('checkbox', { name: 'Chọn hóa đơn 25', exact: true }),
      ).not.toBeChecked();
      await p.getByRole('checkbox', { name: 'Chọn hóa đơn 25', exact: true }).check();
      await p.getByRole('button', { name: 'Trang sau', exact: true }).click();
      await p.getByRole('checkbox', { name: 'Chọn hóa đơn 26', exact: true }).check();
      await bar.getByRole('button', { name: 'Tạo nhóm thanh toán', exact: true }).click();
      await expect(bar.getByRole('button', { name: 'Đang xử lý…', exact: true })).toBeDisabled();
      await expect(bar.getByRole('button', { name: 'Bỏ chọn', exact: true })).toBeDisabled();
      await expect.poll(() => posts).toBe(1);
      release();
      await expect(bar).toHaveCount(0);
      await expect(
        p.getByRole('dialog', { name: 'Chi tiết nhóm thanh toán', exact: true }),
      ).toBeInViewport();
      console.log(
        'PASS ' +
          width +
          'px: bottom action bar, live remaining total, cross-page selection, clear, single create and opening group',
      );
      await p.close();
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
