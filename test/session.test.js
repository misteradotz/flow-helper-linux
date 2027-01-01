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

test('akun lama dipulihkan walau folder tetap sudah berisi akun bawaan', () => {
  const appData = tmpAppData();
  // Keadaan sesudah update gagal migrasi: folder tetap berisi "Akun 1"
  // bawaan, daftar akun asli masih di folder lama.
  const stable = path.join(appData, 'flow-helper');
  fs.mkdirSync(stable, { recursive: true });
  fs.writeFileSync(path.join(stable, 'accounts.json'), JSON.stringify([
    { id: 'akunbaru', name: 'Akun 1', mode: 'flow', email: '', limit: 0, pro: false }
  ]));
  fs.writeFileSync(path.join(stable, 'settings.json'),
    JSON.stringify({ activeId: 'akunbaru', openTabIds: ['akunbaru'] }));
  const legacy = path.join(appData, 'Flow Helper');
  writeAccounts(legacy, ['lama1', 'lama2'], ['flow-lama1', 'flow-lama2']);
  fs.writeFileSync(path.join(legacy, 'settings.json'),
    JSON.stringify({ activeId: 'lama2', openTabIds: ['lama1', 'lama2'] }));

  const plan = migrateUserData(appData);
  assert.deepEqual(plan.recovered.sort(), ['lama1', 'lama2']);
  const accounts = JSON.parse(fs.readFileSync(path.join(stable, 'accounts.json'), 'utf8'));
  assert.deepEqual(accounts.map(a => a.id), ['lama1', 'lama2']);
  assert.ok(fs.existsSync(path.join(stable, 'Partitions', 'flow-lama1')));
  const settings = JSON.parse(fs.readFileSync(path.join(stable, 'settings.json'), 'utf8'));
  assert.equal(settings.activeId, 'lama2');
});

test('akun lama digabung tanpa membuang akun folder tetap, hapus tidak hidup lagi', () => {
  const appData = tmpAppData();
  writeAccounts(path.join(appData, 'flow-helper'), ['tetap1'], ['flow-tetap1']);
  writeAccounts(path.join(appData, 'flow-helper-linux'), ['lama1'], ['flow-lama1']);
  migrateUserData(appData);
  const stable = path.join(appData, 'flow-helper');
  let accounts = JSON.parse(fs.readFileSync(path.join(stable, 'accounts.json'), 'utf8'));
  assert.deepEqual(accounts.map(a => a.id), ['tetap1', 'lama1']);
  // Pengguna menghapus akun hasil pulihan: jalan berikutnya tidak
  // menghidupkannya lagi dari folder lama.
  accounts = accounts.filter(a => a.id !== 'lama1');
  fs.writeFileSync(path.join(stable, 'accounts.json'), JSON.stringify(accounts));
  const plan = migrateUserData(appData);
  assert.deepEqual(plan.recovered, []);
  accounts = JSON.parse(fs.readFileSync(path.join(stable, 'accounts.json'), 'utf8'));
  assert.deepEqual(accounts.map(a => a.id), ['tetap1']);
});
