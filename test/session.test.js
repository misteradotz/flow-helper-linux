'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { planUserData, migrateUserData, STABLE_DIR_NAME } = require('../src/userdata');
const { persistentDetails, PERSIST_SECONDS } = require('../src/session-persist');
const { partitionFor } = require('../src/accounts');

function tmpAppData() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'flow-helper-test-'));
}
function writeAccounts(dir, ids, partitions) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'accounts.json'),
    JSON.stringify(ids.map(id => ({ id, name: id }))));
  for (const p of partitions || []) {
    fs.mkdirSync(path.join(dir, 'Partitions', p), { recursive: true });
  }
}

test('folder data dipaku flow-helper, migrasi folder lama tanpa menimpa', () => {
  const appData = tmpAppData();
  writeAccounts(path.join(appData, 'Flow Helper'), ['a1'], ['flow-a1']);
  const plan = migrateUserData(appData);
  assert.equal(plan.dir, path.join(appData, STABLE_DIR_NAME));
  assert.equal(plan.migrateFrom, path.join(appData, 'Flow Helper'));
  assert.ok(fs.existsSync(path.join(plan.dir, 'accounts.json')));
  assert.ok(fs.existsSync(path.join(plan.dir, 'Partitions', 'flow-a1')));
  // folder lama tidak dihapus
  assert.ok(fs.existsSync(path.join(appData, 'Flow Helper', 'accounts.json')));
});

test('data folder tetap yang lebih baik tidak ditimpa migrasi', () => {
  const appData = tmpAppData();
  writeAccounts(path.join(appData, 'flow-helper'), ['a1', 'a2'], ['flow-a1', 'flow-a2']);
  writeAccounts(path.join(appData, 'Flow Helper'), ['lama'], []);
  const plan = planUserData(appData);
  assert.equal(plan.migrateFrom, null);
});

test('partition tab per akun persisten dan terpisah', () => {
  assert.equal(partitionFor({ id: 'abc-123' }), 'persist:flow-abc-123');
  assert.notEqual(partitionFor({ id: 'a' }), partitionFor({ id: 'b' }));
});

test('cookie sesi jadi persisten 1 tahun, cookie persisten dibiarkan', () => {
  const now = 1800000000;
  const details = persistentDetails({
    name: 'SID', value: 'rahasia', domain: '.google.com', path: '/',
    secure: true, httpOnly: true, session: true
  }, now);
  assert.ok(details);
  assert.equal(details.expirationDate, now + PERSIST_SECONDS);
  assert.equal(persistentDetails({
    name: 'SID', value: 'x', domain: '.google.com', path: '/',
    session: false, expirationDate: now + 1000
  }, now), null);
});
