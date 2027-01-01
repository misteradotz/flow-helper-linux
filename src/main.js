'use strict';
// Flow Helper Linux (Electron), disamakan dengan Desktop v1.0.15:
// titlebar + ribbon Akun/Sesi/Bantuan, sidebar kartu akun, tab per akun
// dengan partition persisten, bar status, panel Antrean Otomatis,
// backup/restore .mmabak, dan cek update. Tanpa notifikasi/suara OS,
// shortcut hanya Ctrl/Cmd+B.
const { app, BrowserWindow, WebContentsView, session, ipcMain, shell, Menu, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const accountsLogic = require('./accounts');
const {
  createAccount, partitionFor, sanitizeAccounts, syncQuota,
  normalizeAccountInput, modeLabel, accountUrl, sortAccounts,
  setQueueSelected, setCreditExhausted, resetAllAccounts,
  applyCreditResets, nextAccount, recordQueueSuccess
} = accountsLogic;
const { validateStart, readyAccounts } = require('./queue');
const { checkForUpdate, checkForSourceUpdate, applySourceUpdate, readInstalledCommit,
  relaunchArgs, downloadFile, safeFileName, installPlan } = require('./update');
const { execFile } = require('child_process');
const { encryptBackup, decryptBackup, buildPayload, cookieToSetDetails, planRestore,
  backupFileName, ensureMmabakExtension } = require('./backup');
const { normalizeSidebarCollapsed, contentBounds, sanitizeWebBounds } = require('./sidebar');
const { sanitizeTabIds, openTab, closeTab, canCloseTab } = require('./tabs');
const { migrateUserData } = require('./userdata');
const { persistentDetails } = require('./session-persist');
const autoLogic = require('./auto');
const { inspectScript, pasteScript, clickGenerateScript, pressEnterScript,
  clickDownloadScript } = require('./auto-page');
const { LIST_ACCOUNTS_URLS, parseListAccounts, pickEmailCandidate,
  applyDetectedEmail, emailScanScript } = require('./email-detect');

let win = null;
let accounts = [];
let activeId = null;
let openTabIds = [];
let outputDir = null;
let nextFileName = '';
let lastDownload = null;
let sidebarCollapsed = false;
let overlayOpen = false;
let queueOpen = false;
let measuredWebBounds = null;
let statusText = '';
let statusProgress = '';
let pendingUpdate = null;
let updateState = { phase: 'idle', percent: null, error: null };
let downloadedInstaller = null;
let sourceUpdateReady = false;
const APP_DIR = path.join(__dirname, '..');
let pendingRestorePath = null;
const views = new Map(); // accountId -> WebContentsView, tab lain hidup tersembunyi
const wiredSessions = new Set();
const emailDetectInFlight = new Set();
const emailDetectTimers = new Map();
const emailDetectLast = new Map();
const emailDetectAttempts = new Map();
let auto = autoLogic.createAutoState();
let autoControl = null;
let downloadExpectation = null;
let savedSettings = {};

function dataFile() { return path.join(app.getPath('userData'), 'accounts.json'); }
function settingsFile() { return path.join(app.getPath('userData'), 'settings.json'); }

function validDir(dir) {
  try { return !!dir && fs.statSync(dir).isDirectory(); } catch (_) { return false; }
}
function defaultOutputDir() {
  const downloads = app.getPath('downloads');
  return validDir(downloads) ? downloads : app.getPath('home');
}

function loadSettings() {
  try { savedSettings = JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) || {}; }
  catch (_) { savedSettings = {}; }
  sidebarCollapsed = normalizeSidebarCollapsed(savedSettings.sidebarCollapsed);
  const savedDir = savedSettings.outputDir || savedSettings.outputFolder;
  outputDir = validDir(savedDir) ? savedDir : defaultOutputDir();
  nextFileName = typeof savedSettings.nextFileName === 'string'
    ? savedSettings.nextFileName : '';
  lastDownload = savedSettings.lastDownload && typeof savedSettings.lastDownload === 'object'
    ? savedSettings.lastDownload : null;
  if (lastDownload && lastDownload.name) {
    statusText = lastDownload.state === 'completed'
      ? 'Terakhir tersimpan: ' + lastDownload.name + ' di ' + outputDir
      : 'Unduhan terakhir ' + (lastDownload.state || 'gagal') + ': ' + lastDownload.name;
  }
}
function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify({
      activeId, openTabIds, outputDir, nextFileName, lastDownload, sidebarCollapsed
    }, null, 2));
  } catch (err) { console.error('Gagal menyimpan pengaturan:', err); }
}
function loadAccounts() {
  try {
    accounts = sanitizeAccounts(JSON.parse(fs.readFileSync(dataFile(), 'utf8')), {
      defaultMode: savedSettings.service === 'gemini' ? 'gemini' : 'flow'
    });
  } catch (_) { accounts = []; }
  if (!accounts.length) {
    accounts = [createAccount({ name: 'Akun 1', mode: 'flow' }, [])];
    saveAccounts();
  }
  applyCreditResets(accounts);
  openTabIds = sanitizeTabIds(savedSettings.openTabIds || savedSettings.tabIds, accounts);
  activeId = accounts.some(a => a.id === savedSettings.activeId)
    ? savedSettings.activeId : sortAccounts(accounts)[0].id;
  if (!openTabIds.includes(activeId)) openTabIds = openTab(openTabIds, activeId);
}
function saveAccounts() {
  try {
    fs.mkdirSync(path.dirname(dataFile()), { recursive: true });
    fs.writeFileSync(dataFile(), JSON.stringify(accounts, null, 2));
  } catch (err) { console.error('Gagal menyimpan daftar akun:', err); }
}

function publicState() {
  return {
    accounts, activeId, openTabIds, outputDir, nextFileName, lastDownload,
    sidebarCollapsed, version: app.getVersion(),
    update: pendingUpdate, updateState, auto, statusText, statusProgress
  };
}
function pushState() {
  if (win && !win.isDestroyed()) win.webContents.send('state', publicState());
}
function setStatus(text, progress) {
  statusText = text || '';
  if (progress !== undefined) statusProgress = progress || '';
  pushState();
}
function layout() {
  if (!win || win.isDestroyed()) return;
  const [w, h] = win.getContentSize();
  const bounds = sanitizeWebBounds(measuredWebBounds, w, h) || contentBounds({
    width: w, height: h, sidebarCollapsed, overlay: overlayOpen, queueOpen
  });
  for (const [id, view] of views) {
    // WebContentsView adalah tampilan native di atas renderer: bounds
    // 0x0 saja tidak cukup di Linux/ChromeOS (halaman tetap menutupi
    // dialog), jadi tampilannya benar-benar disembunyikan.
    const visible = id === activeId && !overlayOpen;
    if (typeof view.setVisible === 'function') view.setVisible(visible);
    if (visible) view.setBounds(bounds);
    else view.setBounds({ x: bounds.x, y: bounds.y, width: 0, height: 0 });
  }
}
function toggleSidebar() {
  sidebarCollapsed = !sidebarCollapsed;
  saveSettings();
  layout();
  pushState();
  return publicState();
}
// Shortcut satu-satunya: Ctrl/Cmd+B, juga saat fokus di webview akun.
function wireShortcut(wc) {
  wc.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && (input.control || input.meta) &&
        String(input.key).toLowerCase() === 'b') {
      event.preventDefault();
      toggleSidebar();
    }
  });
}

function wireWebContents(wc, account) {
  wireShortcut(wc);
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
  wc.on('did-fail-load', (_e, code, desc, _url, isMainFrame) => {
    if (isMainFrame && code !== -3) {
      setStatus('Gagal memuat ' + modeLabel(account.mode) + ' ' + account.name + ': ' + desc);
    }
  });
  // Halaman Flow/Gemini selesai dimuat: baca email sesi akun ini.
  wc.on('did-finish-load', () => scheduleEmailDetect(account.id, 1200, true));
}

// Nama file unduhan manual dari "Nama file berikutnya"; ekstensi asli
// ditambah otomatis bila belum ada.
function manualFileName(originalName) {
  const ext = path.extname(originalName || '');
  const wanted = String(nextFileName || '').trim();
  if (!wanted) {
    return autoLogic.uniqueFileName(fs.readdirSync(outputDir), originalName || 'unduhan');
  }
  const clean = wanted.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-');
  const name = /\.[a-z0-9]{2,5}$/i.test(clean) ? clean : clean + autoLogic.normalizeExt(ext);
  return autoLogic.uniqueFileName(fs.readdirSync(outputDir), name);
}

function ensureSession(account) {
  const ses = session.fromPartition(partitionFor(account));
  if (wiredSessions.has(account.id)) return ses;
  wiredSessions.add(account.id);
  ses.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(['media', 'clipboard-sanitized-write'].includes(permission)); // tanpa notifikasi OS
  });
  ses.cookies.on('changed', (_e, cookie, _cause, removed) => {
    if (removed) return;
    const details = persistentDetails(cookie);
    if (details) ses.cookies.set(details).catch(() => { /* abaikan */ });
    // Cookie login Google baru masuk (baru selesai login): baca emailnya.
    const current = accounts.find(a => a.id === account.id);
    if (current && !current.email &&
        /google\./.test(String(cookie.domain || '')) &&
        /^(SID|SAPISID|SSID|HSID|__Secure-1PSID|__Secure-3PSID)$/.test(cookie.name)) {
      scheduleEmailDetect(account.id, 2500);
    }
  });
  ses.on('will-download', (_e, item) => {
    if (!validDir(outputDir)) outputDir = defaultOutputDir();
    const exp = downloadExpectation;
    const isExpected = exp && exp.accountId === account.id && !exp.claimed;
    let savePath = null;
    let fileName = item.getFilename() || 'unduhan';
    try {
      fs.mkdirSync(outputDir, { recursive: true });
      if (isExpected) {
        exp.claimed = true;
        exp.item = item;
        fileName = autoLogic.uniqueFileName(fs.readdirSync(outputDir),
          autoLogic.resultFileName(exp.prefix, exp.sceneNumber,
            path.extname(fileName)));
      } else {
        fileName = manualFileName(fileName);
        if (nextFileName) { nextFileName = ''; saveSettings(); }
      }
      savePath = path.join(outputDir, fileName);
      item.setSavePath(savePath);
    } catch (err) {
      if (isExpected) exp.error = err;
    }
    setStatus('Mengunduh ' + fileName + '…');
    item.on('updated', (_ev, state) => {
      if (state !== 'progressing') return;
      const total = item.getTotalBytes();
      const percent = total > 0
        ? Math.floor((item.getReceivedBytes() / total) * 100) : null;
      setStatus('Mengunduh ' + fileName + (percent == null ? '…' : ' ' + percent + '%'),
        percent == null ? statusProgress : percent + '%');
    });
    item.once('done', (_ev, state) => {
      lastDownload = { name: fileName, path: savePath, state, at: new Date().toISOString() };
      saveSettings();
      if (state === 'completed') {
        setStatus('Selesai: ' + fileName + ' tersimpan di ' + outputDir,
          autoLogic.autoProgressText(auto));
      } else {
        setStatus('Unduh ' + state + ': ' + fileName + ' — periksa folder ' + outputDir,
          autoLogic.autoProgressText(auto));
      }
      if (isExpected && exp.resolve) {
        exp.resolve({ ok: state === 'completed', state, path: savePath, fileName });
      }
    });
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

// ---------- Email akun otomatis dari sesi login ----------
// Jalur utama ListAccounts lewat session partition akun (tab tidak perlu
// dibuka, jadi akun kedua dst. ikut terbaca). Cadangan: tombol akun
// Google di halaman Flow/Gemini yang sedang terbuka. Gagal diam-diam:
// kartu tetap "Email belum terbaca" dan dicoba lagi berkala.
async function fetchSessionEmail(account) {
  const ses = session.fromPartition(partitionFor(account));
  if (typeof ses.fetch !== 'function') return '';
  for (const url of LIST_ACCOUNTS_URLS) {
    try {
      const res = await ses.fetch(url, {
        credentials: 'include',
        headers: { accept: 'application/json, text/plain, */*' },
        signal: typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(8000) : undefined
      });
      if (!res.ok) continue;
      const email = parseListAccounts(await res.text());
      if (email) return email;
    } catch (_) { /* coba alamat berikutnya */ }
  }
  return '';
}
async function scanViewEmail(account) {
  const view = views.get(account.id);
  if (!view || view.webContents.isDestroyed()) return '';
  const url = view.webContents.getURL() || '';
  if (!/^https:\/\/([^/]+\.)?google\.(com|co\.id)\//.test(url) &&
      !/^https:\/\/labs\.google\//.test(url)) return '';
  try {
    const candidates = await view.webContents.executeJavaScript(emailScanScript(), true);
    return pickEmailCandidate(candidates);
  } catch (_) { return ''; }
}
async function detectAccountEmail(id) {
  if (emailDetectInFlight.has(id)) return;
  const account = accounts.find(a => a.id === id);
  if (!account) return;
  emailDetectInFlight.add(id);
  emailDetectLast.set(id, Date.now());
  try {
    let email = await fetchSessionEmail(account);
    if (!email) email = await scanViewEmail(account);
    const fresh = accounts.find(a => a.id === id);
    if (email && fresh && applyDetectedEmail(fresh, email)) {
      saveAccounts();
      pushState();
    }
    if (email) {
      emailDetectAttempts.delete(id);
    } else {
      // Halaman/sesi mungkin belum siap: coba lagi beberapa kali.
      const attempts = (emailDetectAttempts.get(id) || 0) + 1;
      emailDetectAttempts.set(id, attempts);
      if (attempts < 6) scheduleEmailDetect(id, 5000, false, true);
    }
  } finally {
    emailDetectInFlight.delete(id);
  }
}
function scheduleEmailDetect(id, delay, force, isRetry) {
  const account = accounts.find(a => a.id === id);
  if (!account) return;
  const last = emailDetectLast.get(id) || 0;
  // Email sudah terbaca: cukup cek ulang sesekali (mis. ganti akun
  // Google di partition yang sama), jangan tiap klik/navigasi.
  if (account.email && !isRetry && Date.now() - last < 5 * 60 * 1000) return;
  if (!isRetry && !force && last && Date.now() - last < 45000) return;
  if (force && Date.now() - last > 60000) emailDetectAttempts.delete(id);
  if (emailDetectTimers.has(id)) {
    if (!force) return;
    clearTimeout(emailDetectTimers.get(id));
  }
  const timer = setTimeout(() => {
    emailDetectTimers.delete(id);
    detectAccountEmail(id);
  }, Math.max(0, delay || 0));
  if (typeof timer.unref === 'function') timer.unref();
  emailDetectTimers.set(id, timer);
}
function scheduleAllEmailDetect(delay) {
  for (const account of accounts) scheduleEmailDetect(account.id, delay || 0, true);
}

function getOrCreateView(account) {
  let view = views.get(account.id);
  if (view) return view;
  ensureSession(account);
  view = new WebContentsView({
    webPreferences: {
      partition: partitionFor(account), contextIsolation: true,
      nodeIntegration: false, sandbox: true
    }
  });
  views.set(account.id, view);
  win.contentView.addChildView(view);
  wireWebContents(view.webContents, account);
  view.webContents.loadURL(accountUrl(account));
  return view;
}
function activate(id, reload, focusView) {
  const account = accounts.find(a => a.id === id);
  if (!account) return publicState();
  activeId = id;
  openTabIds = openTab(openTabIds, id);
  account.lastOpenedAt = new Date().toISOString();
  saveAccounts();
  saveSettings();
  const view = getOrCreateView(account);
  if (reload) view.webContents.loadURL(accountUrl(account));
  layout();
  // Startup tidak mencuri fokus dari toolbar aplikasi. Klik akun/tab
  // tetap memfokuskan halaman seperti sebelumnya.
  if (!overlayOpen && focusView !== false) view.webContents.focus();
  scheduleEmailDetect(id, 800);
  pushState();
  return publicState();
}
function closeView(id) {
  const view = views.get(id);
  if (!view) return;
  try { win.contentView.removeChildView(view); } catch (_) { /* abaikan */ }
  try { view.webContents.close(); } catch (_) { /* abaikan */ }
  views.delete(id);
}
function closeAccountTab(id) {
  const check = canCloseTab(openTabIds, id, auto);
  if (!check.ok) { setStatus(check.reason); return publicState(); }
  closeView(id);
  const result = closeTab(openTabIds, id, activeId);
  openTabIds = result.tabs;
  if (result.activeId && result.activeId !== activeId) return activate(result.activeId);
  saveSettings();
  layout();
  pushState();
  return publicState();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1400, height: 860,
    title: 'Flow Helper', 
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    autoHideMenuBar: true,
    backgroundColor: '#f7fbff',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true
    }
  });
  wireShortcut(win.webContents);
  win.webContents.on('preload-error', (_e, preloadPath, err) => {
    console.error('Preload gagal:', preloadPath, err);
    setStatus('Tombol aplikasi gagal dimuat: ' + err.message +
      '. Tutup lalu buka lagi Flow Helper; bila tetap, update aplikasi.');
  });
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 3) console.error('Renderer:', message);
  });
  win.webContents.on('did-fail-load', (_e, code, desc, _url, isMainFrame) => {
    if (isMainFrame && code !== -3) setStatus('Tampilan aplikasi gagal dimuat: ' + desc);
  });
  win.loadFile(path.join(__dirname, 'index.html'));
  win.on('resize', layout);
  win.webContents.once('did-finish-load', () => {
    overlayOpen = false;
    queueOpen = false;
    layout();
    activate(activeId, false, false);
    runUpdateCheck(false);
  });
  win.on('closed', () => { win = null; });
}

// ---------- Update (jalur Linux: sumber repo / paket rilis) ----------
async function runUpdateCheck(manual) {
  updateState = { phase: 'checking', percent: null, error: null };
  pushState();
  try {
    const info = app.isPackaged
      ? await checkForUpdate(app.getVersion())
      : await checkForSourceUpdate(app.getVersion(), readInstalledCommit(APP_DIR));
    if (info) {
      pendingUpdate = info;
      if (updateState.phase !== 'downloaded') {
        updateState = { phase: 'available', percent: null, error: null };
      }
    } else {
      if (!sourceUpdateReady && updateState.phase !== 'downloaded') pendingUpdate = null;
      updateState = { phase: pendingUpdate ? 'available' : 'latest', percent: null, error: null };
    }
  } catch (err) {
    if (manual) console.error('Cek update gagal:', err.message);
    updateState = { phase: 'error', percent: null, error: err.message };
  }
  pushState();
  return publicState();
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
async function startSourceUpdate() {
  updateState = { phase: 'downloading', percent: 0, error: null };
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
    updateState = { phase: 'installing', percent: 100, error: null };
    pushState();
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
    updateState = { phase: 'downloaded', percent: 100, error: warning };
  } catch (err) {
    sourceUpdateReady = false;
    updateState = { phase: 'error', percent: null, error: err.message };
  }
  pushState();
  return publicState();
}
async function installUpdate() {
  if (!pendingUpdate || updateState.phase === 'downloading' ||
      updateState.phase === 'installing') return publicState();
  if (pendingUpdate.kind === 'source') return startSourceUpdate();
  if (!pendingUpdate.fileName) {
    shell.openExternal(pendingUpdate.pageUrl);
    return publicState();
  }
  const fileName = safeFileName(pendingUpdate.fileName, pendingUpdate.version);
  const dest = path.join(app.getPath('userData'), 'updates', fileName);
  updateState = { phase: 'downloading', percent: 0, error: null };
  pushState();
  try {
    const result = await downloadFile(pendingUpdate.downloadUrl, dest,
      (_received, _total, percent) => {
        updateState = { ...updateState, percent };
        pushState();
      }, pendingUpdate.size);
    downloadedInstaller = result.path;
    updateState = { phase: 'downloaded', percent: 100, error: null };
  } catch (err) {
    downloadedInstaller = null;
    updateState = { phase: 'error', percent: null, error: err.message };
  }
  pushState();
  return publicState();
}
async function restartToInstall() {
  if (sourceUpdateReady) {
    await flushSessions();
    app.relaunch({
      execPath: process.execPath,
      args: relaunchArgs(process.argv, APP_DIR, app.commandLine.hasSwitch('no-sandbox'))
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
      fs.renameSync(tmp, plan.target);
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

// ---------- Backup / restore .mmabak ----------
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
  const text = encryptBackup(payload, password);
  const result = await dialog.showSaveDialog(win, {
    title: 'Simpan backup sesi Flow Helper',
    defaultPath: path.join(app.getPath('documents'), backupFileName()),
    filters: [{ name: 'Backup Flow Helper', extensions: ['mmabak'] }]
  });
  if (result.canceled || !result.filePath) {
    return { ok: false, canceled: true, message: 'Backup dibatalkan.' };
  }
  const filePath = ensureMmabakExtension(result.filePath);
  fs.writeFileSync(filePath, text, { encoding: 'utf8', mode: 0o600 });
  return {
    ok: true,
    profiles: payload.profiles.length,
    cookies: cookieCount,
    dir: path.dirname(filePath),
    message: 'Backup tersimpan: ' + payload.profiles.length + ' akun, ' +
      cookieCount + ' cookie. Simpan file dan passwordnya baik-baik.'
  };
}
async function pickRestoreFile() {
  const result = await dialog.showOpenDialog(win, {
    title: 'Pilih file backup .mmabak',
    properties: ['openFile'],
    filters: [
      { name: 'Backup Flow Helper', extensions: ['mmabak', 'mbackup'] },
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
async function restoreSessions(password) {
  if (!pendingRestorePath) return { ok: false, message: 'Pilih file backup dulu.' };
  const stat = fs.statSync(pendingRestorePath);
  if (stat.size > 50 * 1024 * 1024) return { ok: false, message: 'File backup terlalu besar (maks 50 MB).' };
  const raw = fs.readFileSync(pendingRestorePath, 'utf8');
  const { payload, stats } = decryptBackup(raw, password);
  const entries = planRestore(payload, accounts);
  if (!entries.length) return { ok: false, message: 'Backup tidak berisi profil akun.' };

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
  for (const entry of entries) {
    const idx = accounts.findIndex(a => a.id === entry.account.id);
    if (idx >= 0) accounts[idx] = entry.account; else accounts.push(entry.account);
  }
  if (removeDefault) {
    closeView(removeDefault.id);
    accounts = accounts.filter(a => a.id !== removeDefault.id);
    openTabIds = openTabIds.filter(id => id !== removeDefault.id);
  }
  applyCreditResets(accounts);
  saveAccounts();
  pendingRestorePath = null;
  // Webview akun hasil restore dimuat ulang dari sesi yang baru dipasang.
  activate(entries[0].account.id, true);
  scheduleAllEmailDetect(2000);
  const truncated = stats.profilesTruncated + stats.sessionsTruncated +
    stats.cookiesTruncated + stats.cookiesDropped;
  const message = 'Restore selesai: ' + entries.length + ' akun masuk (' +
    entries.filter(e => e.isNew).length + ' baru, ' +
    entries.filter(e => !e.isNew).length + ' diperbarui), ' + installed +
    ' cookie terpasang' +
    (failed ? ', ' + failed + ' gagal' : '') +
    (skipped ? ', ' + skipped + ' kedaluwarsa dilewati' : '') +
    (truncated ? ', ' + truncated + ' data berlebih dipotong' : '') +
    '. Periksa akun sudah login; bila diminta login lagi, sesi dari backup ditolak server.';
  setStatus(message);
  return {
    ok: true, profiles: entries.length,
    newAccounts: entries.filter(e => e.isNew).length,
    updatedAccounts: entries.filter(e => !e.isNew).length,
    cookiesInstalled: installed, state: publicState(), message
  };
}

// ---------- Folder hasil ----------
async function pickFolder() {
  const result = await dialog.showOpenDialog(win, {
    title: 'Pilih folder hasil unduhan',
    defaultPath: outputDir,
    properties: ['openDirectory', 'createDirectory']
  });
  if (result.canceled || !result.filePaths.length) {
    setStatus('Folder hasil antrean tetap: ' + outputDir);
    return publicState();
  }
  if (!validDir(result.filePaths[0])) {
    outputDir = defaultOutputDir();
    saveSettings();
    setStatus('Folder pilihan tidak valid, memakai folder unduhan: ' + outputDir);
    return publicState();
  }
  outputDir = result.filePaths[0];
  saveSettings();
  setStatus('Folder hasil antrean: ' + outputDir);
  return publicState();
}
async function openFolder() {
  if (!validDir(outputDir)) outputDir = defaultOutputDir();
  const err = await shell.openPath(outputDir);
  setStatus(err ? 'Gagal membuka folder hasil: ' + err : 'Folder hasil antrean: ' + outputDir);
  return publicState();
}

// ---------- Antrean Otomatis ----------
class AutoStop extends Error {}
class AutoFail extends Error {}
function checkStop(control) { if (control.stop) throw new AutoStop('dihentikan'); }
async function sleepAuto(control, ms) {
  let left = ms;
  while (left > 0) {
    checkStop(control);
    if (control.paused) { await new Promise(r => setTimeout(r, 250)); continue; }
    const step = Math.min(250, left);
    await new Promise(r => setTimeout(r, step));
    left -= step;
  }
  checkStop(control);
}
function setAutoMessage(message, detail) {
  auto.message = message || '';
  auto.detail = detail || '';
  setStatus(message, autoLogic.autoProgressText(auto));
}
async function inspectView(view) {
  try { return await view.webContents.executeJavaScript(inspectScript(), true); }
  catch (_) { return null; }
}
function pageBlockReason(state, account) {
  if (state === 'login') {
    return 'Login terdeteksi di tab ' + account.name + '. Login manual dulu, lalu klik Mulai lagi.';
  }
  if (state === 'captcha') {
    return 'Captcha terdeteksi di tab ' + account.name + '. Selesaikan captcha manual, lalu klik Mulai lagi.';
  }
  if (state === 'credit') {
    return 'Kredit ' + account.name + ' habis, akun dinonaktifkan.';
  }
  return '';
}
function disableForCredit(account) {
  account.disabled = true;
  account.queueSelected = false;
  saveAccounts();
}

// Tunggu unduh manual: pengguna mengunduh hasil sendiri dari tab mana
// pun milik akun itu; file tetap diganti nama scene dan antrean lanjut
// setelah tersimpan. Pause/Stop tetap bekerja.
async function waitManualDownload(control, account, scene, prefix, reason) {
  scene.status = 'menunggu unduh manual';
  scene.detail = reason;
  setAutoMessage('Menunggu unduh manual scene ' + scene.number + ' di tab ' +
    account.name + '. Download hasil yang benar, antrean lanjut setelah tersimpan.', reason);
  const expectation = {
    accountId: account.id, sceneNumber: scene.number, prefix,
    claimed: false, item: null, resolve: null, manual: true
  };
  downloadExpectation = expectation;
  const downloaded = new Promise(resolve => { expectation.resolve = resolve; });
  try {
    for (;;) {
      checkStop(control);
      const result = await Promise.race([
        downloaded,
        new Promise(r => setTimeout(() => r(null), 500))
      ]);
      if (result) {
        while (control.paused) { checkStop(control); await new Promise(r => setTimeout(r, 250)); }
        if (!result.ok) throw new AutoFail('Unduh manual scene ' + scene.number + ' ' + result.state + '.');
        return { ...result, manual: true };
      }
    }
  } finally {
    if (downloadExpectation === expectation) downloadExpectation = null;
  }
}

async function processScene(control, account, scene, prefix) {
  scene.status = 'berjalan';
  scene.accountId = account.id;
  scene.accountName = account.name;
  scene.detail = '';
  auto.currentAccountId = account.id;
  auto.currentAccountName = account.name;
  activate(account.id);
  const view = views.get(account.id);
  if (!view) throw new AutoFail('Tab ' + account.name + ' tidak terbuka.');
  const wc = view.webContents;
  setAutoMessage('Scene ' + scene.number + ' di ' + account.name + ': memeriksa halaman siap…');
  if (wc.isLoading()) {
    await Promise.race([
      new Promise(r => wc.once('did-stop-loading', r)),
      sleepAuto(control, autoLogic.PRECHECK_MS)
    ]);
  }

  // Pracek + periksa siap maks 10 detik: login/captcha/kredit berhenti
  // dengan alasan persis, prompt tidak terbaca juga berhenti.
  const readyDeadline = Date.now() + autoLogic.READY_TIMEOUT_MS;
  let info = null;
  for (;;) {
    checkStop(control);
    if (control.paused) { await sleepAuto(control, 500); continue; }
    info = await inspectView(view);
    const pageState = info ? autoLogic.detectPageState(info) : 'ready';
    if (pageState !== 'ready') {
      if (pageState === 'credit') disableForCredit(account);
      throw new AutoFail(pageBlockReason(pageState, account));
    }
    if (info && info.hasPrompt && info.generateReady) break;
    if (Date.now() > readyDeadline) {
      if (!info || !info.hasPrompt) {
        throw new AutoFail('Prompt tidak terbaca di tab ' + account.name +
          ' (kotak prompt skor di bawah 90 atau ambigu). Buka New Project manual, lalu Mulai lagi.');
      }
      throw new AutoFail('Tombol Generate tidak terbaca di tab ' + account.name +
        ' (skor di bawah 90, ambigu, atau tidak aktif).');
    }
    await sleepAuto(control, 500);
  }
  const beforeKeys = (info.downloads || []).map(d => d.key);
  const beforeMedia = info.mediaKeys || [];

  let pasted = null;
  try { pasted = await wc.executeJavaScript(pasteScript(scene.prompt), true); }
  catch (_) { pasted = null; }
  if (!pasted || !pasted.ok) {
    throw new AutoFail((pasted && pasted.reason) ||
      'Prompt scene ' + scene.number + ' tidak terverifikasi di kotak prompt ' + account.name + '.');
  }

  // Klik Generate tepat sekali; bila tidak terverifikasi, fallback Enter
  // sekali. Terpakai hanya naik setelah Generate terverifikasi.
  let clicked = null;
  try { clicked = await wc.executeJavaScript(clickGenerateScript(), true); }
  catch (_) { clicked = null; }
  if (!clicked || !clicked.ok) {
    throw new AutoFail((clicked && clicked.reason) ||
      'Tombol Generate tidak bisa diklik di tab ' + account.name + '.');
  }
  const verifyGenerate = async () => {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      checkStop(control);
      const snap = await inspectView(view);
      if (snap && (snap.generating || !snap.generateReady ||
          (snap.hasPrompt && !snap.promptValue.trim()))) return true;
      await sleepAuto(control, 500);
    }
    return false;
  };
  let verified = await verifyGenerate();
  if (!verified) {
    try { await wc.executeJavaScript(pressEnterScript(), true); } catch (_) { /* abaikan */ }
    verified = await verifyGenerate();
  }
  if (!verified) {
    throw new AutoFail('Klik Generate scene ' + scene.number +
      ' tidak terverifikasi di tab ' + account.name + '. Antrean berhenti aman.');
  }
  account.used = (account.used || 0) + 1;
  syncQuota(account);
  saveAccounts();
  scene.detail = 'Generate terverifikasi, menunggu hasil…';
  setAutoMessage('Scene ' + scene.number + ' generate di ' + account.name + ', menunggu hasil…');

  // Tunggu hasil maks 10 menit, cek tiap 3 detik.
  const deadline = Date.now() + autoLogic.GENERATE_TIMEOUT_MS;
  let unclearSince = null;
  let sawGenerating = false;
  for (;;) {
    checkStop(control);
    if (control.paused) { await sleepAuto(control, 500); continue; }
    info = await inspectView(view);
    const pageState = info ? autoLogic.detectPageState(info) : 'ready';
    if (pageState !== 'ready') {
      if (pageState === 'credit') disableForCredit(account);
      throw new AutoFail(pageBlockReason(pageState, account));
    }
    if (info && info.generating) sawGenerating = true;
    const verdict = autoLogic.clearDownloadCandidate(
      beforeKeys, info && info.downloads ? info.downloads : [],
      beforeMedia, info && info.mediaKeys ? info.mediaKeys : []);
    if (verdict.clear && !(info && info.generating)) {
      scene.detail = 'Hasil jelas, download otomatis sekali…';
      setAutoMessage('Scene ' + scene.number + ' selesai dibuat, download otomatis sekali…');
      const expectation = {
        accountId: account.id, sceneNumber: scene.number, prefix,
        claimed: false, item: null, resolve: null, manual: false
      };
      downloadExpectation = expectation;
      const downloaded = new Promise(resolve => { expectation.resolve = resolve; });
      let clickResult = null;
      try {
        clickResult = await wc.executeJavaScript(
          clickDownloadScript(verdict.candidate.index), true);
      } catch (_) { clickResult = null; }
      if (!clickResult || !clickResult.ok) {
        downloadExpectation = null;
        return waitManualDownload(control, account, scene, prefix,
          'Tombol download hasil tidak bisa diklik otomatis.');
      }
      const result = await Promise.race([
        downloaded,
        sleepAuto(control, 5 * 60 * 1000).then(() => ({ ok: false, state: 'timeout' }))
      ]);
      downloadExpectation = null;
      if (!result.ok) {
        return waitManualDownload(control, account, scene, prefix,
          'Download otomatis ' + (result.state || 'gagal') + '.');
      }
      return { ...result, manual: false };
    }
    const hasFresh = verdict.freshCount > 0 || verdict.freshMediaCount > 0;
    if (hasFresh && !(info && info.generating)) {
      if (!unclearSince) unclearSince = Date.now();
      if (Date.now() - unclearSince >= autoLogic.DOWNLOAD_MANUAL_AFTER_MS) {
        return waitManualDownload(control, account, scene, prefix,
          'Tombol download hasil tidak jelas (video/tombol baru tidak tepat satu).');
      }
    } else {
      unclearSince = null;
    }
    if (sawGenerating && info && !info.generating && !hasFresh &&
        Date.now() > deadline - autoLogic.GENERATE_TIMEOUT_MS + 60000) {
      throw new AutoFail('Hasil scene ' + scene.number + ' tidak tampil di tab ' +
        account.name + '. Scene gagal, antrean berhenti aman.');
    }
    if (Date.now() > deadline) {
      throw new AutoFail('Hasil scene ' + scene.number + ' tidak tampil dalam 10 menit di tab ' +
        account.name + '. Scene gagal, antrean berhenti aman.');
    }
    await sleepAuto(control, autoLogic.POLL_MS);
  }
}

async function runAuto(draft) {
  const control = { stop: false, paused: false, lastAccountId: null };
  autoControl = control;
  auto.phase = 'running';
  setAutoMessage('Antrean otomatis berjalan.');
  let failure = '';
  let capacityHit = false;
  try {
    for (let i = 0; i < auto.scenes.length; i++) {
      const scene = auto.scenes[i];
      if (scene.status === 'selesai') continue;
      checkStop(control);
      const account = readyAccounts(accounts, openTabIds)[0] || null;
      if (!account) { capacityHit = true; break; }
      auto.currentIndex = i;
      const delay = autoLogic.delayBeforeScene(control.lastAccountId, account.id);
      if (delay > 0) {
        scene.status = 'menunggu';
        scene.detail = 'Jeda 10 detik (akun sama)…';
        setAutoMessage('Jeda 10 detik sebelum scene ' + scene.number +
          ' di akun yang sama (' + account.name + ')…');
        await sleepAuto(control, delay);
      }
      const result = await processScene(control, account, scene, draft.prefix);
      control.lastAccountId = account.id;
      scene.status = 'selesai';
      scene.fileName = result.fileName || path.basename(result.path || '');
      scene.detail = 'Tersimpan ' + scene.fileName + ' • ' + account.name +
        (result.manual ? ' • manual' : ' • otomatis');
      auto.savedCount = auto.scenes.filter(s => s.status === 'selesai').length;
      recordQueueSuccess(account);
      saveAccounts();
      setAutoMessage('Scene ' + scene.number + ' tersimpan: ' + scene.fileName +
        ' • ' + account.name + (result.manual ? ' • manual' : ''));
    }
  } catch (err) {
    if (err instanceof AutoStop) {
      auto.phase = 'stopped';
      const current = auto.scenes[auto.currentIndex];
      if (current && current.status !== 'selesai') {
        current.status = 'dihentikan';
        current.detail = 'Dihentikan pengguna.';
      }
    } else if (err instanceof AutoFail) {
      failure = err.message;
      auto.phase = 'error';
      const current = auto.scenes[auto.currentIndex];
      if (current && current.status !== 'selesai') {
        current.status = 'gagal';
        current.detail = failure;
      }
    } else {
      failure = err.message;
      auto.phase = 'error';
    }
  } finally {
    if (downloadExpectation && downloadExpectation.item) {
      try { downloadExpectation.item.cancel(); } catch (_) { /* abaikan */ }
    }
    downloadExpectation = null;
    autoControl = null;
    const done = auto.scenes.filter(s => s.status === 'selesai').length;
    const remaining = auto.scenes.length - done;
    auto.savedCount = done;
    if (auto.phase === 'running' || auto.phase === 'paused') {
      auto.phase = remaining === 0 ? 'done' : 'stopped';
    }
    if (failure) {
      setAutoMessage('Berhenti: ' + failure + ' Selesai ' + done +
        ', sisa ' + remaining + ' scene terlihat di daftar.');
    } else if (auto.phase === 'stopped' && remaining > 0 && !capacityHit) {
      setAutoMessage('Dihentikan. Selesai ' + done + ', sisa ' + remaining + ' scene.');
    } else if (capacityHit) {
      auto.phase = 'stopped';
      setAutoMessage('Kapasitas akun habis. Selesai ' + done +
        ', sisa ' + remaining + ' scene tersisa.');
    } else {
      auto.phase = 'done';
      setAutoMessage('Selesai semua scene. ' + done + ' file tersimpan di ' + outputDir + '.');
    }
    auto.currentAccountId = null;
    if (control.resetAfter) {
      resetAllAccounts(accounts);
      saveAccounts();
      auto = autoLogic.createAutoState();
      setAutoMessage('Reset / Aktifkan Semua selesai. Semua akun aktif, centang kredit habis bersih, jatah antrean dari nol.');
    }
    pushState();
  }
}

function startAuto(draft) {
  if (autoControl) {
    setStatus('Antrean otomatis sudah berjalan.');
    return publicState();
  }
  applyCreditResets(accounts);
  const cleanDraft = {
    text: String((draft && draft.text) || ''),
    prefix: String((draft && draft.prefix) || 'scene-'),
    startNumber: Math.max(1, Math.floor(Number(draft && draft.startNumber)) || 1)
  };
  const check = validateStart(cleanDraft.text, accounts, openTabIds, cleanDraft.startNumber);
  if (!check.ok) {
    auto.message = check.reason;
    setStatus(check.reason, autoLogic.autoProgressText(auto));
    return publicState();
  }
  const prompts = check.preview.prompts;
  const previous = auto.scenes || [];
  const sameRun = previous.length === prompts.length && previous.every((s, i) =>
    s.number === prompts[i].number && s.prompt === prompts[i].prompt);
  auto = autoLogic.createAutoState();
  auto.scenes = prompts.map((p, i) => {
    const old = sameRun ? previous[i] : null;
    return {
      number: p.number, prompt: p.prompt,
      status: old && old.status === 'selesai' ? 'selesai' : 'menunggu',
      accountId: old && old.status === 'selesai' ? old.accountId : null,
      accountName: old && old.status === 'selesai' ? old.accountName : '',
      detail: old && old.status === 'selesai' ? old.detail : '',
      fileName: old && old.status === 'selesai' ? old.fileName : ''
    };
  });
  auto.savedCount = auto.scenes.filter(s => s.status === 'selesai').length;
  if (auto.savedCount === auto.scenes.length) {
    auto.phase = 'done';
    setAutoMessage('Semua scene sudah selesai dan tersimpan. Ubah prompt atau Reset untuk jalan baru.');
    return publicState();
  }
  if (!validDir(outputDir)) outputDir = defaultOutputDir();
  runAuto(cleanDraft);
  return publicState();
}

// ---------- IPC ----------
ipcMain.handle('get-state', () => publicState());
ipcMain.handle('toggle-sidebar', () => toggleSidebar());
ipcMain.handle('activate', (_e, id) => activate(id));
ipcMain.handle('next-account', () => {
  const next = nextAccount(accounts, activeId);
  if (!next) {
    setStatus('Tidak ada akun aktif berikutnya. Semua akun nonaktif, aktifkan lagi dulu.');
    return publicState();
  }
  return activate(next.id);
});
ipcMain.handle('open-mode', () => activate(activeId, true));
ipcMain.handle('close-tab', (_e, id) => closeAccountTab(id));
ipcMain.handle('set-overlay', (_e, open) => {
  overlayOpen = open === true;
  layout();
  return publicState();
});
ipcMain.handle('set-queue-open', (_e, open) => {
  queueOpen = open === true;
  layout();
  return publicState();
});
ipcMain.handle('set-web-bounds', (_e, bounds) => {
  measuredWebBounds = bounds && typeof bounds === 'object' ? bounds : null;
  layout();
  return publicState();
});
ipcMain.handle('add-account', (_e, input) => {
  const account = createAccount(normalizeAccountInput(input), accounts);
  accounts.push(account);
  saveAccounts();
  activate(account.id);
  setStatus('Akun ditambah: ' + account.name + ' • ' + modeLabel(account.mode) +
    ' • ' + (account.email || 'Email belum terbaca'));
  return publicState();
});
ipcMain.handle('edit-account', (_e, id, input) => {
  const account = accounts.find(a => a.id === id);
  if (!account) return publicState();
  const fields = normalizeAccountInput(input);
  const modeChanged = fields.mode !== account.mode;
  Object.assign(account, fields);
  account.used = 0; // edit selalu reset hitungan terpakai
  syncQuota(account);
  saveAccounts();
  if (modeChanged && views.has(id)) {
    views.get(id).webContents.loadURL(accountUrl(account));
  }
  scheduleEmailDetect(id, 1000, true);
  setStatus('Akun diperbarui: ' + account.name + ' • ' + modeLabel(account.mode) +
    ' • ' + (account.email || 'Email belum terbaca'));
  return publicState();
});
ipcMain.handle('remove-account', (_e, id) => {
  if (autoControl && auto.currentAccountId === id) {
    setStatus('Akun ini sedang dipakai antrean otomatis. Klik Stop dulu sebelum menghapus.');
    return publicState();
  }
  if (accounts.length <= 1) {
    setStatus('Minimal satu akun harus ada, akun terakhir tidak bisa dihapus.');
    return publicState();
  }
  const idx = accounts.findIndex(a => a.id === id);
  if (idx < 0) return publicState();
  const [removed] = accounts.splice(idx, 1);
  closeView(id); // hanya kartunya; partition sesi tidak dihapus
  openTabIds = openTabIds.filter(t => t !== id);
  saveAccounts();
  if (activeId === id) {
    const neighbor = openTabIds[0] || sortAccounts(accounts)[0].id;
    activate(neighbor);
  } else {
    saveSettings();
    layout();
    pushState();
  }
  setStatus('Akun dihapus dari daftar: ' + removed.name);
  return publicState();
});
ipcMain.handle('set-credit', (_e, id, checked) => {
  const account = accounts.find(a => a.id === id);
  if (account) {
    setCreditExhausted(account, checked === true);
    saveAccounts();
    setStatus(checked
      ? 'Kredit ' + account.name + ' ditandai habis, akun nonaktif dan dilewati.'
      : account.name + ' aktif lagi, catatan kredit habis dibersihkan.');
  }
  return publicState();
});
ipcMain.handle('set-queue-selected', (_e, id, selected) => {
  const account = accounts.find(a => a.id === id);
  const result = setQueueSelected(account, selected === true);
  if (result.ok) saveAccounts();
  else setStatus(result.reason);
  pushState();
  return publicState();
});
ipcMain.handle('reset-all', () => {
  if (autoControl) {
    // Berhenti aman dulu; reset diterapkan begitu run benar-benar selesai.
    autoControl.stop = true;
    autoControl.paused = false;
    autoControl.resetAfter = true;
    setAutoMessage('Menghentikan antrean untuk Reset / Aktifkan Semua…');
    return publicState();
  }
  resetAllAccounts(accounts);
  saveAccounts();
  auto = autoLogic.createAutoState();
  setAutoMessage('Reset / Aktifkan Semua selesai. Semua akun aktif, centang kredit habis bersih, jatah antrean dari nol.');
  return publicState();
});
ipcMain.handle('pick-folder', () => pickFolder());
ipcMain.handle('open-folder', () => openFolder());
ipcMain.handle('set-next-file-name', (_e, name) => {
  nextFileName = String(name || '').trim().slice(0, 120);
  saveSettings();
  pushState();
  return publicState();
});
ipcMain.handle('open-external', (_e, url) => {
  if (/^https?:\/\//i.test(String(url || ''))) shell.openExternal(url);
  return publicState();
});
ipcMain.handle('queue-start', (_e, draft) => startAuto(draft));
ipcMain.handle('queue-pause', () => {
  if (!autoControl) {
    setStatus('Antrean otomatis tidak sedang berjalan.');
    return publicState();
  }
  autoControl.paused = !autoControl.paused;
  auto.phase = autoControl.paused ? 'paused' : 'running';
  setAutoMessage(autoControl.paused
    ? 'Antrean dijeda. Klik Lanjut untuk meneruskan.'
    : 'Antrean dilanjutkan.');
  return publicState();
});
ipcMain.handle('queue-stop', () => {
  if (!autoControl) {
    setStatus('Antrean otomatis tidak sedang berjalan.');
    return publicState();
  }
  autoControl.stop = true;
  autoControl.paused = false;
  setAutoMessage('Menghentikan antrean otomatis…');
  return publicState();
});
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
ipcMain.handle('open-backup-folder', async (_e, dir) => {
  const err = await shell.openPath(String(dir || ''));
  if (err) setStatus('Gagal membuka folder backup: ' + err);
  return publicState();
});
ipcMain.handle('check-update', () => runUpdateCheck(true));
ipcMain.handle('install-update', () => installUpdate());
ipcMain.handle('restart-update', () => restartToInstall());

try {
  const plan = migrateUserData(app.getPath('appData'));
  app.setPath('userData', plan.dir);
} catch (err) { console.error('Gagal menyiapkan folder data tetap:', err); }

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    loadSettings();
    loadAccounts();
    saveSettings();
    accounts.forEach(ensureSession);
    createWindow();
    // Email semua akun dibaca dari sesinya masing-masing, termasuk akun
    // yang tabnya belum dibuka.
    scheduleAllEmailDetect(1500);
    // Reset kredit yang lewat dicek berkala 60 detik; email yang belum
    // terbaca (mis. baru login) ikut dicoba lagi.
    setInterval(() => {
      if (applyCreditResets(accounts) > 0) {
        saveAccounts();
        setStatus('Reset kredit tercapai, akun terkait aktif lagi dan terpakai kembali 0.');
      }
      for (const account of accounts) {
        if (!account.email) scheduleEmailDetect(account.id, 0);
      }
    }, 60000);
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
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
