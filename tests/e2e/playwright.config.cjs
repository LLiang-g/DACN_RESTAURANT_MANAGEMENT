const path = require('node:path');
const { pw } = require('./support/runtime.cjs');
module.exports = pw.defineConfig({
  testDir: path.join(__dirname, 'specs'),
  timeout: 60000,
  expect: { timeout: 10000 },
  workers: 1,
  fullyParallel: false,
  retries: 0,
  forbidOnly: !!process.env.CI,
  outputDir: path.join(__dirname, '.local/artifacts', process.env.E2E_RUN_LABEL || 'test'),
  reporter: [['list'], [path.join(__dirname, 'support/reporter.cjs')]],
  use: {
    headless: true,
    timezoneId: 'Asia/Ho_Chi_Minh',
    locale: 'vi-VN',
    viewport: { width: 1440, height: 1000 },
    actionTimeout: 10000,
    navigationTimeout: 15000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: process.env.E2E_BROWSER_CHANNEL
      ? { channel: process.env.E2E_BROWSER_CHANNEL }
      : {},
  },
});
