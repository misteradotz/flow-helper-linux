'use strict';
// Email akun terbaca otomatis dari sesi login Flow/Gemini.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const {
  LIST_ACCOUNTS_URLS, cleanDetectedEmail, extractEmails,
  parseListAccounts, pickEmailCandidate, applyDetectedEmail,
  emailScanScript
} = require('../src/email-detect');
const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');

test('parse ListAccounts: email akun bawaan sesi terbaca', () => {
  const body = ")]}'\n" + JSON.stringify([['gaia.l.a.r', [
    ['gaia.l.a', 1, 'Clayfit ID', 'clayfit.id@gmail.com',
      'https://lh3.googleusercontent.com/a/foto', 1, 1, 0, null, 1, '123'],
    ['gaia.l.a', 2, 'Lain', 'lain@gmail.com', '', 1, 1, 0, null, 0, '456']
  ]]]);
  assert.equal(parseListAccounts(body), 'clayfit.id@gmail.com');
  // JSON rusak tetap terbaca lewat regex; belum login = kosong.
  assert.equal(parseListAccounts('x "guru@smk.belajar.id" y'), 'guru@smk.belajar.id');
  assert.equal(parseListAccounts(''), '');
  assert.equal(parseListAccounts('[]'), '');
  assert.ok(LIST_ACCOUNTS_URLS.every(u => u.startsWith('https://')));
});

test('email contoh/placeholder ditolak, email asli diterima', () => {
  assert.equal(cleanDetectedEmail('nama@email.com'), '');
  assert.equal(cleanDetectedEmail('user@example.com'), '');
  assert.equal(cleanDetectedEmail('bukan-email'), '');
  assert.equal(cleanDetectedEmail('(Clayfit.Kreator1@Gmail.com)'),
    'clayfit.kreator1@gmail.com');
  assert.deepEqual(extractEmails('a@b.id, a@b.id, nama@email.com'),
    ['a@b.id']);
});

test('kandidat halaman: hanya tombol akun berskor cukup yang dipakai', () => {
  assert.equal(pickEmailCandidate([
    { email: 'kolaborator@gmail.com', score: 20 },
    { email: 'pemilik@gmail.com', score: 120 }
  ]), 'pemilik@gmail.com');
  assert.equal(pickEmailCandidate([{ email: 'samar@gmail.com', score: 49 }]), '');
  assert.equal(pickEmailCandidate([]), '');
  assert.equal(pickEmailCandidate(null), '');
  const script = emailScanScript();
  assert.ok(script.includes('aria-label'));
  assert.ok(script.includes('akun google'));
  // Badan halaman (prompt/proyek) tidak dipindai.
  assert.ok(!script.includes('innerText'));
});

test('terapkan email deteksi: mengisi, memperbarui, tidak menghapus', () => {
  const a = { email: '' };
  assert.equal(applyDetectedEmail(a, 'satu@gmail.com'), true);
  assert.equal(a.email, 'satu@gmail.com');
  assert.equal(applyDetectedEmail(a, 'satu@gmail.com'), false);
  assert.equal(applyDetectedEmail(a, ''), false);
  assert.equal(a.email, 'satu@gmail.com');
  assert.equal(applyDetectedEmail(a, 'dua@gmail.com'), true);
  assert.equal(a.email, 'dua@gmail.com');
  assert.equal(applyDetectedEmail(null, 'x@y.id'), false);
});

test('proses utama: deteksi semua akun, setelah muat/login/restore', () => {
  assert.ok(main.includes("require('./email-detect')"));
  assert.ok(main.includes('ses.fetch(url'));
  assert.ok(main.includes('parseListAccounts(await res.text())'));
  assert.ok(main.includes('pickEmailCandidate(candidates)'));
  assert.ok(main.includes('applyDetectedEmail(fresh, email)'));
  // Semua akun saat aplikasi dibuka (termasuk tab yang belum dibuka),
  // halaman selesai dimuat, klik akun, cookie login, dan restore.
  assert.ok(main.includes('scheduleAllEmailDetect(1500)'));
  assert.ok(main.includes("wc.on('did-finish-load', () => scheduleEmailDetect(account.id, 1200, true))"));
  assert.ok(main.includes('scheduleEmailDetect(account.id, 800)'));
  assert.ok(main.includes('scheduleEmailDetect(account.id, 2500)'));
  assert.ok(main.includes('scheduleAllEmailDetect(2000)'));
  // Hasil deteksi disimpan dan kartu diperbarui tanpa restart.
  assert.match(main, /applyDetectedEmail\(fresh, email\)\) \{\s*\n\s*saveAccounts\(\);\s*\n\s*pushState\(\);/);
});
