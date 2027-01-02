'use strict';
// Tes delta desktop terbaru: multi-tab akun sama, batas scene,
// kapasitas dihitung ulang, whitelist/hash/rollback update, dan
// backup dummy buatan sendiri untuk uji restore (tanpa data asli).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  sanitizeTabs, ensureAccountTab, addAccountTab, closeTabById,
  canCloseTabById, chooseTabForScene, openAccountIds
} = require('../src/tabs');
const { queueLimitOf, accountCapacity, sanitizeAccounts } = require('../src/accounts');
const { chooseQueueAccount, queueCapacity, planAssignments } = require('../src/queue');
const {
  isWhitelistedPatchPath, gitBlobSha, planSourceFiles, applySourceUpdate
} = require('../src/update');
const {
  buildPayload, encryptBackup, decryptBackup, planRestore
} = require('../src/backup');

test('multi-tab akun sama: pulih, suffix rotasi, tutup tab sesi tetap', () => {
  const accounts = [{ id: 'g1' }, { id: 'f1' }];
  const restored = sanitizeTabs(
    [{ tabId: 'tab-g1', accountId: 'g1' },
     { tabId: 'tab-g1-x', accountId: 'g1' },
     { tabId: 'tab-hantu', accountId: 'tidak-ada' },
     { tabId: 'tab-g1', accountId: 'g1' }],
    ['f1'], accounts, 'g1', 'tab-g1-x');
  assert.deepEqual(restored.tabs.map(t => t.tabId), ['tab-g1', 'tab-g1-x']);
  assert.equal(restored.activeTabId, 'tab-g1-x');
  assert.deepEqual(restored.openTabIds, ['g1']);
  // Data lama openTabIds saja tetap terbaca.
  const legacy = sanitizeTabs(null, ['f1', 'g1'], accounts, 'f1', null);
  assert.deepEqual(legacy.tabs.map(t => t.tabId), ['tab-f1', 'tab-g1']);
  // Klik kartu tidak membuat tab ganda; + Tab membuat tab tambahan.
  const ensured = ensureAccountTab(restored.tabs, 'g1', 'tab-g1-x');
  assert.equal(ensured.tabs.length, 2);
  assert.equal(ensured.tab.tabId, 'tab-g1-x');
  const added = addAccountTab(restored.tabs, 'g1', 1700000000000, 0.5);
  assert.equal(added.tabs.length, 3);
  assert.deepEqual(openAccountIds(added.tabs), ['g1']);
  // Rotasi tab scene berikutnya akun sama berdasarkan queueUsed.
  assert.equal(chooseTabForScene(added.tabs, 'g1', 0).tabId, 'tab-g1');
  assert.equal(chooseTabForScene(added.tabs, 'g1', 1).tabId, 'tab-g1-x');
  assert.equal(chooseTabForScene(added.tabs, 'g1', 2).tabId, added.tab.tabId);
  // Tutup tab aktif: tetangga aktif; tab terakhir/antrean ditolak.
  const closed = closeTabById(added.tabs, 'tab-g1-x', 'tab-g1-x');
  assert.equal(closed.activeTabId, added.tab.tabId);
  assert.equal(canCloseTabById([added.tabs[0]], 'tab-g1', null).ok, false);
  const busy = canCloseTabById(added.tabs, 'tab-g1',
    { phase: 'awaiting', currentTabId: 'tab-g1' });
  assert.equal(busy.ok, false);
  assert.match(busy.reason, /Stop dulu/);
});

test('batas scene: bawaan Gemini 5 Flow 2, diatur, data lama terbaca', () => {
  assert.equal(queueLimitOf({ mode: 'gemini' }), 5);
  assert.equal(queueLimitOf({ mode: 'flow' }), 2);
  assert.equal(queueLimitOf({ mode: 'gemini', queueLimit: 3 }), 3);
  assert.equal(queueLimitOf({ mode: 'flow', queueLimit: 0 }), 2);
  const [old] = sanitizeAccounts([
    { id: 'lama1', name: 'Lama', mode: 'gemini', queueUsed: 4, queueSelected: true }
  ]);
  assert.equal(old.queueLimit, 5);
  assert.equal(old.queueUsed, 4);
  assert.equal(old.queueExhausted, false);
  assert.equal(accountCapacity(old), 1);
});

test('kapasitas dihitung ulang saat akun cadangan dicentang tengah antrean', () => {
  const accounts = [
    { id: 'a', name: 'A', mode: 'flow', queueSelected: true, queueUsed: 2, queueExhausted: true, limit: 0, used: 0 },
    { id: 'b', name: 'B', mode: 'gemini', queueSelected: false, queueUsed: 0, limit: 0, used: 0 }
  ];
  assert.equal(queueCapacity(accounts), 0);
  assert.equal(chooseQueueAccount(accounts, null, ['a'], ['a', 'b']), null);
  accounts[1].queueSelected = true; // centang cadangan tengah antrean
  assert.equal(queueCapacity(accounts), 5);
  assert.equal(chooseQueueAccount(accounts, null, ['a'], ['a', 'b']).id, 'b');
  const plan = planAssignments([1, 2, 3, 4, 5, 6], accounts);
  assert.deepEqual(plan.plan, [{ accountId: 'b', count: 5 }]);
  assert.equal(plan.remaining, 1);
});

test('update: whitelist patch kecil, hash blob, versi package cocok', async () => {
  assert.equal(isWhitelistedPatchPath('src/main.js'), true);
  assert.equal(isWhitelistedPatchPath('build/icon.png'), true);
  assert.equal(isWhitelistedPatchPath('test/delta.test.js'), false);
  assert.equal(isWhitelistedPatchPath('accounts.json'), false);
  const plan = planSourceFiles({ tree: [
    { path: 'package.json', type: 'blob', mode: '100644', size: 10, sha: 'a'.repeat(40) },
    { path: 'src/main.js', type: 'blob', mode: '100644', size: 20 },
    { path: 'test/x.test.js', type: 'blob', mode: '100644', size: 5 },
    { path: '.github/workflows/build-linux.yml', type: 'blob', mode: '100644', size: 5 }
  ] });
  assert.deepEqual(plan.files.map(f => f.path), ['package.json', 'src/main.js']);
  assert.equal(plan.files[0].blobSha, 'a'.repeat(40));
  assert.match(gitBlobSha(Buffer.from('halo')), /^[0-9a-f]{40}$/);

  // Hash tidak cocok: update batal, aplikasi lama utuh.
  const appDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fh-delta-'));
  try {
    fs.mkdirSync(path.join(appDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(appDir, 'package.json'),
      JSON.stringify({ name: 'flow-helper', version: '1.0.15' }));
    fs.writeFileSync(path.join(appDir, 'src/main.js'), '// lama utuh\n');
    const isi = {
      'package.json': JSON.stringify({ name: 'flow-helper', version: '1.0.15' }),
      'src/main.js': '// baru\n'
    };
    await assert.rejects(applySourceUpdate({
      appDir, commit: 'abc123456', expectedVersion: '1.0.15',
      fetchJson: async () => ({ tree: Object.entries(isi).map(([p, text]) => ({
        path: p, type: 'blob', mode: '100644',
        size: Buffer.byteLength(text),
        sha: p === 'src/main.js' ? 'b'.repeat(40) : gitBlobSha(Buffer.from(text))
      })) }),
      downloadFile: async (url, dest) => {
        const repoPath = decodeURIComponent(url.split('/abc123456/')[1]);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, isi[repoPath]);
        return { path: dest, bytes: Buffer.byteLength(isi[repoPath]) };
      }
    }), /hash file update tidak cocok/);
    assert.equal(fs.readFileSync(path.join(appDir, 'src/main.js'), 'utf8'),
      '// lama utuh\n');
    // Versi package tidak cocok dengan info update: batal juga.
    await assert.rejects(applySourceUpdate({
      appDir, commit: 'abc123456', expectedVersion: '9.9.9',
      fetchJson: async () => ({ tree: Object.entries(isi).map(([p, text]) => ({
        path: p, type: 'blob', mode: '100644', size: Buffer.byteLength(text)
      })) }),
      downloadFile: async (url, dest) => {
        const repoPath = decodeURIComponent(url.split('/abc123456/')[1]);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, isi[repoPath]);
        return { path: dest, bytes: Buffer.byteLength(isi[repoPath]) };
      }
    }), /tidak cocok dengan info update/);
  } finally {
    fs.rmSync(appDir, { recursive: true, force: true });
  }
});

test('backup dummy buatan sendiri: restore memulihkan akun + queueLimit', () => {
  const dummy = [{
    account: {
      id: 'dummy1', name: 'Dummy Gemini', mode: 'gemini',
      email: 'dummy@contoh.id', limit: 0, queueLimit: 3, used: 1,
      disabled: false, queueSelected: true, queueUsed: 1,
      queueExhausted: false, pro: true, creditResetAt: '',
      color: '#2563eb', avatar: null
    },
    cookies: [{
      name: 'SID', value: 'dummy-bukan-sesi-asli', domain: '.google.com',
      path: '/', secure: true, httpOnly: true, session: false,
      expirationDate: Math.floor(Date.now() / 1000) + 86400,
      sameSite: 'lax', hostOnly: false
    }]
  }];
  const payload = buildPayload(dummy, '1.0.15');
  assert.equal(payload.profiles[0].queueLimit, 3);
  const text = encryptBackup(payload, 'password-dummy-uji');
  const { payload: restored } = decryptBackup(text, 'password-dummy-uji');
  const entries = planRestore(restored, []);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].isNew, true);
  assert.equal(entries[0].account.queueLimit, 3);
  assert.equal(entries[0].account.mode, 'gemini');
  assert.equal(entries[0].cookies.length, 1);
  assert.throws(() => decryptBackup(text, 'password-salah-uji'));
});
