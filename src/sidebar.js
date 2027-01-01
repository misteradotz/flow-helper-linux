'use strict';

// Tata letak jendela (Desktop v1.0.15): titlebar gradasi, tab ribbon
// Akun/Sesi/Bantuan, ribbon, lalu sidebar akun 270px (minimize jadi rail
// avatar 56px) di kiri dan bar tab + webview + bar status di kanan.
const TITLEBAR_HEIGHT = 40;
const RIBBON_TABS_HEIGHT = 30;
const RIBBON_HEIGHT = 76;
const HEADER_HEIGHT = TITLEBAR_HEIGHT + RIBBON_TABS_HEIGHT + RIBBON_HEIGHT;
const TABBAR_HEIGHT = 35;
const STATUSBAR_HEIGHT = 34;
const SIDEBAR_EXPANDED_WIDTH = 270;
const SIDEBAR_COLLAPSED_WIDTH = 56;
const QUEUE_PANEL_WIDTH = 640;

function sidebarWidth(collapsed) {
  return collapsed ? SIDEBAR_COLLAPSED_WIDTH : SIDEBAR_EXPANDED_WIDTH;
}
function normalizeSidebarCollapsed(value) {
  return value === true;
}

// Bounds webview akun aktif. Dialog modal menyembunyikan webview (0x0).
// Panel antrean tidak menyembunyikan webview: panel melayang di kanan
// dan webview menyusut ke sisanya supaya halaman + aplikasi di luar
// panel tetap terlihat dan bisa diklik (webview Linux adalah tampilan
// native, tidak bisa ditimpa modal renderer seperti webview tag).
function contentBounds(input) {
  const width = Math.max(0, Number(input && input.width) || 0);
  const height = Math.max(0, Number(input && input.height) || 0);
  if (input && input.overlay) return { x: 0, y: 0, width: 0, height: 0 };
  const sidebar = sidebarWidth(input && input.sidebarCollapsed);
  const top = HEADER_HEIGHT + TABBAR_HEIGHT;
  let contentWidth = Math.max(0, width - sidebar);
  if (input && input.queueOpen) {
    contentWidth = Math.max(0, contentWidth - QUEUE_PANEL_WIDTH - 24);
  }
  return {
    x: sidebar,
    y: top,
    width: contentWidth,
    height: Math.max(0, height - top - STATUSBAR_HEIGHT)
  };
}

module.exports = {
  TITLEBAR_HEIGHT, RIBBON_TABS_HEIGHT, RIBBON_HEIGHT, HEADER_HEIGHT,
  TABBAR_HEIGHT, STATUSBAR_HEIGHT,
  SIDEBAR_EXPANDED_WIDTH, SIDEBAR_COLLAPSED_WIDTH, QUEUE_PANEL_WIDTH,
  sidebarWidth, normalizeSidebarCollapsed, contentBounds
};
