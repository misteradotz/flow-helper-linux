'use strict';
// Pemeriksaan UI nyaman + klik: toolbar lega, update selalu terlihat,
// bounds webview terukur, dialog tidak mengunci, preload sandbox aman.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const html = read('src/index.html');
const app = read('src/app.js');
const main = read('src/main.js');
const preload = read('src/preload.js');

test('toolbar ringkas: label pendek, tanpa scroll, update tidak disembunyikan tab', () => {
  assert.match(html, /linear-gradient\(90deg,#2b579a,#1f4e79\)/);
  assert.match(html, /Flow Helper Desktop/);
  assert.match(html, /created by <a href="https:\/\/facebook\.com\/clayfit"/);
  assert.ok(!html.includes('ribbon-tab'), 'tab ribbon kecil sudah dihapus');
  assert.ok(html.includes('id="toolbar"'));
  for (const label of ['Tambah akun', 'Akun berikutnya', 'Generate otomatis',
    'Reset / Aktifkan Semua', 'Folder hasil unduhan', 'Backup Sesi',
    'Restore .mmabak', 'Cek update', 'Cara pakai', 'Unduh &amp; pasang update']) {
    assert.ok(html.includes(label), label);
  }
  assert.match(html, /\.rbtn \{ min-height:42px/);
  assert.match(html, /#toolbar \{ min-height:58px/);
  assert.match(html, /#update-status \{ max-width:260px/);
  // Toolbar tidak scroll: label terlihat pendek, nama penuh di tooltip,
  // status update menyusut, jendela sempit jadi ikon saja.
  assert.match(html, /#toolbar \{[^}]*overflow:hidden/);
  assert.ok(!/#toolbar \{[^}]*overflow-x:auto/.test(html));
  for (const short of ['<span class="lbl">Akun</span>', '<span class="lbl">Berikutnya</span>',
    '<span class="lbl">Otomatis</span>', '<span class="lbl">Reset</span>',
    '<span class="lbl">Folder</span>', '<span class="lbl">Backup</span>',
    '<span class="lbl">Restore</span>', '<span class="lbl">Bantuan</span>',
    '<span class="lbl">Update</span>', '>Pasang update</button>']) {
    assert.ok(html.includes(short), short);
  }
  assert.match(html, /@media \(max-width:1080px\) \{[\s\S]*?\.rbtn \.lbl \{ display:none; \}/);
  assert.match(html, /#update-status-wrap \{[^}]*flex:1 1 120px; min-width:0/);
  // Tombol update berada di toolbar yang sama, bukan panel tersembunyi.
  assert.ok(html.indexOf('id="check-update"') < html.indexOf('id="main"'));
  assert.ok(html.indexOf('id="install-update"') < html.indexOf('id="main"'));
});

test('sidebar/tab/status: ukuran, warna, tooltip, tombol status', () => {
  assert.match(html, /#sidebar \{ width:280px/);
  assert.match(html, /body\.collapsed #sidebar \{ width:60px/);
  assert.match(html, /AKUN FLOW \/ GEMINI/);
  assert.match(html, /Minimize panel akun \(Ctrl\+B\)/);
  assert.match(html, /#tabbar \{ min-height:42px/);
  assert.match(html, /#statusbar \{ min-height:44px/);
  assert.match(html, /#next-file \{ width:190px/);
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
    'Tanggal &amp; jam reset kredit', 'Aktifkan lagi (kredit sudah kembali)',
    'Batas scene antrean per akun (maksimal scene sekali jalan; default Gemini 5, Flow 2)',
    'Reset hitungan terpakai ke 0', 'Refresh tab akun ini', 'Coba lagi scene ini',
    'Skip akun ini, lanjut akun berikutnya',
    'Antrean Otomatis', 'Semua prompt (pisahkan tiap scene dengan baris ---)',
    'Awalan nama file', 'Nomor scene awal', 'Akun yang dipakai',
    '📁 Pilih folder', '▶ Mulai', 'Hapus akun?']) {
    assert.ok(html.includes(label) || app.includes(label), label);
  }
  assert.match(html, /#queue-panel \{[^}]*width:640px; max-width:calc\(100vw - 16px\)/);
  assert.match(html, /#queue-prompts \{[^}]*height:76px/);
  assert.match(html, /#queue-accounts \{ max-height:86px/);
  assert.match(html, /#queue-scenes \{ max-height:110px/);
  assert.match(html, /dialog \{[^}]*width:380px/);
  assert.match(html, /#help-dlg \{ width:460px/);
  const help = html.split('id="help-dlg"')[1].split('</dialog>')[0];
  assert.equal((help.match(/<li>/g) || []).length, 10);
});

test('jendela 1400x860 tanpa minimum, shortcut hanya Ctrl/Cmd+B, tanpa notifikasi OS', () => {
  assert.match(main, /width: 1400, height: 860/);
  assert.ok(!/minWidth|minHeight/.test(main));
  assert.match(main, /title: 'Flow Helper'/);
  assert.match(main, /autoHideMenuBar: true/);
  assert.ok(!/new Notification|Notification\.isSupported/.test(main));
  assert.ok(!/accelerator/.test(main));
  assert.match(main, /input\.control \|\| input\.meta/);
  assert.ok(app.includes("document.addEventListener('contextmenu'"));
});

test('dialog tampil penuh di atas: webview disembunyikan, dialog di tengah', () => {
  // WebContentsView native disembunyikan sungguhan, bukan hanya 0x0.
  assert.match(main, /view\.setVisible\(visible\)/);
  assert.match(main, /const visible = tabId === activeTabId && !overlayOpen/);
  // Renderer menunggu overlay sebelum showModal.
  assert.match(app, /async function showDialog\(dlg\) \{[\s\S]*?await setOverlay\(true\);/);
  // Reset margin global tidak lagi membuat dialog menempel di kiri.
  assert.match(html, /dialog \{[^}]*margin:auto;/);
  assert.ok(html.includes('data-close-dialog="account-dlg"'));
  assert.ok(app.includes("querySelectorAll('[data-close-dialog]')"));
  assert.ok(app.includes("dlg.addEventListener('close'"));
});

test('klik tidak diam: bounds terukur, error terlihat, semua ID/IPC tersambung', () => {
  assert.ok(app.includes('getBoundingClientRect()'));
  assert.ok(app.includes('setWebBounds(bounds)'));
  assert.ok(app.includes('ResizeObserver'));
  assert.ok(app.includes("window.addEventListener('unhandledrejection'"));
  assert.ok(app.includes('showUiError'));
  assert.ok(main.includes("ipcMain.handle('set-web-bounds'"));
  assert.ok(main.includes("win.webContents.on('preload-error'"));
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'ID HTML tidak boleh ganda');
  const refs = [...app.matchAll(/\$\('([^']+)'\)/g)].map(m => m[1]);
  assert.deepEqual([...new Set(refs.filter(id => !ids.includes(id)))], []);
  const invoked = [...preload.matchAll(/ipcRenderer\.invoke\('([^']+)'/g)].map(m => m[1]);
  const handled = [...main.matchAll(/ipcMain\.handle\('([^']+)'/g)].map(m => m[1]);
  assert.deepEqual(invoked.filter(ch => !handled.includes(ch)), []);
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
