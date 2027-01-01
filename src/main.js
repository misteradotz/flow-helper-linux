'use strict';
const { app, BrowserWindow, WebContentsView, session, ipcMain, shell, Menu, dialog, Notification, clipboard } = require('electron');
const fs = require('fs');
const path = require('path');
const { FLOW_URL, GEMINI_URL, HOME_URL, createAccount, partitionFor, sanitizeAccounts, cleanName, syncQuota, cleanDate } = require('./accounts');
const { createJobs, sanitizeQueue, markDone, reopenJob, MAX_JOBS } = require('./queue');
const { checkForUpdate, downloadFile, safeFileName, installPlan } = require('./update');
const { encryptBackup, decryptBackup, buildPayload, cookieToSetDetails, planRestore } = require('./backup');
const { sidebarWidth, normalizeSidebarCollapsed } = require('./sidebar');

let sidebarCollapsed = false;
let service = 'flow'; // 'flow' | 'gemini' — halaman yang dibuka tiap akun
let queue = []; // antrean prompt
let win = null;
let accounts = [];
let activeId = null;
let pendingUpdate = null; // info update dari GitHub Releases, bila ada
// Keadaan interface update seperti Scanly:
// idle -> downloading (progress %) -> downloaded (tawarkan restart) / error
let updateState = { phase: 'idle', percent: null, fileName: null, error: null };
let downloadedInstaller = null; // path installer baru yang sudah terunduh utuh
let pendingRestorePath = null; // file .mmabak terpilih, menunggu password
const views = new Map(); // accountId -> WebContentsView

function dataFile() { return path.join(app.getPath('userData'), 'accounts.json'); }
function settingsFile() { return path.join(app.getPath('userData'), 'settings.json'); }
function queueFile() { return path.join(app.getPath('userData'), 'queue.json'); }
function serviceUrl() { return service === 'gemini' ? GEMINI_URL : FLOW_URL; }

function loadSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    sidebarCollapsed = normalizeSidebarCollapsed(raw && raw.sidebarCollapsed);
    service = raw && raw.service === 'gemini' ? 'gemini' : 'flow';
  } catch (_) { sidebarCollapsed = false; service = 'flow'; }
}

function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify({ sidebarCollapsed, service }, null, 2));
  } catch (err) { console.error('Gagal menyimpan pengaturan:', err); }
}

function loadAccounts() {
  try {
    accounts = sanitizeAccounts(JSON.parse(fs.readFileSync(dataFile(), 'utf8')));
  } catch (_) { accounts = []; }
  if (!accounts.length) {
    accounts = [createAccount('Akun 1', [])];
    saveAccounts();
  }
  activeId = accounts[0].id;
}

function saveAccounts() {
  try {
    fs.mkdirSync(path.dirname(dataFile()), { recursive: true });
    fs.writeFileSync(dataFile(), JSON.stringify(accounts, null, 2));
  } catch (err) { console.error('Gagal menyimpan daftar akun:', err); }
}

function loadQueue() {
  try { queue = sanitizeQueue(JSON.parse(fs.readFileSync(queueFile(), 'utf8'))); }
  catch (_) { queue = []; }
}

function saveQueue() {
  try {
    fs.mkdirSync(path.dirname(queueFile()), { recursive: true });
    fs.writeFileSync(queueFile(), JSON.stringify(queue, null, 2));
  } catch (err) { console.error('Gagal menyimpan antrean prompt:', err); }
}

function publicState() {
  return {
    accounts: accounts.map(a => ({ ...a, opened: views.has(a.id) })),
    activeId,
    version: app.getVersion(),
    update: pendingUpdate,
    updateState,
    sidebarCollapsed,
    service,
    queue
  };
}

function pushState() {
  if (win && !win.isDestroyed()) win.webContents.send('state', publicState());
}

function layout() {
  if (!win || win.isDestroyed()) return;
  const [w, h] = win.getContentSize();
  const sidebar = sidebarWidth(sidebarCollapsed);
  for (const [id, view] of views) {
    if (id === activeId) view.setBounds({ x: sidebar, y: 0, width: Math.max(0, w - sidebar), height: h });
    else view.setBounds({ x: sidebar, y: 0, width: 0, height: 0 });
  }
}

function wireWebContents(wc, account) {
  // Jendela popup (mis. login Google) dibuka dengan sesi partition akun yang
  // sama, supaya loginnya masuk ke akun itu, bukan akun lain.
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520, height: 680, autoHideMenuBar: true,
          webPreferences: { partition: partitionFor(account), contextIsolation: true, nodeIntegration: false }
        }
      };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (event, url) => {
    if (!/^https?:\/\//i.test(url)) { event.preventDefault(); shell.openExternal(url); }
  });
  wc.on('did-start-loading', () => sendStatus(account.id, 'Memuat…'));
  wc.on('did-stop-loading', () => sendStatus(account.id, 'Siap'));
  wc.on('did-fail-load', (_e, code, desc, _url, isMainFrame) => {
    if (isMainFrame && code !== -3) sendStatus(account.id, 'Gagal memuat: ' + desc);
  });
}

function sendStatus(id, text) {
  if (win && !win.isDestroyed()) win.webContents.send('account-status', { id, text });
}

function getOrCreateView(account) {
  let view = views.get(account.id);
  if (view) return view;
  const ses = session.fromPartition(partitionFor(account));
  ses.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(['notifications', 'media', 'clipboard-sanitized-write'].includes(permission));
  });
  view = new WebContentsView({
    webPreferences: { partition: partitionFor(account), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  views.set(account.id, view);
  win.contentView.addChildView(view);
  wireWebContents(view.webContents, account);
  view.webContents.loadURL(serviceUrl());
  return view;
}

function activate(id) {
  const account = accounts.find(a => a.id === id);
  if (!account) return;
  activeId = id;
  account.lastOpenedAt = new Date().toISOString();
  saveAccounts();
  const view = getOrCreateView(account);
  layout();
  view.webContents.focus();
  pushState();
}

function closeView(id) {
  const view = views.get(id);
  if (!view) return;
  try { win.contentView.removeChildView(view); } catch (_) { /* abaikan */ }
  try { view.webContents.close(); } catch (_) { /* abaikan */ }
  views.delete(id);
}

async function removeAccount(id) {
  const idx = accounts.findIndex(a => a.id === id);
  if (idx < 0) return;
  const account = accounts[idx];
  closeView(id);
  // Hapus cookie/data login akun ini dari perangkat.
  try {
    const ses = session.fromPartition(partitionFor(account));
    await ses.clearStorageData();
    await ses.clearCache();
  } catch (_) { /* abaikan */ }
  accounts.splice(idx, 1);
  if (!accounts.length) accounts = [createAccount('Akun 1', [])];
  saveAccounts();
  if (activeId === id) activate(accounts[0].id); else { layout(); pushState(); }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 900, minHeight: 560,
    title: 'Flow Helper',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    autoHideMenuBar: true,
    backgroundColor: '#eef5fc',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true
    }
  });
  win.loadFile(path.join(__dirname, 'index.html'));
  win.on('resize', layout);
  win.webContents.once('did-finish-load', () => {
    activate(activeId);
    runUpdateCheck(false); // cek update otomatis saat aplikasi dibuka
  });
  win.on('closed', () => { win = null; });
}

// Cek versi baru di GitHub Releases; gagal jaringan diabaikan diam-diam
// kecuali diminta manual dari tombol Cek Update.
async function runUpdateCheck(manual) {
  try {
    const info = await checkForUpdate(app.getVersion());
    if (info && (!pendingUpdate || pendingUpdate.version !== info.version)) {
      pendingUpdate = info;
      if (Notification.isSupported()) {
        const n = new Notification({
          title: 'Flow Helper v' + info.version + ' tersedia',
          body: 'Buka aplikasi lalu klik Update untuk memasangnya.'
        });
        n.on('click', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
        n.show();
      }
    } else if (info) {
      pendingUpdate = info;
    }
    pushState();
    return { ok: true, update: pendingUpdate };
  } catch (err) {
    if (manual) console.error('Cek update gagal:', err.message);
    return { ok: false, error: err.message, update: pendingUpdate };
  }
}

// Klik Update: unduh installer baru di dalam aplikasi dengan progress,
// seperti Scanly. Akun/sesi di folder data aplikasi tidak disentuh.
async function startUpdate() {
  if (!pendingUpdate || updateState.phase === 'downloading') return publicState();
  if (!pendingUpdate.fileName) { // rilis tanpa aset installer: buka halamannya
    shell.openExternal(pendingUpdate.pageUrl);
    return publicState();
  }
  const fileName = safeFileName(pendingUpdate.fileName, pendingUpdate.version);
  const dest = path.join(app.getPath('userData'), 'updates', fileName);
  updateState = { phase: 'downloading', percent: 0, fileName, error: null };
  pushState();
  try {
    const result = await downloadFile(pendingUpdate.downloadUrl, dest,
      (_received, _total, percent) => {
        updateState = { ...updateState, percent };
        pushState();
      }, pendingUpdate.size);
    downloadedInstaller = result.path;
    updateState = { phase: 'downloaded', percent: 100, fileName, error: null };
    if (Notification.isSupported()) {
      new Notification({
        title: 'Update Flow Helper siap',
        body: 'Klik Restart Sekarang di aplikasi untuk memasang v' + pendingUpdate.version + '.'
      }).show();
    }
  } catch (err) {
    downloadedInstaller = null;
    updateState = { phase: 'error', percent: null, fileName, error: err.message };
  }
  pushState();
  return publicState();
}

// Klik Restart: pasang installer yang sudah terunduh lalu jalankan ulang.
// Data akun/sesi tetap di folder data aplikasi, tidak ikut diganti.
async function restartToInstall() {
  if (!downloadedInstaller || !fs.existsSync(downloadedInstaller)) return publicState();
  const plan = installPlan(process.env.APPIMAGE, downloadedInstaller);
  if (plan.mode === 'replace-appimage') {
    try {
      const tmp = plan.target + '.new';
      fs.copyFileSync(downloadedInstaller, tmp);
      fs.chmodSync(tmp, 0o755);
      fs.renameSync(tmp, plan.target); // proses lama tetap jalan dari inode lama
      app.relaunch({ execPath: plan.target });
      app.exit(0);
      return publicState();
    } catch (err) {
      updateState = { ...updateState, phase: 'error', error: 'Gagal mengganti AppImage: ' + err.message };
      pushState();
      return publicState();
    }
  }
  // Paket .deb / cara pasang lain: buka installer sistem, tutup aplikasi
  // ini supaya installer bisa menimpa yang lama.
  const err = await shell.openPath(downloadedInstaller);
  if (err) {
    updateState = { ...updateState, phase: 'error', error: 'Gagal membuka installer: ' + err };
    pushState();
    return publicState();
  }
  setTimeout(() => app.quit(), 800);
  return publicState();
}

// Backup semua akun + cookie sesinya ke file .mmabak terenkripsi password
// (scrypt + AES-256-GCM, skema sama dengan versi desktop). Password hanya
// dipakai lokal untuk enkripsi, tidak disimpan di mana pun.
async function backupSessions(password) {
  const accountsWithCookies = [];
  let cookieCount = 0;
  for (const account of accounts) {
    const ses = session.fromPartition(partitionFor(account));
    let cookies = [];
    try { cookies = await ses.cookies.get({}); } catch (_) { cookies = []; }
    cookieCount += cookies.length;
    accountsWithCookies.push({ account, cookies });
  }
  const payload = buildPayload(accountsWithCookies, app.getVersion());
  const text = encryptBackup(payload, password); // melempar bila password lemah
  const now = new Date();
  const stamp = now.getFullYear() + String(now.getMonth() + 1).padStart(2, '0') +
    String(now.getDate()).padStart(2, '0') + '-' +
    String(now.getHours()).padStart(2, '0') + String(now.getMinutes()).padStart(2, '0');
  const result = await dialog.showSaveDialog(win, {
    title: 'Simpan backup sesi Flow Helper',
    defaultPath: path.join(app.getPath('documents'), 'flow-helper-backup-' + stamp + '.mmabak'),
    filters: [{ name: 'Backup Flow Helper', extensions: ['mmabak'] }]
  });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true, message: 'Backup dibatalkan.' };
  fs.writeFileSync(result.filePath, text, { encoding: 'utf8', mode: 0o600 });
  return {
    ok: true,
    profiles: payload.profiles.length,
    cookies: cookieCount,
    message: 'Backup tersimpan: ' + payload.profiles.length + ' akun, ' + cookieCount +
      ' cookie, terenkripsi password. Simpan file dan passwordnya baik-baik.'
  };
}

async function pickRestoreFile() {
  const result = await dialog.showOpenDialog(win, {
    title: 'Pilih file backup .mmabak',
    properties: ['openFile'],
    filters: [
      { name: 'Backup Flow Helper', extensions: ['mmabak'] },
      { name: 'Semua file', extensions: ['*'] }
    ]
  });
  if (result.canceled || !result.filePaths.length) {
    pendingRestorePath = null;
    return { ok: false, canceled: true, message: 'Restore dibatalkan.' };
  }
  pendingRestorePath = result.filePaths[0];
  return { ok: true, fileName: path.basename(pendingRestorePath) };
}

// Buka Flow untuk akun hasil restore dan tunggu halamannya termuat, sebagai
// verifikasi sesi terpasang. Status login akhir tetap ditentukan server
// Google (sesi pindahan bisa saja ditolak dan meminta login ulang).
function verifyOpenFlow(account) {
  activate(account.id);
  const view = views.get(account.id);
  if (!view) return Promise.resolve({ verified: false, detail: 'Jendela akun tidak terbuka.' });
  const wc = view.webContents;
  return new Promise(resolve => {
    let done = false;
    const finish = (verified, detail) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ verified, detail, url: wc.getURL() });
    };
    const timer = setTimeout(
      () => finish(false, 'Halaman Flow belum termuat dalam 25 detik (periksa internet).'), 25000);
    wc.once('did-finish-load', () => finish(true, 'Halaman Flow terbuka.'));
    wc.once('did-fail-load', (_e, code, desc, _url, isMainFrame) => {
      if (isMainFrame && code !== -3) finish(false, 'Halaman Flow gagal dimuat: ' + desc);
    });
    if (!wc.isLoading() && /^https:/i.test(wc.getURL())) finish(true, 'Halaman Flow terbuka.');
  });
}

// Restore .mmabak: dekripsi lokal dengan password pengguna, pasang cookie
// ke partition per profil, flush, lalu buka Flow untuk verifikasi.
// Akun dengan id sama sesinya ditimpa; akun lama di luar backup tidak
// dihapus (kecuali akun bawaan tunggal yang masih kosong).
async function restoreSessions(password) {
  if (!pendingRestorePath) return { ok: false, message: 'Pilih file backup dulu.' };
  const stat = fs.statSync(pendingRestorePath);
  if (stat.size > 50 * 1024 * 1024) return { ok: false, message: 'File backup terlalu besar (maks 50 MB).' };
  const raw = fs.readFileSync(pendingRestorePath, 'utf8');
  const { payload, stats } = decryptBackup(raw, password); // password salah -> throw
  const entries = planRestore(payload, accounts);
  if (!entries.length) return { ok: false, message: 'Backup tidak berisi profil akun.' };

  // Akun bawaan tunggal yang belum pernah login: buang supaya hasil restore
  // bersih, bukan bertambah satu akun kosong.
  let removeDefault = null;
  if (accounts.length === 1 && !entries.some(e => e.account.id === accounts[0].id)) {
    try {
      const existing = await session.fromPartition(partitionFor(accounts[0])).cookies.get({});
      if (!existing.length) removeDefault = accounts[0];
    } catch (_) { /* abaikan */ }
  }

  let installed = 0, failed = 0, skipped = 0;
  for (const entry of entries) {
    closeView(entry.account.id);
    const ses = session.fromPartition(partitionFor(entry.account));
    try { await ses.clearStorageData(); } catch (_) { /* abaikan */ }
    try { await ses.clearCache(); } catch (_) { /* abaikan */ }
    for (const cookie of entry.cookies) {
      const details = cookieToSetDetails(cookie);
      if (!details) { skipped++; continue; }
      try { await ses.cookies.set(details); installed++; }
      catch (_) { failed++; }
    }
    try { await ses.cookies.flushStore(); } catch (_) { /* abaikan */ }
  }

  for (const entry of entries) syncQuota(entry.account);
  for (const entry of entries) {
    const idx = accounts.findIndex(a => a.id === entry.account.id);
    if (idx >= 0) accounts[idx] = entry.account; else accounts.push(entry.account);
  }
  if (removeDefault) {
    closeView(removeDefault.id);
    accounts = accounts.filter(a => a.id !== removeDefault.id);
    try {
      const ses = session.fromPartition(partitionFor(removeDefault));
      await ses.clearStorageData();
      await ses.clearCache();
    } catch (_) { /* abaikan */ }
  }
  saveAccounts();
  pendingRestorePath = null;

  const check = await verifyOpenFlow(entries[0].account);
  pushState();
  const truncated = stats.profilesTruncated + stats.sessionsTruncated +
    stats.cookiesTruncated + stats.cookiesDropped;
  return {
    ok: true,
    profiles: entries.length,
    newAccounts: entries.filter(e => e.isNew).length,
    updatedAccounts: entries.filter(e => !e.isNew).length,
    cookiesInstalled: installed,
    cookiesFailed: failed,
    cookiesSkipped: skipped,
    verified: check.verified,
    state: publicState(),
    message: 'Restore selesai: ' + entries.length + ' akun (' +
      entries.filter(e => e.isNew).length + ' baru, ' +
      entries.filter(e => !e.isNew).length + ' diperbarui), ' + installed +
      ' cookie terpasang' +
      (failed ? ', ' + failed + ' gagal' : '') +
      (skipped ? ', ' + skipped + ' kedaluwarsa dilewati' : '') +
      (truncated ? ', ' + truncated + ' data berlebih dipotong' : '') +
      '. ' + check.detail +
      (check.verified ? ' Periksa akun sudah login; bila diminta login lagi, sesi dari backup ditolak server.' : '')
  };
}

ipcMain.handle('backup-sessions', async (_e, password) => {
  try { return await backupSessions(password); }
  catch (err) { return { ok: false, message: err.message }; }
});
ipcMain.handle('restore-pick-file', async () => {
  try { return await pickRestoreFile(); }
  catch (err) { return { ok: false, message: err.message }; }
});
ipcMain.handle('restore-sessions', async (_e, password) => {
  try { return await restoreSessions(password); }
  catch (err) { return { ok: false, message: err.message }; }
});
ipcMain.handle('restore-cancel', () => { pendingRestorePath = null; return { ok: true }; });

ipcMain.handle('get-state', () => publicState());
ipcMain.handle('toggle-sidebar', () => {
  sidebarCollapsed = !sidebarCollapsed;
  saveSettings();
  layout();
  pushState();
  return publicState();
});
ipcMain.handle('check-update', () => runUpdateCheck(true));
ipcMain.handle('start-update', () => startUpdate());
ipcMain.handle('restart-update', () => restartToInstall());
ipcMain.handle('activate', (_e, id) => { activate(id); return publicState(); });
ipcMain.handle('add-account', (_e, name) => {
  const account = createAccount(name, accounts);
  accounts.push(account);
  saveAccounts();
  activate(account.id);
  return publicState();
});
ipcMain.handle('rename-account', (_e, id, name) => {
  const account = accounts.find(a => a.id === id);
  if (account) { account.name = cleanName(name, account.name); saveAccounts(); }
  pushState();
  return publicState();
});
ipcMain.handle('remove-account', async (_e, id) => { await removeAccount(id); return publicState(); });
ipcMain.handle('reload-active', () => {
  const view = views.get(activeId);
  if (view) view.webContents.reload();
});
ipcMain.handle('home-active', () => {
  const view = views.get(activeId);
  if (view) view.webContents.loadURL(serviceUrl());
});
ipcMain.handle('open-service', (_e, name) => {
  service = name === 'gemini' ? 'gemini' : 'flow';
  saveSettings();
  const view = views.get(activeId);
  if (view) view.webContents.loadURL(serviceUrl());
  pushState();
  return publicState();
});
ipcMain.handle('open-external-active', () => {
  const view = views.get(activeId);
  if (view) shell.openExternal(view.webContents.getURL() || serviceUrl());
});

// Antrean prompt: tambah (banyak sekaligus dipisah ---), salin, tandai
// selesai (hitungan generate akun aktif bertambah), buka lagi, hapus.
ipcMain.handle('add-jobs', (_e, input) => {
  const jobs = createJobs(input || {});
  queue = queue.concat(jobs).slice(0, MAX_JOBS);
  saveQueue();
  pushState();
  return publicState();
});
ipcMain.handle('remove-job', (_e, id) => {
  queue = queue.filter(j => j.id !== id);
  saveQueue();
  pushState();
  return publicState();
});
ipcMain.handle('clear-done-jobs', () => {
  queue = queue.filter(j => !j.done);
  saveQueue();
  pushState();
  return publicState();
});
ipcMain.handle('copy-prompt', (_e, id) => {
  const job = queue.find(j => j.id === id);
  if (!job) return { ok: false };
  clipboard.writeText(job.prompt);
  return { ok: true };
});
ipcMain.handle('mark-done-job', (_e, id) => {
  const account = accounts.find(a => a.id === activeId);
  const job = markDone(queue, id, account ? account.name : null);
  if (job && account) {
    account.generateCount = (account.generateCount || 0) + 1;
    syncQuota(account);
    saveAccounts();
  }
  saveQueue();
  pushState();
  return publicState();
});
ipcMain.handle('reopen-job', (_e, id) => {
  reopenJob(queue, id);
  saveQueue();
  pushState();
  return publicState();
});
// Kredit habis: catat tanggal reset akun aktif (atau hapus catatannya).
ipcMain.handle('set-credit-reset', (_e, date) => {
  const account = accounts.find(a => a.id === activeId);
  if (account) {
    account.creditResetAt = cleanDate(date);
    syncQuota(account);
    saveAccounts();
  }
  pushState();
  return publicState();
});
ipcMain.handle('reset-generate-count', () => {
  const account = accounts.find(a => a.id === activeId);
  if (account) {
    account.generateCount = 0;
    account.creditResetAt = null;
    syncQuota(account);
    saveAccounts();
  }
  pushState();
  return publicState();
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    loadSettings();
    loadAccounts();
    loadQueue();
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
