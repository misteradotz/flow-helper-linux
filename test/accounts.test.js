'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const {
  createAccount, partitionFor, sanitizeAccounts, normalizeAccountInput,
  sortAccounts, accountCapacity, setQueueSelected, setCreditExhausted,
  resetAllAccounts, applyCreditResets, nextAccount, recordQueueSuccess,
  GEMINI_URL, accountUrl
} = require('../src/accounts');

test('akun baru: id akun+timestamp base36, used 0, batas scene bawaan mode, centang manual', () => {
  const a = createAccount({ name: 'Akun Pro 1', mode: 'gemini', email: 'a@b.id', limit: 5, pro: true }, [], 1700000000000);
  assert.match(a.id, /^akun[0-9a-z]+$/);
  assert.equal(a.mode, 'gemini');
  assert.equal(a.used, 0);
  assert.equal(a.queueSelected, false);
  assert.equal(a.queueLimit, 5); // Gemini bawaan 5
  assert.equal(accountUrl(a), GEMINI_URL);
  assert.equal(GEMINI_URL, 'https://gemini.google.com/app');
  const b = createAccount('  ', []);
  assert.equal(b.name, 'Akun 1');
  assert.equal(b.mode, 'flow');
  assert.equal(createAccount('x'.repeat(80), []).name.length, 40);
});

test('dialog akun: nama kosong Akun, mode asing flow, limit invalid 0, email bebas', () => {
  assert.deepEqual(normalizeAccountInput({ name: '', mode: 'lain', limit: 'abc', email: 'bukan-email' }), {
    name: 'Akun', mode: 'flow', email: 'bukan-email', limit: 0, queueLimit: 2,
    pro: false, creditResetAt: '', disabled: false
  });
  assert.equal(normalizeAccountInput({ mode: 'gemini' }).queueLimit, 5);
  assert.equal(normalizeAccountInput({ mode: 'gemini', queueLimit: 3 }).queueLimit, 3);
  assert.equal(normalizeAccountInput({ mode: 'flow', queueLimit: 500 }).queueLimit, 99);
  assert.equal(normalizeAccountInput({ creditResetAt: '2999-01-01T08:00' }).disabled, true);
});

test('urutan sidebar: Pro Flow, Pro Gemini, Free, abjad angka', () => {
  const mk = (name, mode, pro) => ({ id: name, name, mode, pro });
  const sorted = sortAccounts([
    mk('Akun 10', 'flow', false), mk('Zeta', 'gemini', true),
    mk('Akun 2', 'flow', false), mk('Beta', 'flow', true),
    mk('Alfa', 'gemini', true), mk('Aaa', 'flow', true)
  ]);
  assert.deepEqual(sorted.map(a => a.name), ['Aaa', 'Beta', 'Alfa', 'Zeta', 'Akun 2', 'Akun 10']);
});

test('kapasitas antrean min(queueLimit-queueUsed, limit-used), nonaktif 0', () => {
  assert.equal(accountCapacity({ queueUsed: 0, limit: 0, used: 99 }), 2);
  assert.equal(accountCapacity({ queueUsed: 1, limit: 0, used: 0 }), 1);
  assert.equal(accountCapacity({ queueUsed: 0, limit: 5, used: 4 }), 1);
  assert.equal(accountCapacity({ queueUsed: 0, limit: 5, used: 5 }), 0);
  assert.equal(accountCapacity({ queueUsed: 0, limit: 0, used: 0, disabled: true }), 0);
  assert.equal(accountCapacity({ queueUsed: 2, limit: 0, used: 0, queueExhausted: true }), 0);
  // Gemini bawaan 5, batas scene bisa diatur per akun.
  assert.equal(accountCapacity({ mode: 'gemini', queueUsed: 0, limit: 0, used: 0 }), 5);
  assert.equal(accountCapacity({ mode: 'gemini', queueLimit: 3, queueUsed: 1, limit: 0, used: 0 }), 2);
  assert.equal(accountCapacity({ mode: 'flow', queueLimit: 4, queueUsed: 4, limit: 0, used: 0 }), 0);
});

test('pilih antrean hanya kapasitas > 0, dengan alasan', () => {
  const result = setQueueSelected({ name: 'Satu', disabled: true, queueUsed: 0, limit: 0, used: 0 }, true);
  assert.equal(result.ok, false);
  assert.match(result.reason, /Kredit Satu habis/);
  const siap = { name: 'Dua', queueUsed: 0, limit: 0, used: 0 };
  assert.equal(setQueueSelected(siap, true).ok, true);
  assert.equal(siap.queueSelected, true);
});

test('centang kredit habis menonaktifkan, lepas centang membersihkan reset', () => {
  const a = createAccount({ name: 'A', creditResetAt: '2999-01-01T08:00' }, []);
  assert.equal(a.disabled, true);
  setCreditExhausted(a, false);
  assert.equal(a.disabled, false);
  assert.equal(a.creditResetAt, '');
  a.queueSelected = true;
  setCreditExhausted(a, true);
  assert.equal(a.disabled, true);
  assert.equal(a.queueSelected, false);
});

test('reset semua desktop: aktif lagi, centang bersih, jatah nol, terpakai 0', () => {
  const a = { name: 'A', disabled: true, creditResetAt: '2999-01-01', queueUsed: 2, queueExhausted: true, queueSelected: false, used: 3, limit: 0 };
  resetAllAccounts([a]);
  assert.equal(a.disabled, false);
  assert.equal(a.creditResetAt, '');
  assert.equal(a.queueUsed, 0);
  assert.equal(a.queueExhausted, false);
  assert.equal(a.queueSelected, false);
  assert.equal(a.used, 0);
});

test('reset kredit lewat: normal lagi dan terpakai kembali 0', () => {
  const a = { name: 'A', disabled: true, creditResetAt: '2027-01-01T08:00', used: 7, limit: 0, queueUsed: 0 };
  assert.equal(applyCreditResets([a], new Date('2027-01-01T09:00:00')), 1);
  assert.equal(a.disabled, false);
  assert.equal(a.used, 0);
  assert.equal(a.creditResetAt, '');
  const b = { name: 'B', disabled: true, creditResetAt: '2999-01-01T08:00', used: 7 };
  assert.equal(applyCreditResets([b], new Date('2027-01-01T09:00:00')), 0);
  assert.equal(b.disabled, true);
});

test('akun berikutnya urutan sidebar dan melewati nonaktif', () => {
  const accounts = [
    { id: 'a', name: 'Akun 1', mode: 'flow', pro: false },
    { id: 'b', name: 'Akun 2', mode: 'flow', pro: false, disabled: true },
    { id: 'c', name: 'Akun 3', mode: 'flow', pro: false }
  ];
  assert.equal(nextAccount(accounts, 'a').id, 'c');
  assert.equal(nextAccount(accounts, 'c').id, 'a');
  assert.equal(nextAccount([{ id: 'x', name: 'X', disabled: true }], 'x'), null);
});

test('sukses mencapai batas scene: queueExhausted dan centang hilang', () => {
  const a = { queueUsed: 0, queueSelected: true };
  recordQueueSuccess(a);
  assert.ok(!a.queueExhausted);
  recordQueueSuccess(a);
  assert.equal(a.queueUsed, 2);
  assert.equal(a.queueExhausted, true);
  assert.equal(a.queueSelected, false);
  const g = { mode: 'gemini', queueUsed: 4, queueSelected: true };
  recordQueueSuccess(g);
  assert.equal(g.queueUsed, 5);
  assert.equal(g.queueExhausted, true);
});

test('sanitize data lama: generateCount/creditResetAt terbaca, id ganda dibuang', () => {
  const out = sanitizeAccounts([
    { id: 'abc-1', name: 'Satu', generateCount: 4, creditResetAt: '2999-01-01' },
    { id: 'abc-1', name: 'Duplikat' },
    { id: '', name: 'Tanpa id' },
    'rusak',
    { id: 'def-2', name: '' }
  ]);
  assert.equal(out.length, 2);
  assert.equal(out[0].used, 4);
  assert.equal(out[0].disabled, true);
  assert.equal(out[0].mode, 'flow');
  assert.equal(out[1].name, 'Akun 2');
  assert.deepEqual(sanitizeAccounts('bukan array'), []);
});

test('partition per akun persisten dan terpisah', () => {
  const a = createAccount('Kerja', []);
  const b = createAccount('Pribadi', [a]);
  assert.notEqual(partitionFor(a), partitionFor(b));
  assert.ok(partitionFor(a).startsWith('persist:'));
  assert.throws(() => partitionFor({ id: '///' }));
  assert.throws(() => partitionFor(null));
});
