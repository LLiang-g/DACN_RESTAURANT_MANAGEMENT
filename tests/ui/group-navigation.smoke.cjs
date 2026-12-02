const { chromium, expect } = require(
  require('node:path').join(process.cwd(), 'frontend/admin/node_modules/@playwright/test'),
);
const origin = process.env.POS_TEST_URL || 'http://127.0.0.1:15275';
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const width of [1440, 390]) {
      const p = await browser.newPage({ viewport: { width, height: 1000 } });
      await p.addInitScript(() => localStorage.setItem('accessToken', 'test'));
      let state = 'ACTIVE';
      const id = 'a1f2760b-ab42-4a04-aa68-38c27d30dfc2';
      const tables = () =>
        [1, 2].map((n) => ({
          tableId: n,
          tableNumber: 'B0' + n,
          floor: 'Tầng ' + n,
          status: 'SERVING',
          invoiceId: n,
          invoiceStatus: state === 'CLOSED' ? 'PAID' : 'OPEN',
          paidElapsedSeconds: 10,
        }));
      const group = () => ({
        id,
        status: state,
        createdAt: '2026-12-02T10:00:00',
        remaining: state === 'CLOSED' ? 0 : 300000,
        cashTender: null,
        cashChange: 0,
        payments: [],
        invoices: tables().map((t) => ({
          invoiceId: t.invoiceId,
          tableNumber: t.tableNumber,
          status: t.invoiceStatus,
          total: t.invoiceId * 100000,
          received: state === 'CLOSED' ? t.invoiceId * 100000 : 0,
          remaining: state === 'CLOSED' ? 0 : t.invoiceId * 100000,
        })),
      });
      await p.route(origin + '/api/**', async (r) => {
        const u = new URL(r.request().url());
        let data = [];
        if (u.pathname === '/api/pos/tables') data = tables();
        else if (u.pathname === '/api/pos/payment-groups') data = [group()];
        else if (u.pathname.endsWith('/cancel')) {
          state = 'CANCELLED';
          data = group();
        } else if (u.pathname.startsWith('/api/pos/payment-groups/')) data = group();
        else if (u.pathname === '/api/pos/invoices')
          data = {
            content: tables().map((t) => ({
              ...t,
              status: t.invoiceStatus,
              openedAt: '2026-12-02T10:00:00',
              totalAmount: t.invoiceId * 100000,
            })),
            totalPages: 1,
            totalElements: 2,
            hasNext: false,
          };
        else if (u.pathname === '/api/pos/invoices/1' || u.pathname.endsWith('/1/collection')) {
          const collection = {
            invoiceId: 1,
            status: 'OPEN',
            total: 100000,
            received: 0,
            remaining: 100000,
            excess: 0,
            entries: [],
            cases: [],
            activeGroupId: state === 'ACTIVE' ? id : null,
          };
          data = u.pathname.endsWith('/collection')
            ? collection
            : {
                invoiceId: 1,
                tableId: 1,
                tableNumber: 'B01',
                floor: 'Tầng 1',
                status: 'OPEN',
                items: [],
                combos: [],
                totalAmount: 100000,
                paymentMethod: null,
                amountReceived: null,
                changeAmount: null,
                paidAmount: null,
                bankTransactionRef: null,
                paidAt: null,
                collection,
              };
        }
        await r.fulfill({ json: data });
      });
      await p.goto(origin);
      await expect(p.locator('.pos-table-group-badge')).toHaveCount(2);
      await expect(p.locator('.pos-table-group-badge').first()).toHaveCSS(
        'color',
        'rgb(33, 70, 56)',
      );
      await expect(p.locator('.pos-table-group-badge').first()).toHaveText(
        'Thanh toán chung: B01 (Tầng 1) + B02 (Tầng 2)',
      );
      await p.getByRole('button', { name: /^Bàn B01,/ }).click();
      const dialog = p.getByRole('dialog');
      await expect(dialog.locator('.invoice-dialog__group')).toContainText(
        'B01 (Tầng 1) + B02 (Tầng 2)',
      );
      await dialog.getByRole('button', { name: 'Mở nhóm thanh toán', exact: true }).click();
      await expect(p.getByRole('tab', { name: 'Thanh toán chung', exact: true })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(p.getByRole('dialog', { name: 'Chi tiết nhóm thanh toán' })).toBeVisible();
      await p.keyboard.press('Escape');
      await expect(p.getByRole('dialog', { name: 'Chi tiết nhóm thanh toán' })).toHaveCount(0);
      await p.getByRole('tab', { name: 'Danh sách hóa đơn', exact: true }).click();
      await expect(
        p.getByRole('button', { name: 'Tạo nhóm thanh toán', exact: true }),
      ).toBeHidden();
      await expect(p.getByRole('checkbox', { name: 'Chọn hóa đơn 1' })).toHaveCount(0);
      await p.getByRole('button', { name: 'Xem #1', exact: true }).click();
      await p
        .getByRole('dialog')
        .getByRole('button', { name: 'Mở nhóm thanh toán', exact: true })
        .click();
      await expect(p.getByRole('tab', { name: 'Thanh toán chung', exact: true })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      p.once('dialog', (d) => d.accept());
      await p.getByRole('button', { name: 'Ngừng nhóm, thanh toán riêng', exact: true }).click();
      await p.getByRole('button', { name: 'Đóng nhóm thanh toán', exact: true }).click();
      await p.getByRole('button', { name: 'Sơ đồ bàn', exact: true }).click();
      await expect(p.locator('.pos-table-group-badge')).toHaveCount(0);
      for (const tab of ['Duyệt đơn', 'Gọi nhân viên', 'Sơ đồ bàn']) {
        await p.getByRole('button', { name: tab, exact: true }).click();
        await p.getByRole('button', { name: 'Hóa đơn', exact: true }).click();
        await expect(
          p.getByRole('tab', { name: 'Danh sách hóa đơn', exact: true }),
        ).toHaveAttribute('aria-selected', 'true');
        await expect(p.getByRole('dialog', { name: 'Chi tiết nhóm thanh toán' })).toHaveCount(0);
      }
      await p.getByRole('button', { name: 'Sơ đồ bàn', exact: true }).click();
      state = 'CLOSED';
      await p.getByRole('button', { name: 'Làm mới dữ liệu', exact: true }).click();
      await expect(p.locator('.pos-table-group-badge')).toHaveCount(2);
      await expect(p.locator('.pos-table-group-badge').first()).toContainText(
        'Đã thanh toán chung:',
      );
      await p.getByRole('button', { name: /^Bàn B01,/ }).click();
      await p
        .getByRole('dialog')
        .getByRole('button', { name: 'Mở nhóm thanh toán', exact: true })
        .click();
      await expect(p.getByRole('dialog', { name: 'Chi tiết nhóm thanh toán' })).toBeVisible();
      await p.getByRole('button', { name: 'Đóng nhóm thanh toán', exact: true }).click();
      await p.getByRole('button', { name: 'Sơ đồ bàn', exact: true }).click();
      await p.getByRole('button', { name: 'Hóa đơn', exact: true }).click();
      await expect(p.getByRole('tab', { name: 'Danh sách hóa đơn', exact: true })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(p.getByRole('dialog', { name: 'Chi tiết nhóm thanh toán' })).toHaveCount(0);

      await p.screenshot({
        path: require('node:path').join(
          require('node:os').tmpdir(),
          'group-tables-' + width + '.png',
        ),
        fullPage: true,
      });
      console.log(
        'PASS ' +
          width +
          'px: nested tabs, grouped table/invoice notice, deep link, repeated opening, cancelled and paid groups',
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
