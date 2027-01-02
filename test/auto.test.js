'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MAX_SUCCESS_PER_ACCOUNT, DELAY_MS, READY_TIMEOUT_MS, PRECHECK_MS,
  GENERATE_TIMEOUT_MS, POLL_MS, DOWNLOAD_MANUAL_AFTER_MS,
  detectPageState, chooseCandidate, chooseNextAccount, delayBeforeScene,
  resultFileName, uniqueFileName, clearDownloadCandidate,
  createAutoState, autoProgressText, savedPercent
} = require('../src/auto');
const { sanitizeTabIds, openTab, closeTab, canCloseTab } = require('../src/tabs');
const {
  inspectScript, pasteScript, clickGenerateScript, pressEnterScript, clickDownloadScript,
  mediaBaselineScript, geminiNewChatScript, downloadResultScript
} = require('../src/auto-page');

test('aturan desktop terbaru: batas Flow 2, jeda 3dtk, siap 10dtk, hasil 10mnt cek 3dtk, manual 25dtk', () => {
  assert.equal(MAX_SUCCESS_PER_ACCOUNT, 2);
  assert.equal(DELAY_MS, 3000);
  assert.equal(READY_TIMEOUT_MS, 10000);
  assert.equal(PRECHECK_MS, 3000);
  assert.equal(GENERATE_TIMEOUT_MS, 600000);
  assert.equal(POLL_MS, 3000);
  assert.equal(DOWNLOAD_MANUAL_AFTER_MS, 25000);
});

test('deteksi kartu aktivitas tidak biasa, kredit/login/captcha', () => {
  assert.equal(detectPageState({ url: 'https://labs.google/fx/tools/flow', text: 'Gagal: aktivitas yang tidak biasa terdeteksi' }), 'failed-card');
  assert.equal(detectPageState({ url: 'https://gemini.google.com/app', text: 'Unusual activity detected' }), 'failed-card');
  assert.equal(detectPageState({ url: 'https://labs.google/fx/tools/flow', text: 'Kredit Anda habis' }), 'credit');
  assert.equal(detectPageState({ url: 'https://accounts.google.com/signin', text: '' }), 'login');
  assert.equal(detectPageState({ url: 'https://labs.google/fx/tools/flow', text: 'Verify you are human captcha' }), 'captcha');
  assert.equal(detectPageState({ url: 'https://labs.google/fx/tools/flow', text: 'Describe your video' }), 'ready');
});

test('skor kandidat: ambang 90, blacklist dibuang, ambigu ditolak', () => {
  assert.equal(chooseCandidate([{ score: 89 }]).ok, false);
  assert.equal(chooseCandidate([{ score: 120, blacklisted: true }]).ok, false);
  assert.equal(chooseCandidate([{ score: 100 }, { score: 95 }]).reason, 'ambigu');
  const picked = chooseCandidate([{ score: 90 }, { score: 110, label: 'Generate' }]);
  assert.equal(picked.ok, true);
  assert.equal(picked.candidate.label, 'Generate');
});

test('akun antrean sticky selesaikan jatah dulu, jeda antar-generate 3dtk', () => {
  const accounts = [
    { id: 'b', name: 'B', mode: 'flow', queueSelected: true, queueUsed: 2, queueExhausted: true, limit: 0, used: 0 },
    { id: 'a', name: 'A', mode: 'flow', queueSelected: true, queueUsed: 1, limit: 0, used: 0 },
    { id: 'c', name: 'C', mode: 'flow', queueSelected: true, queueUsed: 0, limit: 0, used: 0 }
  ];
  assert.equal(chooseNextAccount(accounts, ['a', 'b', 'c']).id, 'a');
  // Sticky: akun c yang sedang jalan diselesaikan jatahnya dulu.
  assert.equal(chooseNextAccount(accounts, ['a', 'b', 'c'], 'c').id, 'c');
  // Akun ter-skip dilewati; cadangan tengah antrean langsung ikut.
  assert.equal(chooseNextAccount(accounts, ['a', 'b', 'c'], 'a', ['a']).id, 'c');
  assert.equal(delayBeforeScene(true, true), 3000);
  assert.equal(delayBeforeScene(true, false), 0);
  assert.equal(delayBeforeScene(false, true), 0);
});

test('nama file scene: awalan+nomor, ekstensi asli, terlarang jadi -, maks 120, suffix -2', () => {
  assert.equal(resultFileName('scene-', 3, '.mp4'), 'scene-3.mp4');
  assert.equal(resultFileName('', 7, 'webm'), 'scene-7.webm');
  assert.equal(resultFileName('ep 1/scene:', 2, '.mp4'), 'ep-1-scene-2.mp4');
  assert.ok(resultFileName('x'.repeat(200), 1, '.mp4').length <= 120);
  assert.equal(uniqueFileName(['scene-1.mp4'], 'scene-1.mp4'), 'scene-1-2.mp4');
  assert.equal(uniqueFileName(['scene-1.mp4', 'scene-1-2.mp4'], 'scene-1.mp4'), 'scene-1-3.mp4');
});

test('probe download jelas: video baru + tepat satu tombol download baru', () => {
  const before = ['dl:download||0'];
  const noMedia = clearDownloadCandidate(before,
    [{ key: 'dl:download||0' }, { key: 'dl:download||1', index: 1 }],
    ['video:lama'], ['video:lama']);
  assert.equal(noMedia.clear, false);
  const clear = clearDownloadCandidate(before,
    [{ key: 'dl:download||0' }, { key: 'dl:download||1', index: 1 }],
    ['video:lama'], ['video:lama', 'video:baru']);
  assert.equal(clear.clear, true);
  assert.equal(clear.candidate.index, 1);
  const many = clearDownloadCandidate(before,
    [{ key: 'a' }, { key: 'b' }], [], ['video:baru']);
  assert.equal(many.clear, false);
  assert.equal(many.freshCount, 2);
});

test('ringkasan progres Scene x/total • status • akun, persen tersimpan', () => {
  const st = createAutoState();
  st.scenes = [{}, {}, {}];
  st.currentIndex = 1;
  st.phase = 'paused';
  st.currentAccountName = 'Akun 1';
  st.savedCount = 1;
  assert.equal(autoProgressText(st), 'Scene 2/3 • Dijeda • Akun 1');
  assert.equal(savedPercent(st), 33);
});

test('tab: urutan dipulihkan, tutup tetangga aktif, tab terakhir/antrean ditolak', () => {
  const accounts = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.deepEqual(sanitizeTabIds(['b', 'x', 'b', 'a'], accounts), ['b', 'a']);
  assert.deepEqual(openTab(['a'], 'b'), ['a', 'b']);
  assert.deepEqual(closeTab(['a', 'b', 'c'], 'b', 'b'), { tabs: ['a', 'c'], activeId: 'c' });
  assert.deepEqual(closeTab(['a', 'b'], 'b', 'b'), { tabs: ['a'], activeId: 'a' });
  assert.equal(canCloseTab(['a'], 'a', null).ok, false);
  assert.match(canCloseTab(['a'], 'a', null).reason, /Tab terakhir/);
  const busy = canCloseTab(['a', 'b'], 'a', { phase: 'running', currentAccountId: 'a' });
  assert.equal(busy.ok, false);
  assert.match(busy.reason, /Stop dulu/);
  assert.equal(canCloseTab(['a', 'b'], 'b', { phase: 'running', currentAccountId: 'a' }).ok, true);
});

test('skrip halaman valid sintaks, prompt ter-escape, ada fallback Enter', () => {
  for (const script of [inspectScript(), clickGenerateScript(), pressEnterScript(),
    clickDownloadScript(2), mediaBaselineScript(), geminiNewChatScript(),
    downloadResultScript({ mode: 'flow', baseline: { srcs: [], dlCount: 0 }, probeOnly: true }),
    downloadResultScript({ mode: 'gemini', baseline: { srcs: [], dlCount: 0 }, probeOnly: false }),
    pasteScript('prompt "kutip"\nbaris \\ miring')]) {
    assert.doesNotThrow(() => new Function(script));
  }
  assert.ok(pasteScript('halo').includes('"halo"'));
  assert.ok(inspectScript().includes('mediaKeys'));
  // Langkah unduh Flow/Gemini + chat baru terbaca di skrip halaman.
  const flowDl = downloadResultScript({ mode: 'flow' });
  for (const step of ['titik tiga kartu hasil', 'menu Download', 'resolusi 720p', 'Ukuran asli']) {
    assert.ok(flowDl.includes(step), step);
  }
  assert.ok(downloadResultScript({ mode: 'gemini' }).includes('Download video'));
  assert.ok(geminiNewChatScript().includes('chat baru'));
});
