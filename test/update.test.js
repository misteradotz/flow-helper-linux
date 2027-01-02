'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const {
  parseVersion, isNewer, pickAsset, updateFromRelease,
  safeFileName, progressPercent, installPlan, downloadFile, formatSize,
  updateFromCommit, checkForSourceUpdate, isSafeRepoPath, planSourceFiles,
  rawFileUrl, readInstalledCommit, applySourceUpdate, relaunchArgs,
  COMMIT_MARKER, FILES_MARKER
} = require('../src/update');

test('parseVersion dan isNewer', () => {
  assert.deepEqual(parseVersion('v1.2.3'), [1, 2, 3]);
  assert.deepEqual(parseVersion('1.0.0'), [1, 0, 0]);
  assert.equal(parseVersion('abc'), null);
  assert.equal(isNewer('1.0.1', '1.0.0'), true);
  assert.equal(isNewer('v2.0.0', '1.9.9'), true);
  assert.equal(isNewer('1.0.0', '1.0.0'), false);
  assert.equal(isNewer('0.9.0', '1.0.0'), false);
});

test('pickAsset memilih AppImage dulu, lalu deb', () => {
  const assets = [
    { name: 'muse.deb', browser_download_url: 'https://x/muse.deb' },
    { name: 'Muse.AppImage', browser_download_url: 'https://x/Muse.AppImage' }
  ];
  assert.equal(pickAsset(assets).name, 'Muse.AppImage');
  assert.equal(pickAsset([assets[0]]).name, 'muse.deb');
  assert.equal(pickAsset([]), null);
});

test('updateFromRelease hanya untuk versi lebih baru', () => {
  const release = {
    tag_name: 'v1.1.0', name: 'v1.1.0', body: 'perbaikan',
    html_url: 'https://github.com/misteradotz/flow-helper-linux/releases/tag/v1.1.0',
    assets: [{ name: 'Flow-Helper-1.1.0.AppImage', browser_download_url: 'https://x/a.AppImage' }]
  };
  const info = updateFromRelease(release, '1.0.0');
  assert.equal(info.version, '1.1.0');
  assert.equal(info.downloadUrl, 'https://x/a.AppImage');
  assert.equal(updateFromRelease(release, '1.1.0'), null);
  assert.equal(updateFromRelease({ ...release, prerelease: true }, '1.0.0'), null);
  const noAsset = updateFromRelease({ ...release, assets: [] }, '1.0.0');
  assert.equal(noAsset.downloadUrl, release.html_url);
});

test('progressPercent, safeFileName, installPlan', () => {
  assert.equal(progressPercent(0, 100), 0);
  assert.equal(progressPercent(50, 100), 50);
  assert.equal(progressPercent(150, 100), 100);
  assert.equal(progressPercent(10, null), null);
  assert.equal(safeFileName('Flow-Helper-1.1.0.AppImage', '1.1.0'), 'Flow-Helper-1.1.0.AppImage');
  assert.equal(safeFileName('../../etc/passwd', '1.1.0'), 'Flow-Helper-1.1.0.AppImage');
  assert.equal(safeFileName(null, '2.0.0'), 'Flow-Helper-2.0.0.AppImage');
  assert.deepEqual(installPlan('/home/u/Muse.AppImage', '/tmp/x.AppImage'),
    { mode: 'replace-appimage', target: '/home/u/Muse.AppImage' });
  assert.deepEqual(installPlan(null, '/tmp/x.deb'),
    { mode: 'open-installer', target: '/tmp/x.deb' });
  assert.equal(installPlan('/home/u/Muse.AppImage', '/tmp/x.deb').mode, 'open-installer');
});

test('downloadFile mengikuti redirect, lapor progress, file utuh', async () => {
  const payload = Buffer.alloc(100000, 7);
  const server = http.createServer((req, res) => {
    if (req.url === '/awal') { res.writeHead(302, { Location: '/installer.AppImage' }); return res.end(); }
    res.writeHead(200, { 'Content-Length': payload.length });
    res.end(payload);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mma-update-'));
  const dest = path.join(dir, 'Muse.AppImage');
  const percents = [];
  try {
    const result = await downloadFile(
      'http://127.0.0.1:' + server.address().port + '/awal', dest,
      (_r, _t, p) => percents.push(p), payload.length);
    assert.equal(result.bytes, payload.length);
    assert.equal(fs.readFileSync(dest).length, payload.length);
    assert.equal(fs.existsSync(dest + '.part'), false);
    assert.equal(percents[percents.length - 1], 100);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('updateFromCommit: commit beda terdeteksi walau versi sama', () => {
  const commit = {
    sha: 'abc1234def5678', html_url: 'https://github.com/x/commit/abc1234',
    commit: { message: 'Perbaikan tab\n\nisi lain' }
  };
  const info = updateFromCommit(commit, '1.0.15', '1.0.15', 'lama123');
  assert.equal(info.kind, 'source');
  assert.equal(info.version, '1.0.15');
  assert.equal(info.commit, 'abc1234def5678');
  assert.equal(info.notes, 'Perbaikan tab');
  // Commit sama dengan terpasang: sudah terbaru.
  assert.equal(updateFromCommit(commit, '1.0.15', '1.0.15', 'abc1234def5678'), null);
  // Belum ada penanda (salinan folder): tawarkan sekali.
  assert.ok(updateFromCommit(commit, '1.0.15', '1.0.15', null));
  // Repo lebih tua dari aplikasi berjalan: jangan turun versi.
  assert.equal(updateFromCommit(commit, '1.0.0', '1.0.15', null), null);
  assert.equal(updateFromCommit(null, '1.0.15', '1.0.15', null), null);
});

test('checkForSourceUpdate membaca commit + versi package.json repo', async () => {
  const info = await checkForSourceUpdate('1.0.15', 'lama123', {
    fetchJson: async () => ({ sha: 'baru456', commit: { message: 'update' } }),
    fetchText: async () => JSON.stringify({ version: '1.0.16' })
  });
  assert.equal(info.version, '1.0.16');
  assert.equal(info.commit, 'baru456');
});

test('isSafeRepoPath dan planSourceFiles menolak path berbahaya', () => {
  assert.equal(isSafeRepoPath('src/main.js'), true);
  assert.equal(isSafeRepoPath('../etc/passwd'), false);
  assert.equal(isSafeRepoPath('/etc/passwd'), false);
  assert.equal(isSafeRepoPath('node_modules/electron/x'), false);
  assert.equal(isSafeRepoPath(COMMIT_MARKER), false);
  const plan = planSourceFiles({ tree: [
    { path: 'package.json', type: 'blob', mode: '100644', size: 10 },
    { path: 'src/main.js', type: 'blob', mode: '100644', size: 20 },
    { path: 'install.sh', type: 'blob', mode: '100755', size: 5 },
    { path: 'tautan', type: 'blob', mode: '120000', size: 5 },
    { path: '../jahat', type: 'blob', mode: '100644', size: 5 },
    { path: 'src', type: 'tree', mode: '040000' }
  ] });
  assert.deepEqual(plan.files.map(f => f.path),
    ['package.json', 'src/main.js', 'install.sh']);
  assert.equal(plan.files[2].executable, true);
  assert.equal(plan.totalBytes, 35);
  assert.throws(() => planSourceFiles({ tree: [] }), /tidak dikenal/);
  assert.equal(rawFileUrl('abc', 'src/main.js'),
    'https://raw.githubusercontent.com/misteradotz/flow-helper-linux/abc/src/main.js');
});

test('applySourceUpdate menimpa folder aplikasi tanpa menyentuh node_modules/file pengguna', async () => {
  const appDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fh-app-'));
  const isi = {
    'package.json': JSON.stringify({ name: 'flow-helper', version: '1.0.16' }),
    'src/main.js': "'use strict';\n// baru\n",
    'install.sh': '#!/usr/bin/env bash\necho baru\n',
    'build/icon.png': 'PNG-BARU'
  };
  try {
    fs.mkdirSync(path.join(appDir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(appDir, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(appDir, 'package.json'),
      JSON.stringify({ name: 'flow-helper', version: '1.0.15' }));
    fs.writeFileSync(path.join(appDir, 'src/main.js'), '// lama\n');
    fs.writeFileSync(path.join(appDir, 'node_modules/tetap.txt'), 'jangan disentuh');
    fs.writeFileSync(path.join(appDir, 'catatan-pengguna.txt'), 'milik pengguna');
    fs.writeFileSync(path.join(appDir, 'file-lama.js'), 'sudah dihapus di repo');
    fs.writeFileSync(path.join(appDir, FILES_MARKER),
      JSON.stringify(['package.json', 'src/main.js', 'file-lama.js']));
    const percents = [];
    const result = await applySourceUpdate({
      appDir,
      commit: 'abc123456',
      onProgress: p => percents.push(p),
      fetchJson: async () => ({ tree: Object.entries(isi).map(([p, text]) => ({
        path: p, type: 'blob',
        mode: p === 'install.sh' ? '100755' : '100644',
        size: Buffer.byteLength(text)
      })) }),
      downloadFile: async (url, dest) => {
        const repoPath = decodeURIComponent(url.split('/abc123456/')[1]);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, isi[repoPath]);
        return { path: dest, bytes: Buffer.byteLength(isi[repoPath]) };
      }
    });
    assert.equal(result.version, '1.0.16');
    assert.equal(result.packageChanged, true);
    assert.equal(fs.readFileSync(path.join(appDir, 'src/main.js'), 'utf8'), isi['src/main.js']);
    assert.equal(fs.readFileSync(path.join(appDir, 'node_modules/tetap.txt'), 'utf8'),
      'jangan disentuh');
    assert.equal(fs.readFileSync(path.join(appDir, 'catatan-pengguna.txt'), 'utf8'),
      'milik pengguna');
    // Whitelist patch: file lama di luar whitelist tidak disentuh/dihapus.
    assert.equal(fs.existsSync(path.join(appDir, 'file-lama.js')), true);
    assert.equal(readInstalledCommit(appDir), 'abc123456');
    assert.equal(percents[percents.length - 1], 100);
    assert.equal(fs.readdirSync(appDir).some(n => n.startsWith('.update-staging-')), false);
  } finally {
    fs.rmSync(appDir, { recursive: true, force: true });
  }
});

test('applySourceUpdate batal bila JS hasil unduhan rusak, aplikasi lama utuh', async () => {
  const appDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fh-app-'));
  try {
    fs.mkdirSync(path.join(appDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(appDir, 'package.json'),
      JSON.stringify({ name: 'flow-helper', version: '1.0.15' }));
    fs.writeFileSync(path.join(appDir, 'src/main.js'), '// lama utuh\n');
    await assert.rejects(applySourceUpdate({
      appDir,
      commit: 'rusak789',
      fetchJson: async () => ({ tree: [
        { path: 'package.json', type: 'blob', mode: '100644', size: 40 },
        { path: 'src/main.js', type: 'blob', mode: '100644', size: 20 }
      ] }),
      downloadFile: async (url, dest) => {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, url.endsWith('package.json')
          ? JSON.stringify({ name: 'flow-helper', version: '1.0.16' })
          : 'ini bukan javascript {{{');
        return { path: dest, bytes: 20 };
      }
    }));
    assert.equal(fs.readFileSync(path.join(appDir, 'src/main.js'), 'utf8'), '// lama utuh\n');
    assert.equal(readInstalledCommit(appDir), null);
  } finally {
    fs.rmSync(appDir, { recursive: true, force: true });
  }
});

test('relaunchArgs mempertahankan --no-sandbox dan folder aplikasi', () => {
  assert.deepEqual(
    relaunchArgs(['/usr/bin/electron', '--no-sandbox', '/home/u/flow-helper-linux'],
      '/home/u/flow-helper-linux', true),
    ['--no-sandbox', '/home/u/flow-helper-linux']);
  assert.deepEqual(
    relaunchArgs(['/usr/bin/electron', '/home/u/flow-helper-linux', '--foo'],
      '/home/u/flow-helper-linux', false),
    ['/home/u/flow-helper-linux', '--foo']);
});

test('downloadFile menolak ukuran tidak cocok dan membersihkan .part', async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Length': 4 });
    res.end('abcd');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mma-update-'));
  const dest = path.join(dir, 'Muse.AppImage');
  try {
    await assert.rejects(
      downloadFile('http://127.0.0.1:' + server.address().port + '/x', dest, null, 999),
      /ukuran unduhan tidak cocok/);
    assert.equal(fs.existsSync(dest), false);
    assert.equal(fs.existsSync(dest + '.part'), false);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('formatSize untuk status ada update n KB', () => {
  assert.equal(formatSize(0), '');
  assert.equal(formatSize(512), '1 KB');
  assert.equal(formatSize(123 * 1024), '123 KB');
  assert.equal(formatSize(1.5 * 1024 * 1024), '1,5 MB');
});

test('checkForSourceUpdate menyertakan ukuran unduhan dari pohon repo', async () => {
  const info = await checkForSourceUpdate('1.0.15', 'lama123', {
    fetchJson: async url => url.includes('/git/trees/')
      ? { tree: [
          { path: 'package.json', type: 'blob', mode: '100644', size: 100 },
          { path: 'src/main.js', type: 'blob', mode: '100644', size: 900 }
        ] }
      : { sha: 'baru456', commit: { message: 'update' } },
    fetchText: async () => JSON.stringify({ version: '1.0.16' })
  });
  assert.equal(info.size, 1000);
});
