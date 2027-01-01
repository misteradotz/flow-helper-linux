'use strict';
// Pemeriksaan statis kesamaan UI Desktop v1.0.15 (tanpa Electron GUI):
// teks, ukuran, warna kunci, dan larangan notifikasi/shortcut lain.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const html = read('src/index.html');
const app = read('src/app.js');
const main = read('src/main.js');
const preload = read('src/preload.js');

test('titlebar/ribbon Desktop: gradasi, tab Akun/Sesi/Bantuan, tombol dan caption', () => {
  assert.match(html, /linear-gradient\(90deg, #2b579a, #1f4e79\)/);
  assert.match(html, /Flow Helper Desktop/);
  assert.match(html, /created by <a href="https:\/\/facebook\.com\/clayfit"/);
  for (const label of ['Akun', 'Sesi', 'Bantuan', 'Tambah akun', 'Akun berikutnya',
    'Generate otomatis', 'Reset / Aktifkan Semua', 'Folder hasil unduhan',
    'Sesi login (file seperti kunci akun)', 'Backup Sesi', 'Restore .mmabak',
    'Cek update', 'Cara pakai', 'Unduh &amp; pasang']) {
    assert.ok(html.includes(label), label);
  }
  assert.match(html, /\.rbtn \{[^}]*width: 58px; height: 58px/);
  assert.match(html, /#update-status-wrap \{[^}]*max-width: 340px/);
});

test('sidebar/tab/status: ukuran, warna, tooltip, tombol status', () => {
  assert.match(html, /#sidebar \{ width: 270px/);
  assert.match(html, /body\.collapsed #sidebar \{ width: 56px/);
  assert.match(html, /AKUN FLOW \/ GEMINI/);
  assert.match(html, /Minimize panel akun \(Ctrl\+B\)/);
  assert.match(html, /#tabbar \{ min-height: 35px/);
  assert.match(html, /#statusbar \{ height: 34px/);
  assert.match(html, /#next-file \{ width: 190px/);
  for (const label of ['▶ Otomatis', '⏸ Pause', '■ Stop', '📂 Buka folder',
    'Nama file berikutnya']) {
    assert.ok(html.includes(label), label);
  }
  assert.ok(app.includes('Tutup tab (profil dan sesi tetap tersimpan)'));
  assert.ok(app.includes('Kredit habis — nonaktif'));
  assert.ok(app.includes('Pilih antrean'));
  assert.ok(app.includes('Email belum terbaca'));
  assert.ok(app.includes('Folder hasil unduhan: '));
});

test('dialog akun + panel antrean + cara pakai 10 langkah', () => {
  for (const label of ['Contoh: Akun Pro 1', 'nama@email.com',
    'Batas generate per akun (0 = tanpa batas)', 'Akun Pro',
    'Tanggal &amp; jam reset kredit', 'Aktifkan lagi',
    'Antrean Otomatis', 'Semua prompt (pisahkan tiap scene dengan baris ---)',
    'Awalan nama file', 'Nomor scene awal', 'Akun yang dipakai',
    '📁 Pilih folder', '▶ Mulai', 'Hapus akun?']) {
    assert.ok(html.includes(label) || app.includes(label), label);
  }
  assert.match(html, /#queue-panel \{[^}]*width: 640px; max-width: 96vw/);
  assert.match(html, /#queue-prompts \{[^}]*height: 66px/);
  assert.match(html, /#queue-accounts \{ max-height: 76px/);
  assert.match(html, /#queue-scenes \{ max-height: 96px/);
  assert.match(html, /dialog \{[^}]*width: 360px/);
  assert.match(html, /#help-dlg \{ width: 440px/);
  const help = html.split('id="help-dlg"')[1].split('</dialog>')[0];
  assert.equal((help.match(/<li>/g) || []).length, 10);
});

test('jendela 1400x860 tanpa minimum, shortcut hanya Ctrl/Cmd+B, tanpa notifikasi OS', () => {
  assert.match(main, /width: 1400, height: 860/);
  assert.ok(!/minWidth|minHeight/.test(main));
  assert.match(main, /title: 'Flow Helper Desktop'/);
  assert.match(main, /autoHideMenuBar: true/);
  assert.ok(!/new Notification|Notification\.isSupported/.test(main));
  assert.ok(!/accelerator/.test(main));
  assert.match(main, /input\.control \|\| input\.meta/);
  assert.ok(app.includes("document.addEventListener('contextmenu'"));
});

test('dialog tampil penuh di atas: webview disembunyikan, dialog di tengah', () => {
  // WebContentsView native disembunyikan sungguhan, bukan hanya 0x0.
  assert.match(main, /view\.setVisible\(visible\)/);
  assert.match(main, /const visible = id === activeId && !overlayOpen/);
  // Renderer menunggu overlay sebelum showModal.
  assert.match(app, /async function showDialog\(dlg\) \{\s*await setOverlay\(true\);/);
  // Reset margin global tidak lagi membuat dialog menempel di kiri.
  assert.match(html, /dialog \{[^}]*margin: auto;/);
});

test('preload sandbox: hanya require electron, window.flowHelper terbentuk', () => {
  // Jendela utama sandbox: true; preload sandboxed yang require modul
  // lokal gagal total sehingga semua tombol tidak bisa diklik.
  assert.match(main, /preload: path\.join\(__dirname, 'preload\.js'\),\s*\n\s*contextIsolation: true, nodeIntegration: false, sandbox: true/);
  const code = preload.split('\n').filter(l => !l.trim().startsWith('//')).join('\n');
  const requires = [...code.matchAll(/require\(\s*'([^']+)'\s*\)/g)].map(m => m[1]);
  assert.deepEqual(requires, ['electron']);
  assert.match(preload, /contextBridge\.exposeInMainWorld\('flowHelper'/);
  // Logika pratinjau inline tetap tersedia untuk renderer.
  for (const fn of ['sortAccounts', 'accountCapacity', 'modeLabel', 'previewQueue', 'formatSize']) {
    assert.ok(preload.includes(fn + ':'), fn);
  }
});
