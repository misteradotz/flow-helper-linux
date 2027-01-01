'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parsePrompts, previewQueue, validateStart, readyAccounts } = require('../src/queue');

const akun = (id, extra) => ({
  id, name: id, mode: 'flow', pro: false, queueSelected: true,
  queueUsed: 0, limit: 0, used: 0, disabled: false, ...(extra || {})
});

test('parser pemisah ---, blok kosong dibuang, nomor dari awal', () => {
  const scenes = parsePrompts('satu\n---\n\n---\ndua\n---\ntiga', 3);
  assert.deepEqual(scenes, [
    { number: 3, prompt: 'satu' },
    { number: 4, prompt: 'dua' },
    { number: 5, prompt: 'tiga' }
  ]);
  assert.deepEqual(parsePrompts('---\n---', 1), []);
  assert.deepEqual(parsePrompts('', 1), []);
});

test('parser heading Scene 1 / Scene 2: / ## Scene 3', () => {
  const scenes = parsePrompts(
    'Scene 1\nkucing terbang\nScene 2: anjing berlari\n## Scene 5\nburung\nbaris kedua', 1);
  assert.deepEqual(scenes, [
    { number: 1, prompt: 'kucing terbang' },
    { number: 2, prompt: 'anjing berlari' },
    { number: 5, prompt: 'burung\nbaris kedua' }
  ]);
});

test('pratinjau: prompt, akun siap (dipilih+kapasitas+tab terbuka), kapasitas, kelebihan', () => {
  const accounts = [
    akun('a'), akun('b', { queueUsed: 1 }),
    akun('c', { disabled: true }), akun('d', { queueSelected: false })
  ];
  const preview = previewQueue('p1\n---\np2\n---\np3\n---\np4\n---\np5',
    accounts, ['a', 'b', 'c', 'd'], 1);
  assert.equal(preview.ready.length, 2);
  assert.equal(preview.capacity, 3);
  assert.equal(preview.excess, 2);
  assert.equal(preview.label, '5 prompt • 2 akun siap • kapasitas 3, 2 kelebihan tersisa');
  assert.deepEqual(readyAccounts(accounts, ['b']).map(a => a.id), ['b']);
});

test('validasi Mulai: pesan spesifik tanpa prompt/akun/tab/kapasitas', () => {
  assert.match(validateStart('', [akun('a')], ['a'], 1).reason, /Belum ada prompt/);
  assert.match(validateStart('p', [akun('a', { queueSelected: false })], ['a'], 1).reason,
    /Belum ada akun yang dipilih/);
  assert.match(validateStart('p', [akun('a')], [], 1).reason, /Tab akun antrean belum dibuka/);
  assert.match(validateStart('p', [akun('a', { limit: 2, used: 2 })], ['a'], 1).reason,
    /batas generate/);
  assert.equal(validateStart('p', [akun('a')], ['a'], 1).ok, true);
});
