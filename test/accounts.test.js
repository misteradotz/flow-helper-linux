'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { createAccount, partitionFor, sanitizeAccounts } = require('../src/accounts');

test('tiap akun punya partition sesi yang berbeda dan persisten', () => {
  const a = createAccount('Kerja', []);
  const b = createAccount('Pribadi', [a]);
  assert.notStrictEqual(partitionFor(a), partitionFor(b));
  assert.ok(partitionFor(a).startsWith('persist:flow-'));
  assert.strictEqual(partitionFor(a), partitionFor(a));
});

test('nama kosong diberi nama bawaan, nama panjang dipotong', () => {
  assert.strictEqual(createAccount('  ', []).name, 'Akun 1');
  assert.strictEqual(createAccount('x'.repeat(80), []).name.length, 40);
});

test('sanitize membuang data rusak dan id ganda', () => {
  const out = sanitizeAccounts([
    { id: 'abc-1', name: 'Satu', color: '#2563eb' },
    { id: 'abc-1', name: 'Duplikat' },
    { id: '', name: 'Tanpa id' },
    'rusak',
    { id: 'def-2', name: '', color: 'bukan-warna' }
  ]);
  assert.strictEqual(out.length, 2);
  assert.strictEqual(out[1].name, 'Akun 2');
  assert.ok(out[1].color.startsWith('#'));
  assert.deepStrictEqual(sanitizeAccounts('bukan array'), []);
});

test('partition menolak akun tanpa id valid', () => {
  assert.throws(() => partitionFor({ id: '///' }));
  assert.throws(() => partitionFor(null));
});
