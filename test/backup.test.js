'use strict';
// Uji backup/restore .mmabak dengan data dummy saja (cookie palsu, bukan
// sesi asli). Termasuk simulasi pasang cookie ke partition palsu.
const { test } = require('node:test');
const assert = require('node:assert');
const {
  MAGIC, encryptBackup, decryptBackup, buildPayload, sanitizePayload,
  electronCookieToBackup, cookieToSetDetails, planRestore,
  backupFileName, ensureMmabakExtension
} = require('../src/backup');

const PASSWORD = 'password-dummy-123';
const NOW = Math.floor(Date.now() / 1000);

function dummyPayload() {
  return {
    createdAt: '2027-01-01T00:00:00.000Z',
    appVersion: '1.0.0',
    platform: 'desktop',
    profiles: [
      { id: 'profil-1', name: 'Akun Dummy Satu', avatar: '#2563eb', quota: 10, quotaReset: '2027-01-02' },
      { id: 'profil-2', name: 'Akun Dummy Dua', avatar: null, quota: null, quotaReset: null }
    ],
    sessions: [
      {
        profileId: 'profil-1',
        cookies: [
          { name: 'sesi_dummy', value: 'nilai-palsu-1', domain: '.labs.google', path: '/', secure: true, httpOnly: true, session: false, expirationDate: NOW + 86400, sameSite: 'lax' },
          { name: 'host_dummy', value: 'nilai-palsu-2', domain: 'labs.google', path: '/', secure: true, httpOnly: false, session: true, expirationDate: null, sameSite: 'unspecified' }
        ]
      },
      { profileId: 'profil-2', cookies: [] }
    ]
  };
}

test('backup terenkripsi scrypt AES-256-GCM dan bisa direstore dengan password benar', () => {
  const text = encryptBackup(dummyPayload(), PASSWORD);
  const envelope = JSON.parse(text);
  assert.strictEqual(envelope.magic, MAGIC);
  assert.strictEqual(envelope.version, 1);
  assert.strictEqual(envelope.kdf, 'scrypt');
  assert.strictEqual(envelope.cipher, 'aes-256-gcm');
  for (const field of ['salt', 'iv', 'tag', 'data']) assert.ok(envelope[field], field);
  // Isi dan password tidak bocor di file.
  assert.ok(!text.includes('nilai-palsu-1'));
  assert.ok(!text.includes(PASSWORD));
  const { payload } = decryptBackup(text, PASSWORD);
  assert.strictEqual(payload.profiles.length, 2);
  assert.strictEqual(payload.profiles[0].name, 'Akun Dummy Satu');
  assert.strictEqual(payload.sessions[0].cookies[0].value, 'nilai-palsu-1');
  assert.strictEqual(payload.sessions[0].cookies[1].domain, 'labs.google');
});

test('password salah dan file diubah ditolak', () => {
  const text = encryptBackup(dummyPayload(), PASSWORD);
  assert.throws(() => decryptBackup(text, 'password-salah'), /Password salah/);
  const envelope = JSON.parse(text);
  envelope.data = Buffer.from('diubah').toString('base64');
  assert.throws(() => decryptBackup(JSON.stringify(envelope), PASSWORD), /Password salah/);
  assert.throws(() => decryptBackup('bukan json', PASSWORD), /bukan backup/);
  assert.throws(() => encryptBackup(dummyPayload(), 'pendek'), /minimal 8/);
});

test('restore toleran kdf objek dan nama kolom alternatif dari desktop', () => {
  const text = encryptBackup(dummyPayload(), PASSWORD);
  const envelope = JSON.parse(text);
  const variant = {
    magic: envelope.magic,
    version: 1,
    kdf: { name: 'scrypt', N: 32768, r: 8, p: 1, keyLength: 32 },
    cipher: 'aes-256-gcm',
    salt: envelope.salt,
    nonce: envelope.iv,
    authTag: envelope.tag,
    ciphertext: envelope.data
  };
  const { payload } = decryptBackup(JSON.stringify(variant), PASSWORD);
  assert.strictEqual(payload.profiles[1].id, 'profil-2');
});

test('batas 50 sesi dan 2000 cookie per sesi diterapkan', () => {
  const many = {
    profiles: Array.from({ length: 60 }, (_, i) => ({ id: 'p-' + i, name: 'Dummy ' + i })),
    sessions: Array.from({ length: 60 }, (_, i) => ({
      profileId: 'p-' + i,
      cookies: Array.from({ length: 2100 }, (_, j) => ({
        name: 'c' + j, value: 'x', domain: '.labs.google', path: '/',
        secure: true, httpOnly: false, session: true, expirationDate: null, sameSite: 'lax'
      }))
    }))
  };
  const { stats } = sanitizePayload(many);
  assert.ok(stats.profilesTruncated > 0);
  assert.ok(stats.cookiesTruncated > 0);
  const { payload } = decryptBackup(encryptBackup(many, PASSWORD), PASSWORD);
  assert.strictEqual(payload.profiles.length, 50);
  assert.strictEqual(payload.sessions.length, 50);
  assert.strictEqual(payload.sessions[0].cookies.length, 2000);
});

test('cookie Electron <-> skema .mmabak: subdomain bertitik, host-only tanpa titik', () => {
  const domainCookie = electronCookieToBackup({
    name: 'a', value: '1', domain: 'labs.google', hostOnly: false, path: '/',
    secure: true, httpOnly: true, session: false, expirationDate: NOW + 100, sameSite: 'strict'
  });
  assert.strictEqual(domainCookie.domain, '.labs.google');
  const hostCookie = electronCookieToBackup({
    name: 'b', value: '2', domain: '.labs.google', hostOnly: true, path: '/',
    secure: true, httpOnly: false, session: true, sameSite: 'unspecified'
  });
  assert.strictEqual(hostCookie.domain, 'labs.google');
  assert.strictEqual(hostCookie.expirationDate, null);
});

test('cookieToSetDetails: url, domain, kedaluwarsa, SameSite=None tanpa Secure', () => {
  const domainDetails = cookieToSetDetails({
    name: 'a', value: '1', domain: '.labs.google', path: '/x', secure: true,
    httpOnly: true, session: false, expirationDate: NOW + 100, sameSite: 'lax'
  }, NOW);
  assert.strictEqual(domainDetails.url, 'https://labs.google/x');
  assert.strictEqual(domainDetails.domain, 'labs.google');
  assert.strictEqual(domainDetails.expirationDate, NOW + 100);

  const hostDetails = cookieToSetDetails({
    name: 'b', value: '2', domain: 'labs.google', path: '/', secure: true,
    httpOnly: false, session: true, expirationDate: null, sameSite: 'unspecified'
  }, NOW);
  assert.strictEqual(hostDetails.domain, undefined); // host-only
  assert.strictEqual(hostDetails.expirationDate, undefined); // cookie sesi

  assert.strictEqual(cookieToSetDetails({
    name: 'c', value: '3', domain: '.labs.google', path: '/', secure: true,
    httpOnly: false, session: false, expirationDate: NOW - 10, sameSite: 'lax'
  }, NOW), null); // kedaluwarsa dilewati

  const downgraded = cookieToSetDetails({
    name: 'd', value: '4', domain: '.contoh.id', path: '/', secure: false,
    httpOnly: false, session: true, expirationDate: null, sameSite: 'no_restriction'
  }, NOW);
  assert.strictEqual(downgraded.sameSite, 'unspecified');
  assert.strictEqual(downgraded.url, 'http://contoh.id/');
});

test('planRestore: akun sama diperbarui, akun baru ditambah, akun lain utuh', () => {
  const existing = [
    { id: 'profil-1', name: 'Nama Lama', color: '#dc2626', createdAt: '2026-01-01', lastOpenedAt: null },
    { id: 'lain', name: 'Tidak Diutak-atik', color: '#0d9488', createdAt: '2026-01-01', lastOpenedAt: null }
  ];
  const entries = planRestore(dummyPayload(), existing);
  assert.strictEqual(entries.length, 2);
  assert.strictEqual(entries[0].isNew, false);
  assert.strictEqual(entries[0].account.name, 'Akun Dummy Satu');
  assert.strictEqual(entries[0].account.color, '#2563eb'); // dari avatar backup
  assert.strictEqual(entries[0].account.createdAt, '2026-01-01');
  assert.strictEqual(entries[0].cookies.length, 2);
  assert.strictEqual(entries[1].isNew, true);
  assert.strictEqual(entries[1].account.id, 'profil-2');
});

test('simulasi restore: cookie dummy terpasang ke partition per profil', async () => {
  const { payload } = decryptBackup(encryptBackup(dummyPayload(), PASSWORD), PASSWORD);
  const entries = planRestore(payload, []);
  // Partition palsu meniru ses.cookies.set/flushStore Electron.
  const partitions = new Map();
  const fakeSession = id => {
    if (!partitions.has(id)) {
      partitions.set(id, {
        jar: [],
        flushed: false,
        cookies: {
          set: async details => { partitions.get(id).jar.push(details); },
          flushStore: async () => { partitions.get(id).flushed = true; }
        }
      });
    }
    return partitions.get(id);
  };
  for (const entry of entries) {
    const ses = fakeSession('persist:flow-' + entry.account.id);
    for (const cookie of entry.cookies) {
      const details = cookieToSetDetails(cookie, NOW);
      if (details) await ses.cookies.set(details);
    }
    await ses.cookies.flushStore();
  }
  const satu = partitions.get('persist:flow-profil-1');
  assert.strictEqual(satu.jar.length, 2);
  assert.strictEqual(satu.jar[0].name, 'sesi_dummy');
  assert.strictEqual(satu.flushed, true);
  assert.strictEqual(partitions.get('persist:flow-profil-2').jar.length, 0);
});

test('buildPayload dari akun aplikasi mempertahankan profil dan cookie', () => {
  const payload = buildPayload([{
    account: { id: 'akun-x', name: 'Dummy X', color: '#9333ea', avatar: null, quota: null, quotaReset: null },
    cookies: [{
      name: 'sesi', value: 'palsu', domain: '.labs.google', hostOnly: false, path: '/',
      secure: true, httpOnly: true, session: false, expirationDate: NOW + 100, sameSite: 'lax'
    }]
  }], '1.0.0');
  assert.strictEqual(payload.platform, 'desktop');
  assert.strictEqual(payload.profiles[0].avatar, '#9333ea');
  assert.strictEqual(payload.sessions[0].profileId, 'akun-x');
  assert.strictEqual(payload.sessions[0].cookies[0].domain, '.labs.google');
  // Hasil build bisa langsung dienkripsi dan direstore lagi.
  const { payload: restored } = decryptBackup(encryptBackup(payload, PASSWORD), PASSWORD);
  assert.strictEqual(restored.profiles[0].name, 'Dummy X');
});

test('profil Desktop utuh lewat backup: mode/email/limit/used/pro/antrean/reset', () => {
  const payload = buildPayload([{
    account: {
      id: 'akun-pro', name: 'Pro Gemini', mode: 'gemini', email: 'pro@contoh.id',
      limit: 10, used: 3, disabled: true, queueSelected: false, queueUsed: 1,
      queueExhausted: false, pro: true, creditResetAt: '2027-01-02T08:00',
      color: '#2563eb', avatar: null
    },
    cookies: []
  }], '1.0.15');
  const { payload: restored } = decryptBackup(encryptBackup(payload, PASSWORD), PASSWORD);
  const profile = restored.profiles[0];
  assert.strictEqual(profile.mode, 'gemini');
  assert.strictEqual(profile.email, 'pro@contoh.id');
  assert.strictEqual(profile.limit, 10);
  assert.strictEqual(profile.used, 3);
  assert.strictEqual(profile.pro, true);
  assert.strictEqual(profile.creditResetAt, '2027-01-02T08:00');
  const entries = planRestore(restored, []);
  assert.strictEqual(entries[0].account.mode, 'gemini');
  assert.strictEqual(entries[0].account.used, 3);
  assert.strictEqual(entries[0].account.disabled, true);
});

test('nama file backup Desktop dan ekstensi ditambah bila hilang', () => {
  assert.strictEqual(backupFileName(new Date(2027, 0, 1)),
    'flow-helper-session-backup-2027-01-01.mmabak');
  assert.strictEqual(ensureMmabakExtension('/tmp/backup'), '/tmp/backup.mmabak');
  assert.strictEqual(ensureMmabakExtension('/tmp/backup.mbackup'), '/tmp/backup.mbackup');
});

test('error restore spesifik: Muse Multi, Android, JSON Chromebook, versi, kolom rusak', () => {
  assert.throws(() => decryptBackup(JSON.stringify({ app: 'muse-multi-akun', salt: 'x', data: 'y' }), PASSWORD),
    /Muse Multi Akun/);
  assert.throws(() => decryptBackup(JSON.stringify({ platform: 'android', salt: 'x', data: 'y' }), PASSWORD),
    /backup Android/);
  assert.throws(() => decryptBackup(JSON.stringify({ accounts: [{ id: 'a' }] }), PASSWORD),
    /JSON akun Chromebook/);
  assert.throws(() => decryptBackup(JSON.stringify({ magic: 'LAIN', salt: 'x', data: 'y' }), PASSWORD),
    /bukan backup Flow Helper/);
  const envelope = JSON.parse(encryptBackup(dummyPayload(), PASSWORD));
  assert.throws(() => decryptBackup(JSON.stringify({ ...envelope, version: 99 }), PASSWORD),
    /Versi format backup 99 belum didukung/);
  assert.throws(() => decryptBackup(JSON.stringify({ ...envelope, salt: '!!!' }), PASSWORD),
    /kolom salt bukan base64/);
  const noTag = { ...envelope };
  delete noTag.tag;
  assert.throws(() => decryptBackup(JSON.stringify(noTag), PASSWORD), /kolom tag hilang/);
  assert.throws(() => decryptBackup(JSON.stringify({ ...envelope, iv: 'AA==' }), PASSWORD),
    /kolom iv kosong atau terlalu pendek/);
  assert.throws(() => decryptBackup(JSON.stringify({ ...envelope, data: '!!!' }), PASSWORD),
    /kolom data bukan base64/);
});
