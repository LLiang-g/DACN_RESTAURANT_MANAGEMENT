const crypto = require('node:crypto'),
  fs = require('node:fs'),
  path = require('node:path');
const { infra } = require('../support/runtime.cjs');
const { test, expect, api, order, itemId, approve, urls, sql } = require('../support/fixture.cjs');
function signed(p, code = '00') {
  const params = {
    vnp_TmnCode: 'E2ETEST1',
    vnp_TxnRef: p.txnRef,
    vnp_Amount: String(p.amount * 100),
    vnp_ResponseCode: code,
    vnp_TransactionStatus: code === '00' ? '00' : '02',
    vnp_TransactionNo: 'E2E-VNP-1',
  };
  const query = new URLSearchParams(
    Object.entries(params).sort(([a], [b]) => a.localeCompare(b)),
  ).toString();
  return (
    query +
    '&vnp_SecureHash=' +
    crypto.createHmac('sha512', 'E2eSignatureTestOnly2026').update(query).digest('hex')
  );
}
async function payment() {
  const o = await order();
  await approve(await itemId(o.invoiceId));
  const p = await api('/api/pos/invoices/' + o.invoiceId + '/payments', {
    method: 'POST',
    data: { provider: 'VNPAY' },
  });
  return { ...p, invoiceId: o.invoiceId };
}
test('[PAY-10] @vnpay UI return success hint waits for signed IPN then updates', async ({
  page,
}) => {
  const p = await payment(),
    q = signed(p);
  await page.goto(urls.api + '/api/payments/vnpay/return?' + q);
  await expect(
    page.getByRole('heading', { name: 'Đang xác nhận thanh toán', exact: true }),
  ).toBeVisible();
  expect(sql('SELECT status FROM payment_transaction')).toBe('PENDING');
  const ipn = await fetch(urls.api + '/api/payments/vnpay/ipn?' + q);
  expect((await ipn.json()).RspCode).toBe('00');
  await expect(
    page.getByRole('heading', { name: 'Thanh toán đã được xác nhận', exact: true }),
  ).toBeVisible({ timeout: 10000 });
  await expect(page.getByRole('link', { name: 'Về thực đơn bàn' })).toHaveAttribute(
    'href',
    '/?table=900002',
  );
  expect((await (await fetch(urls.api + '/api/payments/vnpay/ipn?' + q)).json()).RspCode).toBe(
    '00',
  );
  expect(sql('SELECT COUNT(*) FROM collection_entry')).toBe('1');
});
test('[PAY-10] @vnpay UI cancelled browser return does not falsely fail or settle', async ({
  page,
}) => {
  const p = await payment();
  await page.goto(urls.api + '/api/payments/vnpay/return?' + signed(p, '24'));
  await expect(
    page.getByRole('heading', { name: 'Đang xác nhận thanh toán', exact: true }),
  ).toBeVisible();
  expect(sql('SELECT status FROM payment_transaction')).toBe('PENDING');
  expect(sql('SELECT COUNT(*) FROM collection_entry')).toBe('0');
});
test('[PAY-11] @vnpay invalid checksum cannot expose payment result', async ({ page }) => {
  const p = await payment();
  await page.goto(
    urls.api +
      '/api/payments/vnpay/return?' +
      signed(p).replace(/vnp_SecureHash=.*/, 'vnp_SecureHash=bad'),
  );
  await expect(
    page.getByRole('heading', { name: 'Chưa xác minh được kết quả', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Về thực đơn bàn' })).toHaveCount(0);
  expect(sql('SELECT status FROM payment_transaction')).toBe('PENDING');
});
test('[PAY-11] @vnpay forged and expired result tickets rejected', async ({ page }) => {
  await payment();
  await page.goto(urls.customer + '/payment/result#token=forged.signature');
  await expect(page.getByRole('alert')).toBeVisible();
  const key = Buffer.from(
    JSON.parse(fs.readFileSync(path.join(infra, '.local/state.json'))).E2E_JWT_SECRET,
    'base64',
  );
  const data = Buffer.from(
    JSON.stringify({
      scope: 'customer-payment-result-v1',
      txnRef: sql('SELECT txn_ref FROM payment_transaction'),
      hint: 'RETURNED',
      expiresAt: Math.floor(Date.now() / 1000) - 1,
    }),
  ).toString('base64url');
  const token =
    data +
    '.' +
    crypto
      .createHmac('sha256', key)
      .update('customer-payment-result-v1:' + data)
      .digest('base64url');
  await page.goto(urls.customer + '/payment/result#token=' + token);
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('hết hạn');
  expect(sql('SELECT COUNT(*) FROM collection_entry')).toBe('0');
});
