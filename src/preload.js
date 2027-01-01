'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const { sortAccounts, accountCapacity, modeLabel } = require('./accounts');
const { previewQueue } = require('./queue');
const { formatSize } = require('./update');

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
