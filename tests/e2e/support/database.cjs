const fs = require('node:fs'),
  path = require('node:path'),
  { spawnSync } = require('node:child_process');
const { infra, fixture } = require('./runtime.cjs');
const { assertFixture } = require(path.join(infra, 'guard.cjs'));
const assert = require('node:assert/strict');
const docker = process.env.E2E_DOCKER_BIN || 'docker';
function dockerRead(args, input) {
  const r = spawnSync(docker, args, { input, encoding: 'utf8' });
  if (r.error) throw r.error;
  if (r.status !== 0)
    throw new Error('E2E database command failed; inspect isolated container logs');
  return r.stdout.trim();
}
function owned(service) {
  const ids = dockerRead([
    'ps',
    '-q',
    '--filter',
    'label=com.docker.compose.project=restaurant-e2e',
    '--filter',
    'label=com.docker.compose.service=' + service,
  ])
    .split(/\s+/)
    .filter(Boolean);
  assert.equal(ids.length, 1, 'Expected one E2E ' + service);
  const [c] = JSON.parse(dockerRead(['inspect', ids[0]]));
  assert.equal(c.Config.Labels['com.restaurant.test-scope'], 'e2e-v1');
  assert(c.State.Running);
  return c;
}
function sql(query) {
  const backend = owned('backend');
  assert(
    backend.Config.Env.some((v) =>
      v.startsWith('SPRING_DATASOURCE_URL=jdbc:mysql://db:3306/restaurant_e2e?'),
    ),
  );
  const db = owned('db');
  const state = JSON.parse(fs.readFileSync(path.join(infra, '.local/state.json')));
  return dockerRead(
    [
      'exec',
      '-i',
      '-e',
      'MYSQL_PWD=' + state.E2E_DB_ROOT_PASSWORD,
      db.Id,
      'mysql',
      '-uroot',
      '--database=restaurant_e2e',
      '--batch',
      '--skip-column-names',
    ],
    query,
  );
}
async function reset() {
  const unique = Number(
    sql(
      "SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema='restaurant_e2e' AND table_name='staff_account' AND column_name='username' AND non_unique=0",
    ),
  );
  assert(unique > 0, 'Apply infra schema-base.sql from patch 42 and reset the E2E stack first');
  assert.equal(
    sql('SELECT name FROM category WHERE id=900001'),
    fixture.marker,
    'Refusing reset: missing E2E dataset marker',
  );
  const names = sql('SHOW TABLES;').split(/\s+/).filter(Boolean);
  assert(names.includes('invoice') && names.includes('collection_entry'));
  assert(names.every((n) => /^[a-z_]+$/.test(n)));
  sql(
    'SET FOREIGN_KEY_CHECKS=0;' +
      names.map((n) => 'TRUNCATE TABLE `' + n + '`;').join('') +
      'SET FOREIGN_KEY_CHECKS=1;' +
      fs.readFileSync(path.join(infra, 'seed.sql'), 'utf8'),
  );
  const start = Date.now();
  const dynamic = [
    'invoice',
    'customer_order',
    'order_item',
    'order_combo',
    'payment_transaction',
    'collection_entry',
    'collection_case',
    'call_staff_request',
    'activity_log',
    'customer_order_submission',
  ].filter((n) => names.includes(n));
  sql(dynamic.map((n) => 'ALTER TABLE `' + n + '` AUTO_INCREMENT=' + start + ';').join(''));
  assert.equal(sql('SELECT COUNT(*) FROM invoice;'), '0');
  assert.equal(sql('SELECT COUNT(*) FROM collection_entry;'), '0');
  await assertFixture();
}
module.exports = { sql, reset, owned };
