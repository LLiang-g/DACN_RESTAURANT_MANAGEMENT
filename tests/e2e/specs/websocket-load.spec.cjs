const fs = require('node:fs');
const path = require('node:path');
const {
  test,
  expect,
  customer,
  addFood,
  sendCart,
  login,
  pending,
  itemId,
  sql,
} = require('../support/fixture.cjs');

test('50 simultaneous table WebSocket subscriptions receive approval', async ({
  page,
  context,
}) => {
  test.setTimeout(90_000);
  await customer(page);
  await addFood(page);
  await sendCart(page);
  await page.getByRole('button', { name: 'Theo dõi đơn' }).click();
  const id = await itemId(Number(sql("SELECT id FROM invoice WHERE status='OPEN'")));
  const pos = await context.newPage();
  await login(pos);
  await pending(pos);
  const approve = pos.getByRole('button', { name: '✓ Duyệt', exact: true });
  await expect(approve).toBeVisible();
  await page.evaluate(() => {
    window.loadSockets = Array.from({ length: 50 }, (_, index) => {
      const socket = new WebSocket('ws://' + location.host + '/ws/websocket');
      const session = { socket, subscribed: false, events: [] };
      socket.onopen = () => socket.send('CONNECT\naccept-version:1.2\nheart-beat:0,0\n\n\0');
      socket.onmessage = ({ data }) => {
        if (data.startsWith('CONNECTED')) {
          socket.send('SUBSCRIBE\nid:load-' + index + '\ndestination:/topic/table/900002\n\n\0');
          session.subscribed = true;
        } else if (data.startsWith('MESSAGE')) {
          const body = data.split('\n\n')[1]?.split('\0')[0];
          if (body) session.events.push({ payload: JSON.parse(body), time: Date.now() });
        }
      };
      return session;
    });
  });
  try {
    const connected = () =>
      page.evaluate(
        () =>
          window.loadSockets.filter((s) => s.subscribed && s.socket.readyState === WebSocket.OPEN)
            .length,
      );
    await expect.poll(connected, { timeout: 15_000 }).toBe(50);
    await new Promise((resolve) => setTimeout(resolve, 30_000));
    const connectionsBeforeApproval = await connected();
    const started = Date.now();
    await approve.click();
    await expect(page.locator('.customer-invoice-page')).toContainText('Đã duyệt, chờ bếp', {
      timeout: 10_000,
    });
    const uiObservedMs = Date.now() - started;
    const deliveryTimes = () =>
      page.evaluate(
        ({ id, started }) =>
          window.loadSockets.flatMap((s) => {
            const event = s.events.find(
              (e) =>
                e.time >= started &&
                e.payload.orderItemId === id &&
                e.payload.status === 'CONFIRMED',
            );
            return event ? [event.time - started] : [];
          }),
        { id, started },
      );
    await expect.poll(async () => (await deliveryTimes()).length, { timeout: 10_000 }).toBe(50);
    const times = (await deliveryTimes()).sort((a, b) => a - b);
    const percentile = (p) => times[Math.ceil(p * times.length) - 1];
    const result = {
      protocol: 'STOMP 1.2, native WebSocket on the SockJS endpoint',
      trigger: 'Elapsed from initiating the POS approve click',
      holdSeconds: 30,
      connectionsBeforeApproval,
      connectionsAfterApproval: await connected(),
      eventRecipients: times.length,
      p50Ms: percentile(0.5),
      p95Ms: percentile(0.95),
      p99Ms: percentile(0.99),
      uiObservedMs,
    };
    fs.writeFileSync(
      path.join(__dirname, '../.local/websocket-load.json'),
      JSON.stringify(result, null, 2),
    );
    console.log(JSON.stringify(result));
    expect(connectionsBeforeApproval).toBe(50);
    expect(result.connectionsAfterApproval).toBe(50);
    expect(uiObservedMs).toBeLessThan(1000);
  } finally {
    await page.evaluate(() => window.loadSockets.forEach(({ socket }) => socket.close()));
  }
});
