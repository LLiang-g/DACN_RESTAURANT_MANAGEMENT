const fs = require('node:fs'),
  path = require('node:path');
module.exports = class Reporter {
  onBegin() {
    this.rows = [];
  }
  onTestEnd(test, result) {
    this.rows.push({
      title: test.titlePath().slice(1).join(' / '),
      caseIds: [
        ...new Set(test.title.match(/(?:AUTH|ADMIN|CUSTOMER|POS|KDS|PAY|CONCURRENT)-\d{2}/g) ?? []),
      ],
      status: result.status,
      durationMs: result.duration,
      error: result.error?.message?.slice(0, 3000),
    });
  }
  onEnd(result) {
    const dir = path.resolve(__dirname, '../.local');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'summary-' + (process.env.E2E_RUN_LABEL || 'test') + '.json'),
      JSON.stringify(
        { date: new Date().toISOString(), status: result.status, tests: this.rows },
        null,
        2,
      ),
    );
  }
};
