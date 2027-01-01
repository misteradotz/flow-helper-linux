'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('flowHelper', {
  getState: () => ipcRenderer.invoke('get-state'),
  toggleSidebar: () => ipcRenderer.invoke('toggle-sidebar'),
  activate: id => ipcRenderer.invoke('activate', id),
  addAccount: name => ipcRenderer.invoke('add-account', name),
  renameAccount: (id, name) => ipcRenderer.invoke('rename-account', id, name),
  removeAccount: id => ipcRenderer.invoke('remove-account', id),
  reloadActive: () => ipcRenderer.invoke('reload-active'),
  homeActive: () => ipcRenderer.invoke('home-active'),
  openExternalActive: () => ipcRenderer.invoke('open-external-active'),
  backupSessions: password => ipcRenderer.invoke('backup-sessions', password),
  restorePickFile: () => ipcRenderer.invoke('restore-pick-file'),
  restoreSessions: password => ipcRenderer.invoke('restore-sessions', password),
  restoreCancel: () => ipcRenderer.invoke('restore-cancel'),
  openService: name => ipcRenderer.invoke('open-service', name),
  addJobs: input => ipcRenderer.invoke('add-jobs', input),
  removeJob: id => ipcRenderer.invoke('remove-job', id),
  clearDoneJobs: () => ipcRenderer.invoke('clear-done-jobs'),
  copyPrompt: id => ipcRenderer.invoke('copy-prompt', id),
  markDoneJob: id => ipcRenderer.invoke('mark-done-job', id),
  reopenJob: id => ipcRenderer.invoke('reopen-job', id),
  setCreditReset: date => ipcRenderer.invoke('set-credit-reset', date),
  resetGenerateCount: () => ipcRenderer.invoke('reset-generate-count'),
  checkUpdate: () => ipcRenderer.invoke('check-update'),
  startUpdate: () => ipcRenderer.invoke('start-update'),
  restartUpdate: () => ipcRenderer.invoke('restart-update'),
  onState: cb => ipcRenderer.on('state', (_e, state) => cb(state)),
  onStatus: cb => ipcRenderer.on('account-status', (_e, s) => cb(s))
});
