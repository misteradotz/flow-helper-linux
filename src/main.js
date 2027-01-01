'use strict';
const { app, BrowserWindow, WebContentsView, session, ipcMain, shell, Menu, dialog, Notification, clipboard } = require('electron');
const fs = require('fs');
const path = require('path');
const { FLOW_URL, GEMINI_URL, HOME_URL, createAccount, partitionFor, sanitizeAccounts, cleanName, syncQuota, cleanDate } = require('./accounts');
const { createJobs, sanitizeQueue, markDone, reopenJob, MAX_JOBS } = require('./queue');
const { checkForUpdate, checkForSourceUpdate, applySourceUpdate, readInstalledCommit,
  relaunchArgs, downloadFile, safeFileName, installPlan } = require('./update');
const { execFile } = require('child_process');
const { encryptBackup, decryptBackup, buildPayload, cookieToSetDetails, planRestore } = require('./backup');
const { normalizeSidebarCollapsed, contentBounds } = require('./sidebar');
const { sanitizeTabIds, openTab, closeTab } = require('./tabs');
const { migrateUserData } = require('./userdata');
const { persistentDetails } = require('./session-persist');
const autoLogic = require('./auto');
const { inspectScript, pasteScript, clickGenerateScript, clickDownloadScript } = require('./auto-page');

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
let sourceUpdateReady = false; // update dari repo main sudah terpasang, tinggal restart
const APP_DIR = path.join(__dirname, '..');
let pendingRestorePath = null; // file .mmabak terpilih, menunggu password
const views = new Map(); // accountId -> WebContentsView (satu tab per akun)
let tabIds = []; // urutan tab akun yang terbuka
let overlayOpen = false; // modal/dialog renderer terbuka -> webview disembunyikan
let outputFolder = null; // folder hasil download Antrean Otomatis
let auto = autoLogic.createAutoState();
let autoControl = null; // {runId, stop, paused, attentionResolve, blocked:Set, attempted:Set}
let downloadExpectation = null; // download otomatis yang sedang ditunggu
const wiredSessions = new Set();

function dataFile() { return path.join(app.getPath('userData'), 'accounts.json'); }
function settingsFile() { return path.join(app.getPath('userData'), 'settings.json'); }
function queueFile() { return path.join(app.getPath('userData'), 'queue.json'); }
function serviceUrl() { return service === 'gemini' ? GEMINI_URL : FLOW_URL; }

let savedTabIds = [];
let savedActiveId = null;
function loadSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    sidebarCollapsed = normalizeSidebarCollapsed(raw && raw.sidebarCollapsed);
    service = raw && raw.service === 'gemini' ? 'gemini' : 'flow';
    savedTabIds = Array.isArray(raw && raw.tabIds) ? raw.tabIds : [];
    savedActiveId = raw && typeof raw.activeId === 'string' ? raw.activeId : null;
    outputFolder = raw && typeof raw.outputFolder === 'string' && raw.outputFolder
      ? raw.outputFolder : null;
  } catch (_) {
    sidebarCollapsed = false; service = 'flow';
    savedTabIds = []; savedActiveId = null; outputFolder = null;
  }
}

function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify({ sidebarCollapsed, service, tabIds, activeId, outputFolder }, null, 2));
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
  tabIds = sanitizeTabIds(savedTabIds, accounts);
  activeId = accounts.some(a => a.id === savedActiveId) ? savedActiveId : accounts[0].id;
  if (!tabIds.includes(activeId)) tabIds = openTab(tabIds, activeId);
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
    queue,
    tabIds,
    outputFolder,
    auto
  };
}

function pushState() {
  if (win && !win.isDestroyed()) win.webContents.send('state', publicState());
}

function layout() {
  if (!win || win.isDestroyed()) return;
  const [w, h] = win.getContentSize();
  const bounds = contentBounds({ width: w, height: h, sidebarCollapsed, overlay: overlayOpen });
  for (const [id, view] of views) {
    if (id === activeId && !overlayOpen) view.setBounds(bounds);
    else view.setBounds({ x: bounds.x, y: bounds.y, width: 0, height: 0 });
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

// Sesi partition persist per akun: izin, cookie sesi jadi persisten,
// dan penangkap download (otomatis maupun manual ke folder hasil).
function ensureSession(account) {
  const ses = session.fromPartition(partitionFor(account));
  if (wiredSessions.has(account.id)) return ses;
  wiredSessions.add(account.id);
  ses.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(['notifications', 'media', 'clipboard-sanitized-write'].includes(permission));
  });
  ses.cookies.on('changed', (_e, cookie, _cause, removed) => {
    if (removed) return;
    const details = persistentDetails(cookie);
    if (details) ses.cookies.set(details).catch(() => { /* abaikan */ });
  });
  ses.on('will-download', (_e, item) => {
    const exp = downloadExpectation;
    if (exp && exp.accountId === account.id && !exp.claimed) {
      exp.claimed = true;
      exp.item = item;
      try {
        fs.mkdirSync(outputFolder, { recursive: true });
        const ext = path.extname(item.getFilename() || '');
        const name = autoLogic.uniqueFileName(
          fs.readdirSync(outputFolder), autoLogic.resultFileName(exp.job, ext));
        exp.savePath = path.join(outputFolder, name);
        item.setSavePath(exp.savePath);
      } catch (err) { exp.error = err; }
      item.once('done', (_ev, state) => {
        if (exp.resolve) exp.resolve({ ok: state === 'completed', state, path: exp.savePath });
      });
      return;
    }
    // Download manual: simpan ke folder hasil bila sudah dipilih.
    if (outputFolder) {
      try {
        fs.mkdirSync(outputFolder, { recursive: true });
        const name = autoLogic.uniqueFileName(
          fs.readdirSync(outputFolder), item.getFilename() || 'unduhan');
        item.setSavePath(path.join(outputFolder, name));
      } catch (_) { /* biarkan dialog bawaan */ }
    }
  });
  return ses;
}

async function flushSessions() {
  await Promise.all(accounts.map(async account => {
    try {
      const ses = session.fromPartition(partitionFor(account));
      await ses.cookies.flushStore();
      if (ses.flushStorageData) ses.flushStorageData();
    } catch (_) { /* abaikan */ }
  }));
}

function getOrCreateView(account) {
  let view = views.get(account.id);
  if (view) return view;
  ensureSession(account);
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
  tabIds = openTab(tabIds, id);
  saveSettings();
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

function closeAccountTab(id) {
  closeView(id);
  const result = closeTab(tabIds, id, activeId);
  tabIds = result.tabs;
  if (result.activeId && result.activeId !== activeId) {
    activate(result.activeId);
  } else {
    if (!result.activeId) activeId = null;
    saveSettings();
    layout();
    pushState();
  }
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
  tabIds = tabIds.filter(t => t !== id);
  if (!accounts.length) accounts = [createAccount('Akun 1', [])];
  saveAccounts();
  if (activeId === id) activate(accounts[0].id);
  else { saveSettings(); layout(); pushState(); }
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

// Cek update; gagal jaringan diabaikan diam-diam kecuali diminta
// manual dari tombol Update. Terpasang dari folder (Chromebook):
// cek commit terbaru branch main repo, jadi update kode langsung
// terdeteksi tanpa menunggu rilis dan tanpa git pull manual.
// Terpasang sebagai paket AppImage/.deb: cek GitHub Releases.
async function runUpdateCheck(manual) {
  try {
    const info = app.isPackaged
      ? await checkForUpdate(app.getVersion())
      : await checkForSourceUpdate(app.getVersion(), readInstalledCommit(APP_DIR));
    const key = u => u ? (u.version + ':' + (u.commit || '')) : null;
    if (info && key(pendingUpdate) !== key(info)) {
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
    } else if (!sourceUpdateReady && updateState.phase !== 'downloaded') {
      pendingUpdate = null; // sudah terbaru
    }
    pushState();
    return { ok: true, update: pendingUpdate };
  } catch (err) {
    if (manual) console.error('Cek update gagal:', err.message);
    return { ok: false, error: err.message, update: pendingUpdate };
  }
}

function runCommand(command, args, cwd, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { cwd, timeout: timeoutMs || 120000 },
      (err, stdout, stderr) => {
        if (err) reject(new Error(String(stderr || err.message).trim().slice(0, 300)));
        else resolve(stdout);
      });
  });
}

// Klik Update (terpasang dari folder): unduh file terbaru branch main
// langsung dari GitHub, timpa folder aplikasi, segarkan ikon/shortcut
// sendiri, lalu tawarkan Restart. Tanpa git pull / install.sh manual.
// Akun/sesi di folder data aplikasi tidak disentuh.
async function startSourceUpdate() {
  updateState = { phase: 'downloading', percent: 0, fileName: null, error: null };
  pushState();
  try {
    const result = await applySourceUpdate({
      appDir: APP_DIR,
      commit: pendingUpdate.commit,
      onProgress: percent => {
        updateState = { ...updateState, percent };
        pushState();
      }
    });
    updateState = { phase: 'installing', percent: 100, fileName: null, error: null };
    pushState();
    // Kebutuhan aplikasi berubah: pasang ulang sendiri. Ikon/shortcut
    // disegarkan sendiri lewat install.sh. Kegagalan di tahap ini
    // tidak membatalkan update file yang sudah terpasang.
    let warning = null;
    try {
      if (result.packageChanged) {
        await runCommand('npm', ['install', '--no-audit', '--no-fund'], APP_DIR, 600000);
      }
      if (fs.existsSync(path.join(APP_DIR, 'install.sh'))) {
        await runCommand('bash', ['install.sh'], APP_DIR, 600000);
      }
    } catch (err) {
      warning = 'File update terpasang, tapi penyegaran shortcut/kebutuhan gagal: ' + err.message;
    }
    sourceUpdateReady = true;
    updateState = { phase: 'downloaded', percent: 100, fileName: null, error: warning };
    if (Notification.isSupported()) {
      new Notification({
        title: 'Update Flow Helper siap',
        body: 'Klik Restart Sekarang di aplikasi untuk memakai v' + pendingUpdate.version + ' terbaru.'
      }).show();
    }
  } catch (err) {
    sourceUpdateReady = false;
    updateState = { phase: 'error', percent: null, fileName: null, error: err.message };
  }
  pushState();
  return publicState();
}

// Klik Update: unduh update di dalam aplikasi dengan progress,
// seperti Scanly. Akun/sesi di folder data aplikasi tidak disentuh.
async function startUpdate() {
  if (!pendingUpdate || updateState.phase === 'downloading' ||
      updateState.phase === 'installing') return publicState();
  if (pendingUpdate.kind === 'source') return startSourceUpdate();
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

// Klik Restart: jalankan ulang aplikasi memakai file yang baru.
// Data akun/sesi tetap di folder data aplikasi, tidak ikut diganti.
async function restartToInstall() {
  if (sourceUpdateReady) {
    await flushSessions();
    app.relaunch({
      execPath: process.execPath,
      args: relaunchArgs(process.argv, APP_DIR,
        app.commandLine.hasSwitch('no-sandbox'))
    });
    app.exit(0);
    return publicState();
  }
  if (!downloadedInstaller || !fs.existsSync(downloadedInstaller)) return publicState();
  const plan = installPlan(process.env.APPIMAGE, downloadedInstaller);
  if (plan.mode === 'replace-appimage') {
    try {
      const tmp = plan.target + '.new';
      fs.copyFileSync(downloadedInstaller, tmp);
      fs.chmodSync(tmp, 0o755);
      fs.renameSync(tmp, plan.target); // proses lama tetap jalan dari inode lama
      await flushSessions();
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
  await flushSessions();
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

// ---------- Antrean Otomatis (samakan Desktop v1.0.15) ----------
// Alur per job: buka tab akun -> tempel prompt -> klik Generate sekali
// -> tunggu hasil -> download otomatis sekali bila kandidatnya jelas
// -> simpan ke folder hasil dengan nama scene. Maks 2 sukses per akun
// per jalan, jeda 10 detik antar job. Kredit habis: pindah akun.
// Login/captcha/download tidak jelas: berhenti minta bantuan (attention)
// dan TIDAK mengulang Generate/download sendiri.
function logAuto(text) {
  autoLogic.autoLog(auto, text);
  pushState();
}
function setAutoStage(stage, job, account) {
  auto.stage = stage;
  auto.currentJobId = job ? job.id : null;
  auto.currentAccountId = account ? account.id : null;
  pushState();
}
class AutoStop extends Error {}
function checkStop(control) { if (control.stop) throw new AutoStop('dihentikan'); }
async function sleepAuto(control, ms) {
  let left = ms;
  while (left > 0) {
    checkStop(control);
    if (control.paused) { await new Promise(r => setTimeout(r, 300)); continue; }
    const step = Math.min(250, left);
    await new Promise(r => setTimeout(r, step));
    left -= step;
  }
  checkStop(control);
}
// Berhenti minta bantuan pengguna. Resolve: 'resume' | 'done' | 'skip' | 'stop'
function waitAttention(control, message) {
  auto.phase = 'attention';
  logAuto(message);
  if (Notification.isSupported()) {
    new Notification({ title: 'Flow Helper perlu bantuan', body: message }).show();
  }
  return new Promise(resolve => { control.attentionResolve = resolve; })
    .then(action => {
      control.attentionResolve = null;
      if (action === 'stop' || control.stop) throw new AutoStop('dihentikan');
      auto.phase = control.paused ? 'paused' : 'running';
      pushState();
      return action;
    });
}
function waitForLoad(wc, timeoutMs) {
  if (!wc.isLoading()) return Promise.resolve(true);
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(false), timeoutMs || 30000);
    wc.once('did-stop-loading', () => { clearTimeout(timer); resolve(true); });
  });
}
async function inspectView(view) {
  try { return await view.webContents.executeJavaScript(inspectScript(), true); }
  catch (_) { return null; }
}

async function processAutoJob(control, account, job) {
  job.autoStatus = 'berjalan';
  saveQueue();
  setAutoStage('membuka', job, account);
  logAuto('Membuka tab ' + account.name + ' untuk ' +
    (job.title || 'prompt') + (job.scene ? ' Scene ' + job.scene : '') + '…');
  activate(account.id);
  const view = views.get(account.id);
  if (!view) return 'gagal';
  const wc = view.webContents;
  if (!/^https:/i.test(wc.getURL())) wc.loadURL(serviceUrl());
  await waitForLoad(wc);
  await sleepAuto(control, 1200);

  // Periksa keadaan halaman; login/captcha menunggu tangan pengguna,
  // kredit habis langsung pindah akun (job tetap pending untuk akun lain).
  let info = await inspectView(view);
  for (;;) {
    checkStop(control);
    const state = info ? autoLogic.detectPageState(info) : 'ready';
    if (state === 'credit') {
      job.autoStatus = null; saveQueue();
      logAuto('Kredit ' + account.name + ' terdeteksi habis. Pindah akun berikutnya.');
      return 'kredit';
    }
    if (state === 'login' || state === 'captcha') {
      job.autoStatus = 'perlu-bantuan'; saveQueue();
      const action = await waitAttention(control,
        (state === 'captcha' ? 'Captcha' : 'Login') + ' terdeteksi di tab ' +
        account.name + '. Selesaikan di halaman (tombol Lihat halaman), lalu klik Lanjut.');
      if (action === 'skip') { job.autoStatus = null; saveQueue(); return 'lewati'; }
      if (action === 'done') return 'manual-done';
      await waitForLoad(wc);
      info = await inspectView(view);
      continue;
    }
    break;
  }

  const beforeKeys = info && info.downloads ? info.downloads.map(d => d.key) : [];

  // Tempel prompt otomatis.
  setAutoStage('menempel', job, account);
  for (;;) {
    checkStop(control);
    let pasted = null;
    try { pasted = await wc.executeJavaScript(pasteScript(job.prompt), true); }
    catch (_) { pasted = null; }
    if (pasted && pasted.ok) break;
    job.autoStatus = 'perlu-bantuan'; saveQueue();
    const action = await waitAttention(control,
      'Kotak prompt tidak ditemukan di tab ' + account.name +
      '. Buka halaman Flow yang benar (Lihat halaman), lalu klik Lanjut untuk mencoba tempel lagi.');
    if (action === 'skip') { job.autoStatus = null; saveQueue(); return 'lewati'; }
    if (action === 'done') return 'manual-done';
    await waitForLoad(wc);
  }
  logAuto('Prompt tertempel di tab ' + account.name + '.');
  await sleepAuto(control, 800);

  // Klik Generate tepat sekali.
  setAutoStage('generate', job, account);
  let clicked = null;
  try { clicked = await wc.executeJavaScript(clickGenerateScript(), true); }
  catch (_) { clicked = null; }
  if (!clicked || !clicked.ok) {
    job.autoStatus = 'perlu-bantuan'; saveQueue();
    const action = await waitAttention(control,
      'Tombol Generate tidak ditemukan/aktif di tab ' + account.name +
      '. Klik Generate sendiri di halaman, lalu klik Lanjut; aplikasi hanya menunggu hasil dan download.');
    if (action === 'skip') { job.autoStatus = null; saveQueue(); return 'lewati'; }
    if (action === 'done') return 'manual-done';
  } else {
    logAuto('Generate diklik sekali (' + (clicked.label || 'Generate') + '). Menunggu hasil…');
  }

  // Tunggu hasil: pantau kredit/login/captcha + kandidat download baru.
  setAutoStage('menunggu', job, account);
  let deadline = Date.now() + autoLogic.GENERATE_TIMEOUT_MS;
  let candidate = null;
  for (;;) {
    checkStop(control);
    if (control.paused) { await sleepAuto(control, 500); continue; }
    info = await inspectView(view);
    const state = info ? autoLogic.detectPageState(info) : 'ready';
    if (state === 'credit') {
      job.autoStatus = null; saveQueue();
      logAuto('Kredit ' + account.name + ' terdeteksi habis saat menunggu hasil. Pindah akun.');
      return 'kredit';
    }
    if (state === 'login' || state === 'captcha') {
      job.autoStatus = 'perlu-bantuan'; saveQueue();
      const action = await waitAttention(control,
        (state === 'captcha' ? 'Captcha' : 'Login') + ' muncul saat menunggu hasil di tab ' +
        account.name + '. Selesaikan di halaman, lalu klik Lanjut.');
      if (action === 'skip') { job.autoStatus = null; saveQueue(); return 'lewati'; }
      if (action === 'done') return 'manual-done';
      continue;
    }
    const verdict = autoLogic.clearDownloadCandidate(
      beforeKeys, info && info.downloads ? info.downloads : []);
    if (verdict.clear && !(info && info.generating)) { candidate = verdict.candidate; break; }
    if (verdict.freshCount > 1 && !(info && info.generating)) {
      job.autoStatus = 'perlu-bantuan'; saveQueue();
      const action = await waitAttention(control,
        'Ada ' + verdict.freshCount + ' tombol download baru, tidak jelas mana hasil scene ini. ' +
        'Download sendiri yang benar ke folder hasil, lalu klik Tandai selesai & lanjut. Aplikasi tidak asal klik.');
      if (action === 'skip') { job.autoStatus = null; saveQueue(); return 'lewati'; }
      if (action === 'done') return 'manual-done';
      // Lanjut = periksa lagi (mungkin pengguna sudah membersihkan halaman).
      continue;
    }
    if (Date.now() > deadline) {
      job.autoStatus = 'perlu-bantuan'; saveQueue();
      const action = await waitAttention(control,
        'Hasil belum muncul dalam 10 menit di tab ' + account.name +
        '. Periksa halaman; klik Lanjut untuk menunggu lagi, atau Lewati.');
      if (action === 'skip') { job.autoStatus = null; saveQueue(); return 'lewati'; }
      if (action === 'done') return 'manual-done';
      deadline = Date.now() + autoLogic.GENERATE_TIMEOUT_MS;
      continue;
    }
    await sleepAuto(control, autoLogic.POLL_MS);
  }

  // Download otomatis SEKALI, hanya kandidat jelas di atas.
  setAutoStage('download', job, account);
  logAuto('Hasil jelas, download otomatis sekali ke folder hasil…');
  const expectation = {
    accountId: account.id, job, claimed: false, item: null,
    savePath: null, error: null, resolve: null
  };
  downloadExpectation = expectation;
  const downloaded = new Promise(resolve => { expectation.resolve = resolve; });
  let clickResult = null;
  try { clickResult = await wc.executeJavaScript(clickDownloadScript(candidate.index), true); }
  catch (_) { clickResult = null; }
  if (!clickResult || !clickResult.ok) {
    downloadExpectation = null;
    job.autoStatus = 'perlu-bantuan'; saveQueue();
    const action = await waitAttention(control,
      'Tombol download hasil tidak bisa diklik. Download sendiri ke folder hasil, lalu klik Tandai selesai & lanjut.');
    if (action === 'done') return 'manual-done';
    job.autoStatus = null; saveQueue();
    return 'lewati';
  }
  const result = await Promise.race([
    downloaded,
    sleepAuto(control, 5 * 60 * 1000).then(() => ({ ok: false, state: 'timeout' }))
  ]).catch(err => { if (err instanceof AutoStop) throw err; return { ok: false, state: 'error' }; });
  downloadExpectation = null;
  if (!result.ok) {
    job.autoStatus = 'perlu-bantuan'; saveQueue();
    const action = await waitAttention(control,
      'Download hasil belum selesai (' + (result.state || 'gagal') +
      '). Periksa folder hasil; klik Tandai selesai & lanjut bila file sudah ada, atau Lewati.');
    if (action === 'done') return 'manual-done';
    job.autoStatus = null; saveQueue();
    return 'lewati';
  }
  job.resultPath = result.path;
  return 'sukses';
}

function finishAutoJob(job, account, outcome) {
  if (outcome === 'sukses' || outcome === 'manual-done') {
    job.done = true;
    job.doneBy = account.name;
    job.doneAt = new Date().toISOString();
    job.autoStatus = 'sukses';
    account.generateCount = (account.generateCount || 0) + 1;
    syncQuota(account);
    auto.successByAccount[account.id] = (auto.successByAccount[account.id] || 0) + 1;
    auto.doneCount += 1;
    saveAccounts();
    logAuto('Selesai: ' + (job.title || 'prompt') +
      (job.scene ? ' Scene ' + job.scene : '') + ' oleh ' + account.name +
      (job.resultPath ? ' -> ' + job.resultPath : '') + '.');
  }
  saveQueue();
  pushState();
}

async function runAuto() {
  if (autoControl) return;
  const control = {
    runId: Date.now(), stop: false, paused: false,
    attentionResolve: null, blocked: new Set(), attempted: new Set()
  };
  autoControl = control;
  auto.phase = 'running';
  logAuto('Antrean Otomatis jalan. Maks ' + autoLogic.MAX_SUCCESS_PER_ACCOUNT +
    ' sukses per akun, jeda ' + autoLogic.DELAY_SECONDS + ' detik antar job.');
  try {
    for (;;) {
      checkStop(control);
      const pending = autoLogic.pendingJobs(queue)
        .filter(j => !control.attempted.has(j.id));
      if (!pending.length) break;
      const account = accounts.find(a =>
        !control.blocked.has(a.id) &&
        (auto.successByAccount[a.id] || 0) < autoLogic.MAX_SUCCESS_PER_ACCOUNT &&
        !(a.creditResetAt && a.creditResetAt > new Date().toISOString().slice(0, 10)));
      if (!account) {
        logAuto('Semua akun sudah mencapai maks ' + autoLogic.MAX_SUCCESS_PER_ACCOUNT +
          ' sukses, kredit habis, atau terblokir. Sisa antrean menunggu jalan berikutnya.');
        break;
      }
      const job = pending[0];
      control.attempted.add(job.id);
      const outcome = await processAutoJob(control, account, job);
      if (outcome === 'kredit') control.blocked.add(account.id);
      finishAutoJob(job, account, outcome);
      setAutoStage(null, null, null);
      const morePending = autoLogic.pendingJobs(queue)
        .some(j => !control.attempted.has(j.id));
      if (morePending) {
        setAutoStage('jeda', null, null);
        logAuto('Jeda ' + autoLogic.DELAY_SECONDS + ' detik sebelum job berikutnya…');
        await sleepAuto(control, autoLogic.DELAY_MS);
        setAutoStage(null, null, null);
      }
    }
    auto.phase = 'done';
    logAuto('Antrean Otomatis selesai jalan ini: ' + auto.doneCount + ' job sukses.');
  } catch (err) {
    if (err instanceof AutoStop) {
      auto.phase = 'idle';
      logAuto('Antrean Otomatis dihentikan pengguna. Job yang belum selesai tetap di antrean.');
    } else {
      auto.phase = 'error';
      logAuto('Antrean Otomatis berhenti karena kesalahan: ' + err.message);
    }
  } finally {
    if (downloadExpectation && downloadExpectation.item) {
      try { downloadExpectation.item.cancel(); } catch (_) { /* abaikan */ }
    }
    downloadExpectation = null;
    autoControl = null;
    auto.stage = null;
    auto.currentJobId = null;
    auto.currentAccountId = null;
    pushState();
  }
}

async function pickOutputFolder() {
  const result = await dialog.showOpenDialog(win, {
    title: 'Pilih folder hasil Antrean Otomatis',
    properties: ['openDirectory', 'createDirectory']
  });
  if (result.canceled || !result.filePaths.length) return null;
  outputFolder = result.filePaths[0];
  saveSettings();
  pushState();
  return outputFolder;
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
ipcMain.handle('close-tab', (_e, id) => { closeAccountTab(id); return publicState(); });
ipcMain.handle('set-overlay', (_e, open) => {
  overlayOpen = open === true;
  layout();
  return publicState();
});
ipcMain.handle('auto-pick-folder', async () => {
  await pickOutputFolder();
  return publicState();
});
ipcMain.handle('auto-start', async () => {
  if (autoControl) {
    if (auto.phase === 'paused') { autoControl.paused = false; auto.phase = 'running'; logAuto('Antrean Otomatis dilanjutkan.'); }
    return publicState();
  }
  if (!autoLogic.pendingJobs(queue).length) {
    logAuto('Antrean kosong, tidak ada prompt yang menunggu.');
    return publicState();
  }
  if (!outputFolder) {
    const picked = await pickOutputFolder();
    if (!picked) { logAuto('Folder hasil belum dipilih, Antrean Otomatis belum jalan.'); return publicState(); }
  }
  if (auto.phase === 'done' || auto.phase === 'error' || auto.phase === 'idle') {
    auto.successByAccount = {};
    auto.doneCount = 0;
  }
  runAuto();
  return publicState();
});
ipcMain.handle('auto-pause', () => {
  if (autoControl && auto.phase === 'running') {
    autoControl.paused = true;
    auto.phase = 'paused';
    logAuto('Antrean Otomatis dijeda. Klik Lanjut untuk meneruskan.');
  }
  return publicState();
});
ipcMain.handle('auto-resume', () => {
  if (autoControl && auto.phase === 'paused') {
    autoControl.paused = false;
    auto.phase = 'running';
    logAuto('Antrean Otomatis dilanjutkan.');
  }
  return publicState();
});
ipcMain.handle('auto-attention', (_e, action) => {
  if (autoControl && autoControl.attentionResolve &&
      ['resume', 'done', 'skip'].includes(action)) {
    autoControl.attentionResolve(action);
  }
  return publicState();
});
ipcMain.handle('auto-stop', () => {
  if (autoControl) {
    autoControl.stop = true;
    auto.phase = 'stopping';
    if (autoControl.attentionResolve) autoControl.attentionResolve('stop');
    logAuto('Menghentikan Antrean Otomatis…');
  }
  return publicState();
});
ipcMain.handle('auto-reset', () => {
  if (autoControl) {
    autoControl.stop = true;
    if (autoControl.attentionResolve) autoControl.attentionResolve('stop');
  }
  auto = autoLogic.createAutoState();
  for (const job of queue) if (!job.done) job.autoStatus = null;
  saveQueue();
  logAuto('Antrean Otomatis direset. Hitungan sukses per akun mulai dari nol.');
  return publicState();
});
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

try {
  const plan = migrateUserData(app.getPath('appData'));
  app.setPath('userData', plan.dir);
} catch (err) { console.error('Gagal menyiapkan folder data tetap:', err); }

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    loadSettings();
    loadAccounts();
    loadQueue();
    accounts.forEach(ensureSession);
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  let flushing = false;
  app.on('before-quit', event => {
    if (flushing) return;
    flushing = true;
    event.preventDefault();
    flushSessions().finally(() => app.quit());
  });
}
