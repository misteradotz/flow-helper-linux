'use strict';
// Tab per akun + tab tambahan akun yang sama (desktop terbaru, tombol
// + Tab khusus Gemini): state openTabs [{tabId, accountId}] dan
// activeTabId dipulihkan saat aplikasi dibuka; openTabIds adalah daftar
// unik accountId yang diturunkan darinya (kompatibilitas data lama).
// Webview tab lain tetap hidup tersembunyi; menutup tab melepas
// webview-nya saja (profil dan sesi tetap tersimpan di partition akun).

function sanitizeTabs(rawTabs, rawTabIds, accounts, activeId, activeTabId) {
  const valid = new Set((Array.isArray(accounts) ? accounts : []).map(a => a.id));
  let tabs = (Array.isArray(rawTabs) ? rawTabs : [])
    .filter(t => t && typeof t.tabId === 'string' && t.tabId && valid.has(t.accountId))
    .map(t => ({ tabId: t.tabId, accountId: t.accountId }));
  if (!tabs.length && Array.isArray(rawTabIds)) {
    tabs = rawTabIds.filter(id => valid.has(id))
      .map(id => ({ tabId: 'tab-' + id, accountId: id }));
  }
  const seen = new Set();
  tabs = tabs.filter(t => !seen.has(t.tabId) && seen.add(t.tabId));
  if (activeId && valid.has(activeId) && !tabs.some(t => t.accountId === activeId)) {
    tabs.push({ tabId: 'tab-' + activeId, accountId: activeId });
  }
  const current = tabs.find(t => t.tabId === activeTabId) ||
    tabs.find(t => t.accountId === activeId) || tabs[0] || null;
  return {
    tabs,
    activeTabId: current ? current.tabId : null,
    activeId: current ? current.accountId : (activeId || null),
    openTabIds: [...new Set(tabs.map(t => t.accountId))]
  };
}

function newTabId(accountId, now, rand) {
  return 'tab-' + accountId + '-' +
    (now || Date.now()).toString(36) +
    Math.floor((rand == null ? Math.random() : rand) * 1e6).toString(36);
}

// Klik kartu akun: aktifkan tab akun itu yang sudah ada (tab aktif bila
// akun sama), atau buat tab pertamanya. Tidak membuat tab ganda.
function ensureAccountTab(tabs, accountId, activeTabId) {
  const list = Array.isArray(tabs) ? tabs.slice() : [];
  let tab = list.find(t => t.tabId === activeTabId && t.accountId === accountId) ||
    list.find(t => t.accountId === accountId);
  if (!tab) {
    tab = { tabId: 'tab-' + accountId, accountId };
    if (list.some(t => t.tabId === tab.tabId)) {
      tab = { tabId: newTabId(accountId), accountId };
    }
    list.push(tab);
  }
  return { tabs: list, tab };
}

// Tombol + Tab: tab tambahan akun yang sama (sesi/partition sama).
function addAccountTab(tabs, accountId, now, rand) {
  const list = Array.isArray(tabs) ? tabs.slice() : [];
  const tab = { tabId: newTabId(accountId, now, rand), accountId };
  list.push(tab);
  return { tabs: list, tab };
}

// Tutup tab: tetangga kanan (else kiri) menjadi aktif.
function closeTabById(tabs, tabId, activeTabId) {
  const list = Array.isArray(tabs) ? tabs.slice() : [];
  const idx = list.findIndex(t => t.tabId === tabId);
  if (idx < 0) return { tabs: list, activeTabId: activeTabId || null, closed: null };
  const [closed] = list.splice(idx, 1);
  let nextActive = activeTabId || null;
  if (activeTabId === tabId) {
    const next = list[idx] || list[idx - 1] || null;
    nextActive = next ? next.tabId : null;
  }
  return { tabs: list, activeTabId: nextActive, closed };
}

// Tab terakhir tidak boleh ditutup; tab yang sedang dipakai antrean
// otomatis tidak boleh ditutup sampai Stop.
function canCloseTabById(tabs, tabId, auto) {
  const list = Array.isArray(tabs) ? tabs : [];
  if (!list.some(t => t.tabId === tabId)) return { ok: false, reason: 'Tab tidak ditemukan.' };
  if (list.length <= 1) {
    return { ok: false, reason: 'Tab terakhir tidak bisa ditutup. Minimal satu tab harus terbuka.' };
  }
  if (auto && (auto.phase === 'running' || auto.phase === 'paused' ||
      auto.phase === 'awaiting') && auto.currentTabId === tabId) {
    return { ok: false, reason: 'Tab ini sedang dipakai antrean otomatis. Klik Stop dulu sebelum menutup tab.' };
  }
  return { ok: true, reason: '' };
}

// Scene berikutnya akun sama memakai tab berikutnya bila tersedia
// (rotasi berdasarkan queueUsed), tetap di akun yang sama.
function chooseTabForScene(tabs, accountId, usedCount) {
  const mine = (Array.isArray(tabs) ? tabs : []).filter(t => t && t.accountId === accountId);
  if (!mine.length) return null;
  return mine[Math.abs(Math.floor(Number(usedCount)) || 0) % mine.length];
}

function tabsForAccount(tabs, accountId) {
  return (Array.isArray(tabs) ? tabs : []).filter(t => t.accountId === accountId);
}
function openAccountIds(tabs) {
  return [...new Set((Array.isArray(tabs) ? tabs : []).map(t => t.accountId))];
}

// --- API lama berbasis openTabIds (dipertahankan untuk pemanggil lama) ---
function sanitizeTabIds(raw, accounts) {
  return sanitizeTabs(null, raw, accounts, null, null).openTabIds;
}
function openTab(tabIds, accountId) {
  const tabs = Array.isArray(tabIds) ? tabIds.slice() : [];
  if (accountId && !tabs.includes(accountId)) tabs.push(accountId);
  return tabs;
}
function closeTab(tabIds, accountId, activeId) {
  const tabs = Array.isArray(tabIds) ? tabIds.slice() : [];
  const idx = tabs.indexOf(accountId);
  if (idx < 0) return { tabs, activeId: activeId || null };
  tabs.splice(idx, 1);
  let nextActive = activeId || null;
  if (activeId === accountId) nextActive = tabs[idx] || tabs[idx - 1] || null;
  return { tabs, activeId: nextActive };
}
function canCloseTab(tabIds, accountId, auto) {
  const tabs = Array.isArray(tabIds) ? tabIds : [];
  if (!tabs.includes(accountId)) return { ok: false, reason: 'Tab tidak ditemukan.' };
  if (tabs.length <= 1) {
    return { ok: false, reason: 'Tab terakhir tidak bisa ditutup. Minimal satu tab harus terbuka.' };
  }
  if (auto && (auto.phase === 'running' || auto.phase === 'paused') &&
      auto.currentAccountId === accountId) {
    return { ok: false, reason: 'Tab ini sedang dipakai antrean otomatis. Klik Stop dulu sebelum menutup tab.' };
  }
  return { ok: true, reason: '' };
}

module.exports = {
  sanitizeTabs, newTabId, ensureAccountTab, addAccountTab,
  closeTabById, canCloseTabById, chooseTabForScene, tabsForAccount,
  openAccountIds, sanitizeTabIds, openTab, closeTab, canCloseTab
};
