'use strict';

// Lebar panel akun: penuh menampilkan nama akun, ciut hanya ikon/avatar
// supaya area Flow/Gemini di sebelah kanan lebih lega.
const SIDEBAR_EXPANDED_WIDTH = 340;
const SIDEBAR_COLLAPSED_WIDTH = 72;

function sidebarWidth(collapsed) {
  return collapsed ? SIDEBAR_COLLAPSED_WIDTH : SIDEBAR_EXPANDED_WIDTH;
}

// Pengaturan tersimpan bisa rusak/berasal dari versi lama; hanya nilai
// boolean true yang dianggap sidebar ciut.
function normalizeSidebarCollapsed(value) {
  return value === true;
}

module.exports = {
  SIDEBAR_EXPANDED_WIDTH,
  SIDEBAR_COLLAPSED_WIDTH,
  sidebarWidth,
  normalizeSidebarCollapsed
};
