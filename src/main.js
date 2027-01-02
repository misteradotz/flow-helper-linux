'use strict';
// Flow Helper Linux (Electron), disamakan dengan desktop terbaru
// (snapshot source 2 Jan 2027; versi Linux tetap 1.0.15 timpa):
// toolbar ringkas tanpa scroll, sidebar kartu akun, tab per akun +
// tab tambahan akun Gemini yang sama dengan partition persisten
// persist:flow-<id> (folder data lama dipertahankan), bar status,
// panel Antrean Otomatis, backup/restore .mmabak, dan cek update
// tombol aplikasi. Tanpa notifikasi/suara OS, shortcut Ctrl/Cmd+B.
const { app, BrowserWindow, WebContentsView, session, ipcMain, shell, Menu, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const accountsLogic = require('./accounts');
const {
  createAccount, partitionFor, sanitizeAccounts, syncQuota,
  normalizeAccountInput, modeLabel, accountUrl, sortAccounts,
  setQueueSelected, setCreditExhausted, resetAllAccounts,
  applyCreditResets, nextAccount, recordQueueSuccess, queueLimitOf
} = accountsLogic;
const { validateStart, eligibleAccounts, queueCapacity } = require('./queue');
const { checkForUpdate, checkForSourceUpdate, applySourceUpdate, readInstalledCommit,
  relaunchArgs, downloadFile, safeFileName, installPlan } = require('./update');
const { execFile } = require('child_process');
const { encryptBackup, decryptBackup, buildPayload, cookieToSetDetails, planRestore,
  backupFileName, ensureMmabakExtension } = require('./backup');
const { normalizeSidebarCollapsed, contentBounds, sanitizeWebBounds } = require('./sidebar');
const { sanitizeTabs, ensureAccountTab, addAccountTab, closeTabById,
  canCloseTabById, chooseTabForScene, tabsForAccount, openAccountIds } = require('./tabs');
const { migrateUserData } = require('./userdata');
const { persistentDetails } = require('./session-persist');
const autoLogic = require('./auto');
const { inspectScript, pasteScript, clickGenerateScript, pressEnterScript,
  mediaBaselineScript, geminiNewChatScript, downloadResultScript } = require('./auto-page');
const { LIST_ACCOUNTS_URLS, parseListAccounts, pickEmailCandidate,
  applyDetectedEmail, emailScanScript } = require('./email-detect');

let win = null;
let accounts = [];
let activeId = null;
let openTabs = []; // [{tabId, accountId}] termasuk tab tambahan akun sama
let activeTabId = null;
let openTabIds = []; // turunan unik accountId dari openTabs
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
const views = new Map(); // tabId -> WebContentsView, tab lain hidup tersembunyi
const wiredSessions = new Set();
const emailDetectInFlight = new Set();
const emailDetectTimers = new Map();
const emailDetectLast = new Map();
const emailDetectAttempts = new Map();
let auto = autoLogic.createAutoState();
let autoControl = null;
let autoStarting = false;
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
      activeId, openTabs, activeTabId, openTabIds,
      outputDir, nextFileName, lastDownload, sidebarCollapsed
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
  const wantedActive = accounts.some(a => a.id === savedSettings.activeId)
    ? savedSettings.activeId : sortAccounts(accounts)[0].id;
  const restoredTabs = sanitizeTabs(
    savedSettings.openTabs,
    savedSettings.openTabIds || savedSettings.tabIds,
    accounts, wantedActive, savedSettings.activeTabId);
  openTabs = restoredTabs.tabs;
  activeTabId = restoredTabs.activeTabId;
  activeId = restoredTabs.activeId || wantedActive;
  openTabIds = restoredTabs.openTabIds;
}
function saveAccounts() {
  try {
    fs.mkdirSync(path.dirname(dataFile()), { recursive: true });
    fs.writeFileSync(dataFile(), JSON.stringify(accounts, null, 2));
  } catch (err) { console.error('Gagal menyimpan daftar akun:', err); }
}

function syncOpenTabIds() { openTabIds = openAccountIds(openTabs); }
function publicState() {
  return {
    accounts, activeId, openTabs, activeTabId, openTabIds,
    outputDir, nextFileName, lastDownload,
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
  for (const [tabId, view] of views) {
    // WebContentsView adalah tampilan native di atas renderer: bounds
    // 0x0 saja tidak cukup di Linux/ChromeOS (halaman tetap menutupi
    // dialog), jadi tampilannya benar-benar disembunyikan. Tab lain
    // (termasuk tab tambahan akun sama) tetap hidup tersembunyi.
    const visible = tabId === activeTabId && !overlayOpen;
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
  const tab = tabsForAccount(openTabs, account.id)
    .find(t => views.has(t.tabId));
  const view = tab ? views.get(tab.tabId) : null;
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

function getOrCreateView(tab) {
  let view = views.get(tab.tabId);
  if (view) return view;
  const account = accounts.find(a => a.id === tab.accountId);
  if (!account) return null;
  ensureSession(account);
  view = new WebContentsView({
    webPreferences: {
      // Tab tambahan akun yang sama memakai partition/sesi yang sama.
      partition: partitionFor(account), contextIsolation: true,
      nodeIntegration: false, sandbox: true
    }
  });
  views.set(tab.tabId, view);
  win.contentView.addChildView(view);
  wireWebContents(view.webContents, account);
  view.webContents.loadURL(accountUrl(account));
  return view;
}
function viewForTab(tabId) {
  const view = views.get(tabId);
  return view && !view.webContents.isDestroyed() ? view : null;
}
function activateTab(tabId, reload, focusView) {
  const tab = openTabs.find(t => t.tabId === tabId);
  if (!tab) return publicState();
  const account = accounts.find(a => a.id === tab.accountId);
  if (!account) return publicState();
  activeTabId = tab.tabId;
  activeId = account.id;
  syncOpenTabIds();
  account.lastOpenedAt = new Date().toISOString();
  saveAccounts();
  saveSettings();
  const view = getOrCreateView(tab);
  if (view && reload) view.webContents.loadURL(accountUrl(account));
  layout();
  // Startup tidak mencuri fokus dari toolbar aplikasi. Klik akun/tab
  // tetap memfokuskan halaman seperti sebelumnya.
  if (view && !overlayOpen && focusView !== false) view.webContents.focus();
  scheduleEmailDetect(account.id, 800);
  pushState();
  return publicState();
}
// Klik kartu akun: buka/aktifkan tab akun itu (tab yang sudah ada
// dipakai lagi, tidak membuat tab ganda).
function activate(id, reload, focusView) {
  const account = accounts.find(a => a.id === id);
  if (!account) return publicState();
  const result = ensureAccountTab(openTabs, id, activeTabId);
  openTabs = result.tabs;
  return activateTab(result.tab.tabId, reload, focusView);
}
// Tombol + Tab (khusus Gemini seperti desktop): tab tambahan akun
// yang sama, sesi sama, tab profil tetap bisa diklik manual.
function addTab(id) {
  const account = accounts.find(a => a.id === id);
  if (!account) return publicState();
  if (account.mode !== 'gemini') {
    setStatus('Tab tambahan akun yang sama hanya untuk mode Gemini. Mode Flow tetap satu tab per akun.');
    return publicState();
  }
  const result = addAccountTab(openTabs, id);
  openTabs = result.tabs;
  const state = activateTab(result.tab.tabId);
  setStatus('Tab Gemini tambahan dibuka untuk ' + account.name +
    ' (akun sama, sesi sama). Tab profil tetap bisa diklik manual.');
  return state;
}
function closeView(tabId) {
  const view = views.get(tabId);
  if (!view) return;
  try { win.contentView.removeChildView(view); } catch (_) { /* abaikan */ }
  try { view.webContents.close(); } catch (_) { /* abaikan */ }
  views.delete(tabId);
}
function closeAccountViews(id) {
  for (const tab of tabsForAccount(openTabs, id)) closeView(tab.tabId);
}
function closeAccountTab(tabId) {
  const check = canCloseTabById(openTabs, tabId, auto);
  if (!check.ok) { setStatus(check.reason); return publicState(); }
  const closing = openTabs.find(t => t.tabId === tabId);
  closeView(tabId); // hanya tabnya; profil dan sesi tetap tersimpan
  const result = closeTabById(openTabs, tabId, activeTabId);
  openTabs = result.tabs;
  syncOpenTabIds();
  const account = closing && accounts.find(a => a.id === closing.accountId);
  if (result.activeTabId && result.activeTabId !== activeTabId) {
    const state = activateTab(result.activeTabId);
    setStatus('Tab ' + (account ? account.name : 'profil') +
      ' ditutup. Profil dan sesinya tetap tersimpan; klik profilnya untuk membuka lagi.');
    return state;
  }
  saveSettings();
  layout();
  pushState();
  setStatus('Tab ' + (account ? account.name : 'profil') +
    ' ditutup. Profil dan sesinya tetap tersimpan; klik profilnya untuk membuka lagi.');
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
    // Semua tab yang dipulihkan dibuat lagi; tab lain hidup tersembunyi.
    for (const tab of openTabs) getOrCreateView(tab);
    layout();
    activateTab(activeTabId, false, false);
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
      expectedVersion: pendingUpdate.version || null,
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
    closeAccountViews(entry.account.id);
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
    closeAccountViews(removeDefault.id);
    accounts = accounts.filter(a => a.id !== removeDefault.id);
    openTabs = openTabs.filter(t => t.accountId !== removeDefault.id);
    syncOpenTabIds();
  }
  applyCreditResets(accounts);
  saveAccounts();
  pendingRestorePath = null;
  // Webview akun hasil restore dimuat ulang dari sesi yang baru dipasang;
  // semua tab terbuka dibuat lagi agar tab tersembunyi tetap hidup.
  for (const tab of openTabs) getOrCreateView(tab);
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
class AutoFail extends Error {
  constructor(message, options) {
    super(message);
    this.failedCard = !!(options && options.failedCard);
  }
}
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
  auto.capacity = queueCapacity(accounts);
  setStatus(message, autoLogic.autoProgressText(auto));
}
async function inspectView(view) {
  try { return await view.webContents.executeJavaScript(inspectScript(), true); }
  catch (_) { return null; }
}
function pageBlockReason(state, account) {
  if (state === 'login') {
    return 'Tab ' + account.name + ' minta login. Login dulu di tab itu, siapkan area kerjanya, lalu mulai lagi.';
  }
  if (state === 'captcha') {
    return 'Tab ' + account.name + ' minta captcha/verifikasi. Selesaikan dulu di tab itu, lalu mulai lagi.';
  }
  if (state === 'credit') {
    return 'Kredit ' + account.name + ' habis terdeteksi di tabnya.';
  }
  return '';
}
function disableForCredit(account) {
  account.disabled = true;
  saveAccounts();
  pushState();
}
// File hasil hanya dianggap tersimpan bila benar-benar ada di folder
// hasil dan ukurannya > 0; selain itu antrean menunggu unduh manual.
function verifySavedFile(result) {
  try {
    return !!(result && result.ok && result.path &&
      fs.statSync(result.path).size > 0);
  } catch (_) { return false; }
}
function armDownloadExpectation(account, scene, prefix, manual) {
  const expectation = {
    accountId: account.id, sceneNumber: scene.number, prefix,
    claimed: false, item: null, resolve: null, manual: !!manual
  };
  downloadExpectation = expectation;
  expectation.promise = new Promise(resolve => { expectation.resolve = resolve; });
  return expectation;
}

// Tunggu unduh manual: pengguna mengunduh hasil sendiri dari tab mana
// pun milik akun itu; file diganti nama scene dan antrean lanjut
// setelah file terverifikasi tersimpan. Unduhan yang gagal/terputus
// tidak membatalkan antrean: nama disiapkan lagi dan tetap menunggu.
// Pause/Stop tetap bekerja, tab profil tetap bisa diklik manual.
async function waitManualDownload(control, account, scene, prefix, reason) {
  scene.status = 'menunggu unduh';
  scene.detail = reason;
  const how = account.mode === 'gemini'
    ? 'klik tombol Download video pada hasil video di chat Gemini'
    : 'klik titik tiga kartu hasil → Download → 720p → Ukuran asli';
  setAutoMessage('Menunggu unduh manual scene-' + scene.number + ' di akun ' +
    account.name + ' — ' + how + ' di tab itu. Antrean menunggu file masuk ' +
    outputDir + ' sebelum lanjut; aplikasi tidak memaksa klik unduh. ' +
    'Pause/Stop tetap bisa dipakai, tab profil tetap bisa diklik manual.', reason);
  for (;;) {
    const expectation = armDownloadExpectation(account, scene, prefix, true);
    try {
      for (;;) {
        checkStop(control);
        const result = await Promise.race([
          expectation.promise,
          new Promise(r => setTimeout(() => r(null), 500))
        ]);
        if (!result) continue;
        while (control.paused) {
          checkStop(control);
          await new Promise(r => setTimeout(r, 250));
        }
        if (verifySavedFile(result)) return { ...result, manual: true };
        scene.detail = 'Unduhan scene-' + scene.number + ' ' +
          (result.state || 'tidak terverifikasi tersimpan') +
          '. Nama file disiapkan lagi — Menunggu unduh manual scene-' +
          scene.number + ' di akun ' + account.name + ', ' + how +
          '; antrean tetap menunggu file masuk folder hasil.';
        setAutoMessage(scene.detail, reason);
        break; // siapkan expectation baru, tetap menunggu
      }
    } finally {
      if (downloadExpectation === expectation) downloadExpectation = null;
    }
  }
}

async function waitPageReady(control, view, account, scene, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let info = null;
  for (;;) {
    checkStop(control);
    if (control.paused) { await sleepAuto(control, 500); continue; }
    info = await inspectView(view);
    const pageState = info ? autoLogic.detectPageState(info) : 'ready';
    if (pageState === 'failed-card') {
      throw new AutoFail('Generate GAGAL di ' + account.name +
        ': aktivitas yang tidak biasa terdeteksi (kartu Gagal). ' +
        'Antrean berhenti total, tidak retry.', { failedCard: true });
    }
    if (pageState !== 'ready') {
      if (pageState === 'credit') disableForCredit(account);
      throw new AutoFail(pageBlockReason(pageState, account) +
        ' (scene-' + scene.number + ' / ' + account.name + ')');
    }
    if (info && info.hasPrompt && info.generateReady) return info;
    if (Date.now() > deadline) {
      if (!info || !info.hasPrompt) {
        throw new AutoFail('Tab ' + account.name +
          ' belum disiapkan area kerjanya (kotak prompt tidak terbaca). Klik tab ' +
          account.name + ', klik New Project sendiri sampai kotak prompt siap, ' +
          'lalu mulai lagi. Aplikasi tidak membuka/navigasi halaman sendiri. ' +
          '(scene-' + scene.number + ' / ' + account.name + ')');
      }
      throw new AutoFail('Tombol Generate tidak terbaca di tab ' + account.name +
        ' (skor di bawah 90, ambigu, atau tidak aktif). ' +
        '(scene-' + scene.number + ' / ' + account.name + ')');
    }
    await sleepAuto(control, 500);
  }
}

async function processScene(control, account, tab, scene, prefix) {
  scene.status = 'generate';
  scene.accountId = account.id;
  scene.accountName = account.name;
  scene.detail = '';
  auto.currentAccountId = account.id;
  auto.currentAccountName = account.name;
  auto.currentTabId = tab.tabId;
  activateTab(tab.tabId);
  const view = viewForTab(tab.tabId);
  if (!view) throw new AutoFail('Tab ' + account.name + ' belum terbuka.');
  const wc = view.webContents;
  setAutoMessage('Memeriksa kotak prompt scene-' + scene.number +
    ' di tab ' + account.name + '…');
  if (wc.isLoading()) {
    await Promise.race([
      new Promise(r => wc.once('did-stop-loading', r)),
      sleepAuto(control, autoLogic.PRECHECK_MS)
    ]);
  }
  await waitPageReady(control, view, account, scene, autoLogic.READY_TIMEOUT_MS);

  // Gemini: tiap scene chat baru terpisah (satu scene satu chat).
  if (account.mode === 'gemini') {
    setAutoMessage('Mode Gemini: membuka chat baru terpisah untuk scene-' +
      scene.number + ' di ' + account.name +
      ' (satu scene satu chat, agar video tidak gabung)…');
    let nc = null;
    try { nc = await wc.executeJavaScript(geminiNewChatScript(), true); }
    catch (_) { nc = null; }
    checkStop(control);
    if (!nc || !nc.ok) {
      throw new AutoFail('Chat baru Gemini untuk scene-' + scene.number +
        ' gagal: ' + ((nc && nc.reason) || 'tidak terbaca') +
        '. Antrean berhenti aman; buka chat baru manual di tab ' +
        account.name + ' lalu mulai lagi. Scene tidak ditandai selesai.');
    }
    await waitPageReady(control, view, account, scene, 8000);
  }

  let baseline = { srcs: [], dlCount: 0 };
  try { baseline = await wc.executeJavaScript(mediaBaselineScript(), true) || baseline; }
  catch (_) { /* baseline kosong */ }

  setAutoMessage('Paste prompt dan klik Generate scene-' + scene.number +
    ' di ' + account.name + '…');
  let pasted = null;
  try { pasted = await wc.executeJavaScript(pasteScript(scene.prompt), true); }
  catch (_) { pasted = null; }
  if (!pasted || !pasted.ok) {
    throw new AutoFail((pasted && pasted.reason) ||
      'Prompt scene-' + scene.number + ' tidak terverifikasi di kotak prompt ' + account.name + '.');
  }

  // Klik Generate tepat sekali; bila tidak terverifikasi, fallback
  // Enter sekali. Terpakai hanya naik setelah Generate terverifikasi.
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
    throw new AutoFail('Klik Generate scene-' + scene.number +
      ' tidak terverifikasi di tab ' + account.name + '. Antrean berhenti aman.');
  }
  account.used = (account.used || 0) + 1;
  syncQuota(account);
  saveAccounts();
  scene.detail = 'Generate berjalan, menunggu hasil…';
  setAutoMessage('Generate scene-' + scene.number + ' berjalan di ' +
    account.name + '. Menunggu hasil tampil…');

  // Tunggu hasil maks 10 menit, cek tiap 3 detik. Probe unduh tanpa
  // klik dulu; langkah tidak terbaca langsung menunggu unduh manual
  // menyebut langkahnya, tanpa tebakan/klik berulang.
  const deadline = Date.now() + autoLogic.GENERATE_TIMEOUT_MS;
  for (;;) {
    await sleepAuto(control, autoLogic.POLL_MS);
    checkStop(control);
    const info = await inspectView(view);
    const pageState = info ? autoLogic.detectPageState(info) : 'ready';
    if (pageState === 'failed-card') {
      throw new AutoFail('Generate GAGAL di ' + account.name +
        ': aktivitas yang tidak biasa terdeteksi (kartu Gagal). ' +
        'Antrean berhenti total, tidak retry.', { failedCard: true });
    }
    if (pageState !== 'ready') {
      if (pageState === 'credit') disableForCredit(account);
      throw new AutoFail(pageBlockReason(pageState, account));
    }
    let probe = null;
    try {
      probe = await wc.executeJavaScript(downloadResultScript({
        mode: account.mode, baseline, probeOnly: true
      }), true);
    } catch (_) { probe = null; }
    if (probe && probe.canDownload) {
      scene.status = 'menunggu unduh';
      const expectation = armDownloadExpectation(account, scene, prefix, false);
      let dl = null;
      try {
        dl = await wc.executeJavaScript(downloadResultScript({
          mode: account.mode, baseline, probeOnly: false
        }), true);
      } catch (_) { dl = null; }
      if (!dl || !dl.ok) {
        if (downloadExpectation === expectation) downloadExpectation = null;
        return waitManualDownload(control, account, scene, prefix,
          'Unduh otomatis berhenti di langkah ' + ((dl && dl.step) || 'unduh') +
          ': ' + ((dl && dl.reason) || 'langkah tidak terbaca') + '.');
      }
      setAutoMessage('Hasil scene-' + scene.number +
        ' ditemukan, langkah unduh dijalankan sekali (' + dl.method +
        '). Menunggu file tersimpan ke ' + outputDir + '…');
      const result = await Promise.race([
        expectation.promise,
        sleepAuto(control, 5 * 60 * 1000).then(() => ({ ok: false, state: 'timeout' }))
      ]);
      if (downloadExpectation === expectation) downloadExpectation = null;
      if (verifySavedFile(result)) return { ...result, manual: false, method: dl.method };
      return waitManualDownload(control, account, scene, prefix,
        'Langkah unduh (' + dl.method + ') sudah dijalankan sekali tetapi file ' +
        'tidak terverifikasi tersimpan (' + (result.state || 'gagal') + ').');
    }
    if (probe && probe.manual) {
      return waitManualDownload(control, account, scene, prefix,
        'Unduh otomatis berhenti di langkah ' + (probe.step || 'unduh') +
        ': ' + (probe.reason || 'langkah tidak terbaca') + '.');
    }
    if (Date.now() > deadline) {
      throw new AutoFail('Hasil generate scene-' + scene.number + ' di tab ' +
        account.name + ' belum tampil dalam 10 menit; scene tidak ditandai selesai.');
    }
  }
}

// Berhenti menunggu keputusan pengguna (kartu gagal / kapasitas kurang
// / tab belum terbuka). Centang akun cadangan di tengah antrean tetap
// bisa diubah; kapasitas dihitung ulang saat lanjut.
async function waitAwaiting(control, awaiting, scene, detail) {
  control.awaiting = awaiting;
  control.paused = false;
  auto.phase = 'awaiting';
  auto.awaiting = {
    kind: awaiting.kind,
    accountId: awaiting.accountId || null,
    accountName: awaiting.accountName || '',
    refreshed: false
  };
  scene.detail = detail;
  setAutoMessage(detail);
  try {
    while (control.awaiting && !control.stop) {
      await new Promise(r => setTimeout(r, 400));
    }
  } finally {
    auto.awaiting = null;
    if (!control.stop) auto.phase = 'running';
  }
  checkStop(control);
  return control.failAction || '';
}

async function runAuto(draft) {
  const control = {
    stop: false, paused: false, stickyId: null,
    skippedIds: [], awaiting: null, failAction: ''
  };
  autoControl = control;
  auto.phase = 'running';
  setAutoMessage('Antrean otomatis berjalan.');
  let failure = '';
  let idx = auto.scenes.findIndex(s => s.status !== 'tersimpan');
  if (idx < 0) idx = auto.scenes.length;
  try {
    while (idx < auto.scenes.length) {
      const scene = auto.scenes[idx];
      if (scene.status === 'tersimpan') { idx++; continue; }
      checkStop(control);
      auto.currentIndex = idx;
      // Akun dipilih dinamis tiap scene: jatah akun yang sedang jalan
      // diselesaikan dulu, cadangan yang baru dicentang langsung ikut.
      const account = autoLogic.chooseNextAccount(
        accounts, openTabIds, control.stickyId, control.skippedIds);
      if (!account) {
        const done = auto.scenes.filter(s => s.status === 'tersimpan').length;
        scene.status = 'menunggu';
        await waitAwaiting(control,
          { kind: 'capacity', accountId: null, accountName: '' }, scene,
          'Slot akun kurang: sisa ' + (auto.scenes.length - idx) +
          ' scene, kapasitas akun tercentang sehat ' + queueCapacity(accounts) +
          ' scene. Centang akun cadangan (tabnya dibuka + New Project ' +
          'disiapkan), lalu klik Lanjut — kapasitas dihitung ulang dan ' +
          'antrean lanjut dari scene ini. Scene tersimpan ' + done +
          ' tidak hilang.');
        control.failAction = '';
        continue;
      }
      control.stickyId = account.id;
      auto.currentAccountId = account.id;
      auto.currentAccountName = account.name;
      if (control.paused) await sleepAuto(control, 500);
      const tab = chooseTabForScene(openTabs, account.id, account.queueUsed || 0);
      if (!tab || !viewForTab(tab.tabId)) {
        scene.status = 'menunggu';
        const action = await waitAwaiting(control,
          { kind: 'tab', accountId: account.id, accountName: account.name,
            tabId: tab ? tab.tabId : null }, scene,
          'Tab ' + account.name + ' belum terbuka. Buka tab itu, klik New ' +
          'Project sendiri menyiapkan area kerja, lalu klik Lanjut — atau ' +
          'centang akun cadangan lain lalu Skip akun ini. Sisa ' +
          (auto.scenes.length - idx) + ' scene, kapasitas tercentang sehat ' +
          queueCapacity(accounts) + ' scene.');
        control.failAction = '';
        if (action === 'skip') control.stickyId = null;
        continue;
      }
      scene.status = 'menunggu';
      setAutoMessage('Pindah tab ke ' + account.name + ' untuk scene-' +
        scene.number + ' (Scene ' + (idx + 1) + ' dari ' +
        auto.scenes.length + ')…');
      let result;
      try {
        result = await processScene(control, account, tab, scene, draft.prefix);
      } catch (err) {
        if (err instanceof AutoFail && err.failedCard) {
          // Kartu aktivitas tidak biasa: BERHENTI TOTAL. Tidak retry,
          // tidak lanjut akun berikutnya otomatis. Pengguna memutuskan:
          // Refresh tab akun ini lalu Coba lagi scene ini / Skip akun
          // ini / tambah akun cadangan / Stop / salin manual per prompt.
          scene.status = 'gagal';
          control.stickyId = null;
          const action = await waitAwaiting(control,
            { kind: 'failed-card', accountId: account.id,
              accountName: account.name, tabId: tab.tabId, refreshed: false },
            scene,
            err.message + ' Scene ' + (idx + 1) + ' dari ' +
            auto.scenes.length + ' di akun ' + account.name +
            ' tidak ditandai selesai. Sisa ' + (auto.scenes.length - idx) +
            ' scene, kapasitas akun tercentang sehat ' +
            queueCapacity(accounts) + ' scene. Klik "Refresh tab akun ini" ' +
            'untuk me-refresh tab ' + account.name + ' saja, siapkan area ' +
            'kerjanya, lalu "Coba lagi scene ini"; bila masih gagal klik ' +
            '"Skip akun ini, lanjut akun berikutnya" (boleh centang akun ' +
            'cadangan dulu di tengah antrean), atau Stop lalu salin manual ' +
            'per prompt.');
          control.failAction = '';
          if (action === 'retry') {
            control.stickyId = account.id;
            scene.status = 'menunggu';
            scene.detail = 'Tab ' + account.name +
              ' sudah di-refresh; scene ini dicoba lagi di akun yang sama.';
            setAutoMessage(scene.detail);
          } else {
            scene.status = 'menunggu';
            scene.detail = 'Akun ' + account.name +
              ' di-skip; scene ini dilanjut akun berikutnya/cadangan.';
            setAutoMessage(scene.detail);
          }
          continue;
        }
        throw err;
      }
      recordQueueSuccess(account);
      saveAccounts();
      scene.status = 'tersimpan';
      scene.fileName = result.fileName || path.basename(result.path || '');
      scene.detail = 'Tersimpan (' + scene.fileName + ') dari ' + account.name +
        (result.manual ? ' lewat unduh manual.' : '.') +
        (account.queueExhausted
          ? ' Akun ' + account.name + ' sudah ' + queueLimitOf(account) +
            ' kali, sekarang disable abu-abu dan centangnya hilang.' : '');
      auto.savedCount = auto.scenes.filter(s => s.status === 'tersimpan').length;
      idx++;
      if (account.queueExhausted) control.stickyId = null;
      setAutoMessage('Antrean: scene-' + scene.number +
        ' selesai tersimpan dari ' + account.name + ' (' + auto.savedCount +
        '/' + auto.scenes.length + ').' +
        (account.queueExhausted
          ? ' Akun ' + account.name + ' sudah ' + queueLimitOf(account) +
            ' kali, sekarang disable abu-abu dan centangnya hilang.' : ''));
      // Jeda antar-generate 3 detik selama masih ada scene + akun siap.
      const more = idx < auto.scenes.length &&
        eligibleAccounts(accounts).some(a => !control.skippedIds.includes(a.id));
      if (more && !control.stop) {
        const next = auto.scenes[idx];
        for (let sec = autoLogic.DELAY_SECONDS; sec > 0; sec--) {
          next.status = 'menunggu';
          next.detail = 'Jeda ' + sec + ' detik sebelum generate scene-' +
            next.number + '…';
          setAutoMessage(next.detail);
          await sleepAuto(control, 1000);
        }
      }
    }
  } catch (err) {
    if (err instanceof AutoStop) {
      auto.phase = 'stopped';
      const current = auto.scenes[auto.currentIndex];
      if (current && current.status !== 'tersimpan') {
        current.status = 'dihentikan';
        current.detail = 'Dihentikan pengguna; scene ini tidak ditandai selesai.';
      }
    } else {
      failure = err.message;
      auto.phase = 'error';
      const current = auto.scenes[auto.currentIndex];
      if (current && current.status !== 'tersimpan') {
        current.status = 'gagal';
        current.detail = failure;
      }
    }
  } finally {
    if (downloadExpectation && downloadExpectation.item) {
      try { downloadExpectation.item.cancel(); } catch (_) { /* abaikan */ }
    }
    downloadExpectation = null;
    const wasControl = autoControl === control;
    if (wasControl) autoControl = null;
    const done = auto.scenes.filter(s => s.status === 'tersimpan').length;
    const remaining = auto.scenes.length - done;
    auto.savedCount = done;
    auto.awaiting = null;
    if (control.resetAfter) {
      resetAllAccounts(accounts);
      saveAccounts();
      auto = autoLogic.createAutoState();
      setAutoMessage('Reset / Aktifkan Semua selesai: semua akun kembali ' +
        'normal dan bisa dicentang, centang pilihan antrean dibersihkan, ' +
        'hitungan terpakai kembali 0. Akun, sesi, folder, dan batas ' +
        'existing tidak berubah.');
    } else if (failure) {
      setAutoMessage('Antrean berhenti aman: ' + failure +
        ' Selesai ' + done + ', sisa ' + remaining +
        ' scene tetap terlihat di daftar.');
    } else if (auto.phase === 'stopped' && remaining > 0) {
      setAutoMessage('Antrean dihentikan. Selesai tersimpan ' + done +
        ' dari ' + auto.scenes.length + ', sisa ' + remaining +
        ' belum dijalankan dan tetap terlihat di panel Antrean Otomatis.');
    } else if (remaining > 0) {
      auto.phase = 'stopped';
      setAutoMessage('Kapasitas akun terpilih habis. Selesai tersimpan ' +
        done + ', sisa ' + remaining + ' prompt belum dijalankan. Centang ' +
        'akun lain atau klik Reset / Aktifkan Semua, lalu mulai lagi untuk sisanya.');
    } else {
      auto.phase = 'done';
      setAutoMessage('Antrean selesai: ' + done + ' dari ' +
        auto.scenes.length + ' scene tersimpan di ' + outputDir + '.');
    }
    auto.currentAccountId = null;
    auto.currentTabId = null;
    pushState();
  }
}

async function startAuto(draft) {
  if (autoControl || autoStarting) {
    setStatus('Antrean sudah berjalan. Pakai Pause/Lanjut atau Stop di panel/bar status.');
    return publicState();
  }
  autoStarting = true;
  try {
    return await startAutoChecked(draft);
  } finally {
    autoStarting = false;
  }
}
async function startAutoChecked(draft) {
  applyCreditResets(accounts);
  const cleanDraft = {
    text: String((draft && draft.text) || ''),
    prefix: String((draft && draft.prefix) || 'scene-').trim() || 'scene-',
    startNumber: Math.max(1, Math.floor(Number(draft && draft.startNumber)) || 1)
  };
  const check = validateStart(cleanDraft.text, accounts, openTabIds, cleanDraft.startNumber);
  if (!check.ok) {
    auto.message = check.reason;
    setStatus(check.reason, autoLogic.autoProgressText(auto));
    return publicState();
  }
  // Pracek tab akun yang dibutuhkan rencana (maks 3 detik/akun):
  // login/captcha/kredit/kotak prompt tidak terbaca menolak mulai
  // dengan alasan persis, sebelum scene mana pun jalan.
  const neededIds = new Set((check.plan ? check.plan.plan : []).map(p => p.accountId));
  for (const account of check.preview.ready.filter(a => neededIds.has(a.id))) {
    const tab = chooseTabForScene(openTabs, account.id, account.queueUsed || 0);
    const view = tab && viewForTab(tab.tabId);
    if (!view) {
      const reason = 'Antrean belum dimulai: tab ' + account.name +
        ' belum terbuka. Buka tab itu dan klik New Project sendiri ' +
        'menyiapkan area kerja, lalu Mulai lagi.';
      auto.message = reason;
      setStatus(reason, autoLogic.autoProgressText(auto));
      return publicState();
    }
    const deadline = Date.now() + autoLogic.PRECHECK_MS;
    let info = null;
    let pageState = 'ready';
    for (;;) {
      info = await inspectView(view);
      pageState = info ? autoLogic.detectPageState(info) : 'ready';
      if (pageState !== 'ready' || (info && info.hasPrompt)) break;
      if (Date.now() > deadline) break;
      await new Promise(r => setTimeout(r, 500));
    }
    if (pageState === 'failed-card') {
      const reason = 'Antrean belum dimulai: kartu aktivitas tidak biasa ' +
        'tampil di tab ' + account.name + '. Refresh tab itu manual, ' +
        'siapkan area kerjanya, lalu Mulai lagi.';
      auto.message = reason;
      setStatus(reason, autoLogic.autoProgressText(auto));
      return publicState();
    }
    if (pageState !== 'ready') {
      if (pageState === 'credit') disableForCredit(account);
      const reason = 'Antrean belum dimulai: ' + pageBlockReason(pageState, account);
      auto.message = reason;
      setStatus(reason, autoLogic.autoProgressText(auto));
      return publicState();
    }
    if (!info || !info.hasPrompt) {
      const reason = 'Antrean belum dimulai: Tab ' + account.name +
        ' belum disiapkan area kerjanya (kotak prompt tidak terbaca). ' +
        'Klik tab ' + account.name + ', klik New Project sendiri sampai ' +
        'kotak prompt siap, lalu mulai lagi. Aplikasi tidak ' +
        'membuka/navigasi halaman sendiri.';
      auto.message = reason;
      setStatus(reason, autoLogic.autoProgressText(auto));
      return publicState();
    }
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
      status: old && old.status === 'tersimpan' ? 'tersimpan' : 'menunggu',
      accountId: old && old.status === 'tersimpan' ? old.accountId : null,
      accountName: old && old.status === 'tersimpan' ? old.accountName : '',
      detail: old && old.status === 'tersimpan' ? old.detail : '',
      fileName: old && old.status === 'tersimpan' ? old.fileName : ''
    };
  });
  auto.savedCount = auto.scenes.filter(s => s.status === 'tersimpan').length;
  if (auto.savedCount === auto.scenes.length) {
    auto.phase = 'done';
    setAutoMessage('Semua scene sudah selesai dan tersimpan. Ubah prompt atau Reset untuk jalan baru.');
    return publicState();
  }
  if (!validDir(outputDir)) outputDir = defaultOutputDir();
  runAuto(cleanDraft);
  return publicState();
}

// Pilihan saat antrean berhenti total/menunggu (desktop): Refresh tab
// akun gagal sekali, Coba lagi scene ini sesudah refresh, Skip akun
// ini / Lanjut sesudah centang akun cadangan (kapasitas dihitung ulang).
function queueRefreshFailed() {
  const control = autoControl;
  if (!control || !control.awaiting || control.awaiting.kind !== 'failed-card') {
    setStatus('Tidak ada tab akun gagal yang menunggu di-refresh.');
    return publicState();
  }
  if (control.awaiting.refreshed) {
    setStatus('Tab akun ini sudah di-refresh sekali untuk kegagalan ini. ' +
      'Siapkan area kerjanya, lalu klik Coba lagi scene ini — atau Skip ' +
      'akun ini bila masih macet.');
    return publicState();
  }
  const account = accounts.find(a => a.id === control.awaiting.accountId);
  const view = viewForTab(control.awaiting.tabId);
  if (!view) {
    setStatus('Tab ' + (account ? account.name : 'akun gagal') +
      ' tidak ditemukan. Buka tab akun itu manual, lalu Skip akun ini atau Stop.');
    return publicState();
  }
  control.awaiting.refreshed = true;
  if (auto.awaiting) auto.awaiting.refreshed = true;
  activateTab(control.awaiting.tabId);
  setAutoMessage('Me-refresh tab ' + (account ? account.name : 'akun gagal') +
    ' saja… Antrean tetap berhenti, scene belum ditandai selesai.');
  try { view.webContents.reload(); } catch (err) {
    setStatus('Refresh tab gagal: ' + err.message +
      '. Refresh manual di tab itu, lalu klik Coba lagi scene ini atau Skip akun ini.');
    return publicState();
  }
  setTimeout(() => {
    if (autoControl === control && control.awaiting) {
      setAutoMessage('Tab ' + (account ? account.name : 'akun gagal') +
        ' sudah di-refresh. Siapkan lagi area kerjanya bila perlu (klik ' +
        'New Project / chat baru sampai kotak prompt siap), lalu klik ' +
        '"Coba lagi scene ini" untuk mencoba scene yang sama di akun ini. ' +
        'Bila masih macet, klik "Skip akun ini, lanjut akun berikutnya".');
    }
  }, 2500);
  pushState();
  return publicState();
}
function queueRetryFailed() {
  const control = autoControl;
  if (!control || !control.awaiting || control.awaiting.kind !== 'failed-card') {
    setStatus('Tidak ada scene gagal yang menunggu dicoba lagi.');
    return publicState();
  }
  if (!control.awaiting.refreshed) {
    setStatus('Klik "Refresh tab akun ini" dulu, siapkan area kerjanya, baru Coba lagi scene ini.');
    return publicState();
  }
  const account = accounts.find(a => a.id === control.awaiting.accountId);
  control.failAction = 'retry';
  control.awaiting = null;
  setStatus('Mencoba lagi scene yang sama di akun ' +
    (account ? account.name : 'yang sama') +
    ' setelah refresh. Scene tersimpan tidak hilang.');
  pushState();
  return publicState();
}
function queueSkipFailed() {
  const control = autoControl;
  if (!control || !control.awaiting) {
    setStatus('Tidak ada antrean yang menunggu Skip/Lanjut.');
    return publicState();
  }
  const awaiting = control.awaiting;
  if (awaiting.kind === 'capacity') {
    control.failAction = 'lanjut';
    control.awaiting = null;
    setStatus('Kapasitas akun tercentang sehat sekarang ' +
      queueCapacity(accounts) + ' scene. Antrean lanjut dari scene ini, ' +
      'scene tersimpan tidak hilang.');
    pushState();
    return publicState();
  }
  const account = accounts.find(a => a.id === awaiting.accountId);
  if (account) {
    account.queueSelected = false;
    account.queueUsed = queueLimitOf(account);
    account.queueExhausted = true;
    saveAccounts();
  }
  if (awaiting.accountId && !control.skippedIds.includes(awaiting.accountId)) {
    control.skippedIds.push(awaiting.accountId);
  }
  control.failAction = 'skip';
  control.awaiting = null;
  setStatus('Akun ' + (account ? account.name : 'gagal') +
    ' di-skip dan di-disable. Kapasitas akun tercentang sehat sekarang ' +
    queueCapacity(accounts) + ' scene. Antrean lanjut dari scene yang ' +
    'gagal, scene tersimpan tidak hilang.');
  pushState();
  return publicState();
}

// ---------- IPC ----------
ipcMain.handle('get-state', () => publicState());
ipcMain.handle('toggle-sidebar', () => toggleSidebar());
ipcMain.handle('activate', (_e, id) => activate(id));
ipcMain.handle('activate-tab', (_e, tabId) => activateTab(tabId));
ipcMain.handle('add-tab', (_e, id) => addTab(id));
ipcMain.handle('next-account', () => {
  const next = nextAccount(accounts, activeId);
  if (!next) {
    setStatus('Tidak ada akun aktif di bawah batas. Uncentang Kredit habis, reset hitungan, atau naikkan batas lewat Edit.');
    return publicState();
  }
  return activate(next.id);
});
ipcMain.handle('open-mode', () => activateTab(activeTabId, true));
ipcMain.handle('close-tab', (_e, tabId) => closeAccountTab(tabId));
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
  const wasDisabled = account.disabled;
  Object.assign(account, fields);
  // Desktop: hitungan terpakai hanya direset bila centang "Reset
  // hitungan terpakai ke 0" dipilih; akun nonaktif hanya aktif lagi
  // bila centang "Aktifkan lagi" dipilih (atau reset kredit lewat).
  if (input && input.resetUsed === true) account.used = 0;
  if (wasDisabled && !(input && input.enableAgain === true) &&
      !fields.creditResetAt) {
    account.disabled = true;
  }
  if (input && input.enableAgain === true) {
    account.disabled = false;
    account.creditResetAt = '';
  }
  // Batas scene dinaikkan: jatah yang tadinya habis terbuka lagi.
  if ((account.queueUsed || 0) < queueLimitOf(account)) {
    account.queueExhausted = false;
  }
  syncQuota(account);
  saveAccounts();
  if (modeChanged) {
    for (const tab of tabsForAccount(openTabs, id)) {
      const view = viewForTab(tab.tabId);
      if (view) view.webContents.loadURL(accountUrl(account));
    }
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
  closeAccountViews(id); // hanya kartunya/tabnya; partition sesi tidak dihapus
  openTabs = openTabs.filter(t => t.accountId !== id);
  syncOpenTabIds();
  saveAccounts();
  if (activeId === id) {
    if (openTabs.length) activateTab(openTabs[0].tabId);
    else activate(sortAccounts(accounts)[0].id);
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
  if (result.ok) {
    saveAccounts();
    if (account) {
      setStatus(account.name + (selected
        ? ' dipilih untuk antrean. Kapasitas tercentang sehat sekarang ' +
          queueCapacity(accounts) + ' scene.'
        : ' tidak dipilih untuk antrean. Kapasitas tercentang sehat sekarang ' +
          queueCapacity(accounts) + ' scene.'));
    }
  } else setStatus(result.reason);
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
  setAutoMessage('Reset / Aktifkan Semua selesai: semua akun kembali normal dan bisa dicentang, centang pilihan antrean dibersihkan, hitungan terpakai kembali 0. Akun, sesi, folder, dan batas existing tidak berubah.');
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
  if (autoControl.awaiting) {
    setStatus('Antrean sedang berhenti menunggu keputusan (Refresh/Coba lagi/Skip/Lanjut atau Stop).');
    return publicState();
  }
  autoControl.paused = !autoControl.paused;
  auto.phase = autoControl.paused ? 'paused' : 'running';
  setAutoMessage(autoControl.paused
    ? 'Antrean dijeda. Klik Lanjut untuk meneruskan.'
    : 'Antrean dilanjutkan.');
  return publicState();
});
ipcMain.handle('queue-refresh', () => queueRefreshFailed());
ipcMain.handle('queue-retry', () => queueRetryFailed());
ipcMain.handle('queue-skip', () => queueSkipFailed());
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
