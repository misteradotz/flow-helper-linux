'use strict';
// Preload jendela utama berjalan dengan sandbox: true. Preload yang
// di-sandbox hanya boleh require('electron') (dan modul bawaan terbatas),
// TIDAK boleh require modul lokal seperti ./accounts — bila dilakukan,
// preload gagal total, window.flowHelper tidak terbentuk, dan semua
// tombol di renderer tidak bisa diklik. Karena itu logika murni kecil
// yang dibutuhkan renderer untuk pratinjau ditulis inline di sini,
// disamakan persis dengan src/accounts.js, src/queue.js, src/update.js.
const { contextBridge, ipcRenderer } = require('electron');

const MAX_QUEUE_PER_ACCOUNT = 2;
const MAX_SCENES = 500;
const HEADING_RE = /^\s*(?:#{1,6}\s*)?scene\s+(\d+)\s*:?\s*(.*)$/i;
const SEPARATOR_RE = /^\s*---\s*$/;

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
  if (!account || account.disabled || account.queueExhausted) return 0;
  const queueRoom = Math.max(0, MAX_QUEUE_PER_ACCOUNT - cleanCount(account.queueUsed));
  const limit = cleanLimit(account.limit);
  const limitRoom = limit > 0 ? Math.max(0, limit - cleanCount(account.used)) : Infinity;
  return Math.min(queueRoom, limitRoom);
}

function parsePrompts(text, startNumber) {
  const start = Math.max(1, Math.floor(Number(startNumber)) || 1);
  const blocks = [];
  let current = null;
  let nextNumber = start;
  const flush = () => {
    if (current && current.lines.join('\n').trim()) {
      blocks.push({
        number: current.number,
        prompt: current.lines.join('\n').trim().slice(0, 8000)
      });
      nextNumber = current.number + 1;
    }
    current = null;
  };
  for (const line of String(text == null ? '' : text).split(/\r?\n/)) {
    if (SEPARATOR_RE.test(line)) { flush(); continue; }
    const heading = line.match(HEADING_RE);
    if (heading) {
      flush();
      current = { number: Math.max(1, Number(heading[1])), lines: [] };
      if (heading[2].trim()) current.lines.push(heading[2].trim());
      continue;
    }
    if (!current) current = { number: nextNumber, lines: [] };
    current.lines.push(line);
  }
  flush();
  return blocks.slice(0, MAX_SCENES);
}

function readyAccounts(accounts, openTabIds) {
  const open = new Set(Array.isArray(openTabIds) ? openTabIds : []);
  return sortAccounts(accounts).filter(a =>
    a.queueSelected && accountCapacity(a) > 0 && open.has(a.id));
}

function previewQueue(text, accounts, openTabIds, startNumber) {
  const prompts = parsePrompts(text, startNumber);
  const ready = readyAccounts(accounts, openTabIds);
  const capacity = ready.reduce((sum, a) => sum + accountCapacity(a), 0);
  const excess = Math.max(0, prompts.length - capacity);
  let label = prompts.length + ' prompt • ' + ready.length +
    ' akun siap • kapasitas ' + capacity;
  if (excess > 0) label += ', ' + excess + ' kelebihan tersisa';
  return { prompts, ready, capacity, excess, label };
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
  modeLabel: mode => modeLabel(mode),
  previewQueue: (text, accounts, openTabIds, startNumber) =>
    previewQueue(text, accounts, openTabIds, startNumber),
  formatSize: bytes => formatSize(bytes),

  getState: () => ipcRenderer.invoke('get-state'),
  toggleSidebar: () => ipcRenderer.invoke('toggle-sidebar'),
  activate: id => ipcRenderer.invoke('activate', id),
  nextAccount: () => ipcRenderer.invoke('next-account'),
  openMode: () => ipcRenderer.invoke('open-mode'),
  closeTab: id => ipcRenderer.invoke('close-tab', id),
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
