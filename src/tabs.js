'use strict';
// Tab per akun/profil (samakan Desktop v1.0.15): tiap akun yang dibuka
// jadi satu tab dengan webview partition persist sendiri. Menutup tab
// hanya menutup tampilannya; akun + sesi login tetap tersimpan.
// Logika murni supaya bisa diuji tanpa Electron.

function sanitizeTabIds(raw, accounts) {
  const valid = new Set((Array.isArray(accounts) ? accounts : []).map(a => a.id));
  const seen = new Set();
  const out = [];
  for (const id of Array.isArray(raw) ? raw : []) {
    if (typeof id !== 'string' || !valid.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

// Buka tab akun (atau pindah ke tab yang sudah ada). Urutan tab stabil.
function openTab(tabIds, accountId) {
  const tabs = Array.isArray(tabIds) ? tabIds.slice() : [];
  if (accountId && !tabs.includes(accountId)) tabs.push(accountId);
  return tabs;
}

// Tutup tab: kembalikan tab tersisa + akun aktif berikutnya (tetangga
// kanan, else kiri, else null). Akunnya sendiri tidak dihapus.
function closeTab(tabIds, accountId, activeId) {
  const tabs = Array.isArray(tabIds) ? tabIds.slice() : [];
  const idx = tabs.indexOf(accountId);
  if (idx < 0) return { tabs, activeId: activeId || null };
  tabs.splice(idx, 1);
  let nextActive = activeId || null;
  if (activeId === accountId) {
    nextActive = tabs[idx] || tabs[idx - 1] || null;
  }
  return { tabs, activeId: nextActive };
}

module.exports = { sanitizeTabIds, openTab, closeTab };
