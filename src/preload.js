'use strict';
// Preload jendela utama berjalan dengan sandbox: true. Preload yang
// di-sandbox hanya boleh require('electron') (dan modul bawaan terbatas),
// TIDAK boleh require modul lokal seperti ./accounts — bila dilakukan,
// preload gagal total, window.flowHelper tidak terbentuk, dan semua
// tombol di renderer tidak bisa diklik. Karena itu logika murni kecil
// yang dibutuhkan renderer untuk pratinjau ditulis inline di sini,
// disamakan persis dengan src/accounts.js, src/queue.js, src/update.js.
const { contextBridge, ipcRenderer } = require('electron');

// Batas scene per akun (queueLimit): bawaan Flow 2, Gemini 5, maks 99.
function queueLimitOf(account) {
  const v = Number(account && (account.queueLimit != null
    ? account.queueLimit : account.sceneLimit));
  return Number.isFinite(v) && v > 0
    ? Math.min(99, Math.floor(v))
    : (cleanMode(account && account.mode) === 'gemini' ? 5 : 2);
}
const MAX_SCENES = 500;

function cleanCount(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}
function cleanLimit(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}
function cleanMode(v) { return v === 'gemini' ? 'gemini' : 'flow'; }
function modeLabel(mode) { return cleanMode(mode) === 'gemini' ? 'Gemini' : 'Flow'; }

function sortAccounts(accounts) {
  const rank = a => (a.pro ? (cleanMode(a.mode) === 'flow' ? 0 : 1) : 2);
  return (Array.isArray(accounts) ? accounts.slice() : []).sort((a, b) =>
    rank(a) - rank(b) ||
    String(a.name).localeCompare(String(b.name), 'id', { numeric: true, sensitivity: 'base' }));
}

function accountCapacity(account) {
  if (!account || account.disabled) return 0;
  const queueRoom = Math.max(0, queueLimitOf(account) - cleanCount(account.queueUsed));
  const limit = cleanLimit(account.limit);
  const limitRoom = limit > 0 ? Math.max(0, limit - cleanCount(account.used)) : Infinity;
  return Math.min(queueRoom, limitRoom);
}

function parseQueuePrompts(text) {
  const raw = String(text || '').replace(/\r\n?/g, '\n').trim();
  if (!raw) return [];
  const lines = raw.split('\n');
  const cleanBlock = b => {
    const ls = b.trim().split('\n');
    while (ls.length && /^\s*(?:#{1,6}\s*)?scene\s*\d+\s*[:.\-]?\s*$/i.test(ls[0])) ls.shift();
    if (ls.length) ls[0] = ls[0].replace(/^\s*(?:#{1,6}\s*)?scene\s*\d+\s*[:.\-]\s+/i, '');
    return ls.join('\n').trim();
  };
  if (lines.some(l => /^\s*---\s*$/.test(l))) {
    return raw.split(/^\s*---\s*$/m).map(cleanBlock).filter(Boolean);
  }
  const heading = /^\s*(?:#{1,6}\s*)?scene\s*\d+\s*[:.\-]?\s*$/i;
  const headingInline = /^\s*(?:#{1,6}\s*)?scene\s*\d+\s*[:.\-]\s+(.+)$/i;
  if (lines.some(l => heading.test(l) || headingInline.test(l))) {
    const blocks = [];
    let cur = null;
    for (const line of lines) {
      const inline = line.match(headingInline);
      if (heading.test(line)) { if (cur !== null) blocks.push(cur); cur = []; }
      else if (inline) { if (cur !== null) blocks.push(cur); cur = [inline[1]]; }
      else { if (cur === null) cur = []; cur.push(line); }
    }
    if (cur !== null) blocks.push(cur);
    return blocks.map(b => b.join('\n').trim()).filter(Boolean);
  }
  return raw.split(/\n[ \t]*\n+/).map(b => b.trim()).filter(Boolean);
}
function parsePrompts(text, startNumber) {
  const start = Math.max(1, Math.floor(Number(startNumber)) || 1);
  return parseQueuePrompts(text).slice(0, MAX_SCENES)
    .map((prompt, i) => ({ number: start + i, prompt: prompt.slice(0, 8000) }));
}

function eligibleAccounts(accounts) {
  return sortAccounts(accounts).filter(a =>
    a.queueSelected && accountCapacity(a) > 0);
}
function readyAccounts(accounts, openTabIds) {
  const open = new Set(Array.isArray(openTabIds) ? openTabIds : []);
  return eligibleAccounts(accounts).filter(a => open.has(a.id));
}

function previewQueue(text, accounts, openTabIds, startNumber) {
  const prompts = parsePrompts(text, startNumber);
  const ready = eligibleAccounts(accounts);
  const capacity = ready.reduce((sum, a) => sum + accountCapacity(a), 0);
  const excess = Math.max(0, prompts.length - capacity);
  let label = prompts.length + ' prompt terdeteksi • ' + ready.length +
    ' akun antrean siap • kapasitas ' + capacity + ' scene';
  if (excess > 0) label += ' • ' + excess + ' prompt melebihi kapasitas dan akan tersisa';
  return { prompts, ready, capacity, excess, label: label + '.' };
}

function formatSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + ' KB';
  return (n / (1024 * 1024)).toFixed(1).replace('.', ',') + ' MB';
}

contextBridge.exposeInMainWorld('flowHelper', {
  // Logika murni yang sama dengan proses utama, untuk pratinjau panel.
  sortAccounts: accounts => sortAccounts(accounts),
  accountCapacity: account => accountCapacity(account),
  queueLimitOf: account => queueLimitOf(account),
  modeLabel: mode => modeLabel(mode),
  previewQueue: (text, accounts, openTabIds, startNumber) =>
    previewQueue(text, accounts, openTabIds, startNumber),
  formatSize: bytes => formatSize(bytes),

  getState: () => ipcRenderer.invoke('get-state'),
  toggleSidebar: () => ipcRenderer.invoke('toggle-sidebar'),
  activate: id => ipcRenderer.invoke('activate', id),
  nextAccount: () => ipcRenderer.invoke('next-account'),
  openMode: () => ipcRenderer.invoke('open-mode'),
  closeTab: tabId => ipcRenderer.invoke('close-tab', tabId),
  activateTab: tabId => ipcRenderer.invoke('activate-tab', tabId),
  addTab: id => ipcRenderer.invoke('add-tab', id),
  setOverlay: open => ipcRenderer.invoke('set-overlay', open),
  setQueueOpen: open => ipcRenderer.invoke('set-queue-open', open),
  setWebBounds: bounds => ipcRenderer.invoke('set-web-bounds', bounds),
  addAccount: input => ipcRenderer.invoke('add-account', input),
  editAccount: (id, input) => ipcRenderer.invoke('edit-account', id, input),
  removeAccount: id => ipcRenderer.invoke('remove-account', id),
  setCredit: (id, checked) => ipcRenderer.invoke('set-credit', id, checked),
  setQueueSelected: (id, selected) => ipcRenderer.invoke('set-queue-selected', id, selected),
  resetAll: () => ipcRenderer.invoke('reset-all'),
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  openFolder: () => ipcRenderer.invoke('open-folder'),
  setNextFileName: name => ipcRenderer.invoke('set-next-file-name', name),
  openExternal: url => ipcRenderer.invoke('open-external', url),
  queueStart: draft => ipcRenderer.invoke('queue-start', draft),
  queuePause: () => ipcRenderer.invoke('queue-pause'),
  queueStop: () => ipcRenderer.invoke('queue-stop'),
  queueRefresh: () => ipcRenderer.invoke('queue-refresh'),
  queueRetry: () => ipcRenderer.invoke('queue-retry'),
  queueSkip: () => ipcRenderer.invoke('queue-skip'),
  backupSessions: password => ipcRenderer.invoke('backup-sessions', password),
  restorePickFile: () => ipcRenderer.invoke('restore-pick-file'),
  restoreSessions: password => ipcRenderer.invoke('restore-sessions', password),
  restoreCancel: () => ipcRenderer.invoke('restore-cancel'),
  openBackupFolder: dir => ipcRenderer.invoke('open-backup-folder', dir),
  checkUpdate: () => ipcRenderer.invoke('check-update'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  restartUpdate: () => ipcRenderer.invoke('restart-update'),
  onState: cb => ipcRenderer.on('state', (_e, state) => cb(state))
});
