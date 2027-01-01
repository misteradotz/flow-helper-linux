'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MAX_SUCCESS_PER_ACCOUNT, DELAY_MS, detectPageState, planAutoRun,
  resultFileName, uniqueFileName, clearDownloadCandidate, createAutoState, autoLog
} = require('../src/auto');
const { sanitizeTabIds, openTab, closeTab } = require('../src/tabs');
const {
  inspectScript, pasteScript, clickGenerateScript, clickDownloadScript
} = require('../src/auto-page');

test('aturan tetap: maks 2 sukses per akun, jeda 10 detik', () => {
  assert.equal(MAX_SUCCESS_PER_ACCOUNT, 2);
  assert.equal(DELAY_MS, 10000);
});

test('deteksi kredit habis / login / captcha (ID+EN), captcha menang', () => {
  assert.equal(detectPageState({ url: 'https://labs.google/fx/tools/flow', text: 'Kredit Anda habis' }), 'credit');
  assert.equal(detectPageState({ url: 'https://labs.google/fx/tools/flow', text: 'Out of credits' }), 'credit');
  assert.equal(detectPageState({ url: 'https://accounts.google.com/signin', text: '' }), 'login');
  assert.equal(detectPageState({ url: 'https://labs.google/fx/tools/flow', text: 'Sign in to continue' }), 'login');
  assert.equal(detectPageState({ url: 'https://labs.google/fx/tools/flow', text: 'Verify you are human captcha' }), 'captcha');
  assert.equal(detectPageState({ url: 'https://labs.google/fx/tools/flow', text: 'Saya bukan robot' }), 'captcha');
  assert.equal(detectPageState({ url: 'https://labs.google/fx/tools/flow', text: 'Describe your video' }), 'ready');
});

test('rencana: 2 per akun berurutan, akun kredit habis dilewati, sukses tercatat mengurangi jatah', () => {
  const queue = [1, 2, 3, 4, 5].map(i => ({ id: 'j' + i, done: false }));
  const accounts = [
    { id: 'a1', creditResetAt: null },
    { id: 'a2', creditResetAt: '2999-01-01' },
    { id: 'a3', creditResetAt: null }
  ];
  const { plan, unplannedJobIds } = planAutoRun(queue, accounts, { a1: 1 }, '2027-01-01');
  assert.deepEqual(plan, [
    { accountId: 'a1', jobIds: ['j1'] },
    { accountId: 'a3', jobIds: ['j2', 'j3'] }
  ]);
  assert.deepEqual(unplannedJobIds, ['j4', 'j5']);
});

test('nama file hasil dari scene, nama pengguna menang, karakter terlarang dibersihkan', () => {
  assert.equal(resultFileName({ title: 'Episode 1', scene: '3' }, '.mp4'), 'Episode 1 - Scene 3.mp4');
  assert.equal(resultFileName({ scene: '7' }), 'Scene 7.mp4');
  assert.equal(resultFileName({ fileName: 'hasil akhir' }, 'webm'), 'hasil akhir.webm');
  assert.equal(resultFileName({ title: 'a/b:c', scene: '1' }), 'a b c - Scene 1.mp4');
  assert.equal(uniqueFileName(['Scene 1.mp4'], 'Scene 1.mp4'), 'Scene 1 (2).mp4');
  assert.equal(uniqueFileName(['scene 1.mp4', 'Scene 1 (2).mp4'], 'Scene 1.mp4'), 'Scene 1 (3).mp4');
});

test('download otomatis hanya bila tepat satu kandidat baru (jelas)', () => {
  const before = ['dl:0:download'];
  assert.equal(clearDownloadCandidate(before, [{ key: 'dl:0:download' }]).clear, false);
  const one = clearDownloadCandidate(before,
    [{ key: 'dl:0:download' }, { key: 'dl:1:download', index: 1 }]);
  assert.equal(one.clear, true);
  assert.equal(one.candidate.index, 1);
  const many = clearDownloadCandidate(before,
    [{ key: 'dl:0:download' }, { key: 'dl:1:download' }, { key: 'dl:2:download' }]);
  assert.equal(many.clear, false);
  assert.equal(many.freshCount, 2);
});

test('state otomatis + log terbatas', () => {
  const st = createAutoState();
  assert.equal(st.phase, 'idle');
  for (let i = 0; i < 100; i++) autoLog(st, 'baris ' + i);
  assert.equal(st.log.length, 80);
  assert.equal(st.message, 'baris 99');
});

test('tab per akun: buka stabil, tutup pilih tetangga, akun tidak ikut hilang', () => {
  const accounts = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.deepEqual(sanitizeTabIds(['b', 'x', 'b', 'a'], accounts), ['b', 'a']);
  assert.deepEqual(openTab(['a'], 'b'), ['a', 'b']);
  assert.deepEqual(openTab(['a', 'b'], 'a'), ['a', 'b']);
  assert.deepEqual(closeTab(['a', 'b', 'c'], 'b', 'b'), { tabs: ['a', 'c'], activeId: 'c' });
  assert.deepEqual(closeTab(['a', 'b'], 'b', 'b'), { tabs: ['a'], activeId: 'a' });
  assert.deepEqual(closeTab(['a'], 'a', 'a'), { tabs: [], activeId: null });
  assert.deepEqual(closeTab(['a', 'b'], 'a', 'b'), { tabs: ['b'], activeId: 'b' });
});

test('skrip halaman valid sintaks dan prompt ter-escape aman', () => {
  for (const script of [inspectScript(), clickGenerateScript(), clickDownloadScript(2),
    pasteScript('prompt "dengan" kutip\nbaris baru \\ miring')]) {
    assert.doesNotThrow(() => new Function(script));
  }
  assert.ok(pasteScript('halo').includes('"halo"'));
});
