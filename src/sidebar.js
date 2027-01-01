'use strict';

// Tata letak jendela (samakan Desktop v1.0.15 Friday): ribbon di atas,
// sidebar akun 270px (minimize jadi ikon saja 72px), bar tab akun di
// atas area web, webview mengisi sisanya.
const SIDEBAR_EXPANDED_WIDTH = 270;
const SIDEBAR_COLLAPSED_WIDTH = 72;
const RIBBON_HEIGHT = 96;
const TABBAR_HEIGHT = 42;

function sidebarWidth(collapsed) {
  return collapsed ? SIDEBAR_COLLAPSED_WIDTH : SIDEBAR_EXPANDED_WIDTH;
}

// Pengaturan tersimpan bisa rusak/berasal dari versi lama; hanya nilai
// boolean true yang dianggap sidebar ciut.
function normalizeSidebarCollapsed(value) {
  return value === true;
}

// Bounds webview akun aktif. Saat overlay (modal Antrean Otomatis/dialog)
// terbuka, webview disembunyikan (0x0) supaya modal renderer tidak
// tertutup tampilan native webview.
function contentBounds(input) {
  const width = Math.max(0, Number(input && input.width) || 0);
  const height = Math.max(0, Number(input && input.height) || 0);
  if (input && input.overlay) return { x: 0, y: 0, width: 0, height: 0 };
  const sidebar = sidebarWidth(input && input.sidebarCollapsed);
  const top = RIBBON_HEIGHT + TABBAR_HEIGHT;
  return {
    x: sidebar,
    y: top,
    width: Math.max(0, width - sidebar),
    height: Math.max(0, height - top)
  };
}

module.exports = {
  SIDEBAR_EXPANDED_WIDTH,
  SIDEBAR_COLLAPSED_WIDTH,
  RIBBON_HEIGHT,
  TABBAR_HEIGHT,
  sidebarWidth,
  normalizeSidebarCollapsed,
  contentBounds
};
