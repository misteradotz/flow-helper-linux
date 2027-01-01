'use strict';
// Tab per akun (Desktop v1.0.15): urutan openTabIds dipulihkan saat
// aplikasi dibuka, webview tab lain tetap hidup tersembunyi, menutup tab
// melepas webview-nya saja (profil dan sesi tetap tersimpan).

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
function openTab(tabIds, accountId) {
  const tabs = Array.isArray(tabIds) ? tabIds.slice() : [];
  if (accountId && !tabs.includes(accountId)) tabs.push(accountId);
  return tabs;
}
// Tutup tab: tetangga kanan (else kiri) menjadi aktif.
function closeTab(tabIds, accountId, activeId) {
  const tabs = Array.isArray(tabIds) ? tabIds.slice() : [];
  const idx = tabs.indexOf(accountId);
  if (idx < 0) return { tabs, activeId: activeId || null };
  tabs.splice(idx, 1);
  let nextActive = activeId || null;
  if (activeId === accountId) nextActive = tabs[idx] || tabs[idx - 1] || null;
  return { tabs, activeId: nextActive };
}
// Tab terakhir tidak boleh ditutup; tab akun yang sedang dipakai antrean
// otomatis tidak boleh ditutup sampai Stop.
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

module.exports = { sanitizeTabIds, openTab, closeTab, canCloseTab };
