'use strict';

// Tata letak nyaman Flow Helper Linux: titlebar, satu toolbar lega,
// sidebar akun 280px (minimize rail 60px), bar tab, area web, status.
// Bounds utama berasal dari rect #web-area yang diukur renderer, jadi
// WebContentsView native tidak menutupi tombol aplikasi. Fungsi di
// sini adalah fallback sebelum ukuran renderer pertama diterima.
const TITLEBAR_HEIGHT = 48;
const TOOLBAR_HEIGHT = 64;
const RIBBON_TABS_HEIGHT = 0;
const RIBBON_HEIGHT = TOOLBAR_HEIGHT;
const HEADER_HEIGHT = TITLEBAR_HEIGHT + TOOLBAR_HEIGHT;
const TABBAR_HEIGHT = 42;
const STATUSBAR_HEIGHT = 44;
const SIDEBAR_EXPANDED_WIDTH = 280;
const SIDEBAR_COLLAPSED_WIDTH = 60;
const QUEUE_PANEL_WIDTH = 640;

function sidebarWidth(collapsed) {
  return collapsed ? SIDEBAR_COLLAPSED_WIDTH : SIDEBAR_EXPANDED_WIDTH;
}
function normalizeSidebarCollapsed(value) {
  return value === true;
}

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

// Rect dari renderer tidak dipercaya mentah: bulatkan dan jepit ke
// area jendela. Rect kosong berarti webview disembunyikan sementara.
function sanitizeWebBounds(bounds, windowWidth, windowHeight) {
  if (!bounds || typeof bounds !== 'object') return null;
  const maxW = Math.max(0, Math.floor(Number(windowWidth) || 0));
  const maxH = Math.max(0, Math.floor(Number(windowHeight) || 0));
  const x = Math.min(maxW, Math.max(0, Math.round(Number(bounds.x) || 0)));
  const y = Math.min(maxH, Math.max(0, Math.round(Number(bounds.y) || 0)));
  const width = Math.min(maxW - x, Math.max(0, Math.round(Number(bounds.width) || 0)));
  const height = Math.min(maxH - y, Math.max(0, Math.round(Number(bounds.height) || 0)));
  return { x, y, width, height };
}

module.exports = {
  TITLEBAR_HEIGHT, TOOLBAR_HEIGHT, RIBBON_TABS_HEIGHT, RIBBON_HEIGHT,
  HEADER_HEIGHT, TABBAR_HEIGHT, STATUSBAR_HEIGHT,
  SIDEBAR_EXPANDED_WIDTH, SIDEBAR_COLLAPSED_WIDTH, QUEUE_PANEL_WIDTH,
  sidebarWidth, normalizeSidebarCollapsed, contentBounds, sanitizeWebBounds
};
