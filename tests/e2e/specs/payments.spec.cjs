const crypto = require('node:crypto'),
  fs = require('node:fs'),
  path = require('node:path');
const { infra } = require('../support/runtime.cjs');
const {
  test,
  expect,
  api,
  response,
  order,
  itemId,
  approve,
  receive,
  sql,
} = require('../support/fixture.cjs');
async function prepared() {
  const o = await order();
  await approve(await itemId(o.invoiceId));
  return o;
}
async function payment(id) {
  return api('/api/pos/invoices/' + id + '/payments', {
    method: 'POST',
    data: { provider: 'MOCK' },
  });
}
async function webhook(p, overrides = {}) {
  const secret = JSON.parse(fs.readFileSync(path.join(infra, '.local/state.json'))).E2E_MOCK_SECRET;
  return response('/api/payments/mock/webhook', {
    role: null,
    method: 'POST',
    headers: { 'X-Webhook-Secret': secret },
    data: {
      txnRef: p.txnRef,
      amount: p.amount,
      success: true,
      providerTxnNo: 'E2E-BANK-1',
      ...overrides,
    },
  });
}
test('[PAY-01] API cash change and paid state', async () => {
  const o = await prepared();
  const c = await receive(o.invoiceId, { amount: 50000 });
  expect(c.status).toBe('PAID');
  expect(c.received).toBe(20000);
  expect(c.entries[0].changeDue).toBe(30000);
  expect(sql('SELECT COUNT(*) FROM collection_entry')).toBe('1');
});
test('[PAY-02] API partial cash then remainder', async () => {
  const o = await prepared();
  const first = await receive(o.invoiceId, { amount: 7000 });
  expect(first.status).toBe('OPEN');
  expect(first.remaining).toBe(13000);
  const last = await receive(o.invoiceId, { amount: 13000 });
  expect(last.status).toBe('PAID');
  expect(last.received).toBe(20000);
});
for (const override of [{ amount: 0 }, { amount: -1 }, { confirmed: false }])
  test('[PAY-03] API invalid collection ' + JSON.stringify(override), async () => {
    const o = await prepared();
    const r = await response('/api/pos/invoices/' + o.invoiceId + '/collection', {
      method: 'POST',
      data: {
        requestKey: crypto.randomUUID(),
        source: 'CASH',
        amount: 20000,
        note: 'E2E cash',
        confirmed: true,
        ...override,
      },
    });
    expect(r.status).toBe(400);
    expect(sql('SELECT COUNT(*) FROM collection_entry')).toBe('0');
  });
test('[PAY-03] API identical collection retry vs conflicting requestKey', async () => {
  const o = await prepared(),
    key = crypto.randomUUID();
  const first = await receive(o.invoiceId, { requestKey: key, amount: 10000 });
  const retry = await receive(o.invoiceId, { requestKey: key, amount: 10000 });
  expect(retry.received).toBe(first.received);
  expect(retry.entries.map((e) => e.id)).toEqual(first.entries.map((e) => e.id));
  const r = await response('/api/pos/invoices/' + o.invoiceId + '/collection', {
    method: 'POST',
    data: {
      requestKey: key,
      source: 'CASH',
      amount: 9000,
      note: 'E2E cash received',
      confirmed: true,
    },
  });
  expect(r.status).toBe(409);
  expect(sql('SELECT COUNT(*) FROM collection_entry')).toBe('1');
});
for (const discard of [false, true])
  test('[PAY-04] API bank evidence ' + (discard ? 'discard' : 'verify'), async () => {
    const o = await prepared();
    const evidence = await receive(o.invoiceId, {
      source: 'BANK',
      reference: 'BANK-E2E-REF',
      bankVerified: false,
    });
    expect(evidence.received).toBe(0);
    expect(evidence.status).toBe('OPEN');
    const result = await api(
      '/api/pos/invoices/' + o.invoiceId + '/collection/' + evidence.entries[0].id + '/verify',
      { method: 'POST', data: { bankVerified: !discard, discard } },
    );
    expect(result.status).toBe(discard ? 'OPEN' : 'PAID');
    expect(result.entries[0].status).toBe(discard ? 'VOID' : 'VERIFIED');
  });
test('[PAY-05] API MOCK resumes and repeated callback settles once', async () => {
  const o = await prepared();
  const p = await payment(o.invoiceId);
  expect((await payment(o.invoiceId)).txnRef).toBe(p.txnRef);
  expect((await webhook(p)).status).toBe(200);
  expect((await webhook(p)).status).toBe(200);
  const c = await api('/api/pos/invoices/' + o.invoiceId + '/collection');
  expect(c.status).toBe('PAID');
  expect(c.received).toBe(20000);
  expect(c.entries).toHaveLength(1);
});
test('[PAY-06] API invalid secret, amount and unknown ref cannot settle', async () => {
  const o = await prepared(),
    p = await payment(o.invoiceId);
  expect(
    (
      await response('/api/payments/mock/webhook', {
        role: null,
        method: 'POST',
        headers: { 'X-Webhook-Secret': 'wrong' },
        data: { txnRef: p.txnRef, amount: p.amount, success: true },
      })
    ).status,
  ).toBe(401);
  expect([400, 409]).toContain((await webhook(p, { amount: 1 })).status);
  expect((await webhook(p, { txnRef: 'missing' })).status).toBe(404);
  expect((await api('/api/pos/invoices/' + o.invoiceId + '/collection')).received).toBe(0);
});
test('[PAY-07] API expired MOCK replacement and retry', async () => {
  const o = await prepared(),
    p = await payment(o.invoiceId);
  sql(
    "UPDATE payment_transaction SET expires_at=DATE_SUB(NOW(),INTERVAL 1 MINUTE),status='EXPIRED' WHERE invoice_id=" +
      o.invoiceId,
  );
  const next = await api('/api/pos/invoices/' + o.invoiceId + '/payments/replace', {
    method: 'POST',
    data: { previousRef: p.txnRef },
  });
  expect(next.txnRef).not.toBe(p.txnRef);
  expect(
    (
      await api('/api/pos/invoices/' + o.invoiceId + '/payments/replace', {
        method: 'POST',
        data: { previousRef: p.txnRef },
      })
    ).txnRef,
  ).toBe(next.txnRef);
});
test('[PAY-08] API cash fallback then late callback creates excess case', async () => {
  const o = await prepared(),
    p = await payment(o.invoiceId);
  await receive(o.invoiceId);
  expect((await webhook(p)).status).toBe(200);
  const c = await api('/api/pos/invoices/' + o.invoiceId + '/collection');
  expect(c.status).toBe('PAID');
  expect(c.received).toBe(40000);
  expect(c.excess).toBe(20000);
  expect(c.cases.some((x) => x.status === 'REQUIRED')).toBe(true);
});
test('[PAY-09] API admin completes real-world refund record, POS cannot', async () => {
  const o = await prepared(),
    p = await payment(o.invoiceId);
  await receive(o.invoiceId);
  await webhook(p);
  const c = (await api('/api/pos/invoices/' + o.invoiceId + '/collection')).cases[0];
  expect(
    (await response('/api/pos/collection-cases/' + c.id + '/start', { method: 'POST', data: {} }))
      .status,
  ).toBe(403);
  await api('/api/pos/collection-cases/' + c.id + '/start', {
    role: 'admin',
    method: 'POST',
    data: {},
  });
  const result = await api('/api/pos/collection-cases/' + c.id + '/complete', {
    role: 'admin',
    method: 'POST',
    data: { reference: 'E2E-REFUND-1', note: 'E2E refund confirmed', confirmed: true },
  });
  expect(result.status).toBe('COMPLETED');
});
