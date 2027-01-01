'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SIDEBAR_EXPANDED_WIDTH, SIDEBAR_COLLAPSED_WIDTH, HEADER_HEIGHT,
  TABBAR_HEIGHT, STATUSBAR_HEIGHT, QUEUE_PANEL_WIDTH,
  sidebarWidth, normalizeSidebarCollapsed, contentBounds
} = require('../src/sidebar');

test('sidebar penuh 270px, minimize rail 56px', () => {
  assert.equal(SIDEBAR_EXPANDED_WIDTH, 270);
  assert.equal(SIDEBAR_COLLAPSED_WIDTH, 56);
  assert.equal(sidebarWidth(false), 270);
  assert.equal(sidebarWidth(true), 56);
});

test('bounds webview: kanan sidebar, bawah header+tab, di atas bar status', () => {
  assert.deepEqual(
    contentBounds({ width: 1400, height: 860, sidebarCollapsed: false }),
    { x: 270, y: HEADER_HEIGHT + TABBAR_HEIGHT, width: 1130,
      height: 860 - HEADER_HEIGHT - TABBAR_HEIGHT - STATUSBAR_HEIGHT });
  assert.equal(contentBounds({ width: 1400, height: 860, sidebarCollapsed: true }).x, 56);
});

test('dialog menyembunyikan webview, panel antrean menyusutkan dari kanan', () => {
  assert.deepEqual(contentBounds({ width: 1400, height: 860, overlay: true }),
    { x: 0, y: 0, width: 0, height: 0 });
  const queued = contentBounds({ width: 1400, height: 860, queueOpen: true });
  assert.equal(queued.width, 1400 - 270 - QUEUE_PANEL_WIDTH - 24);
  assert.ok(queued.height > 0);
});

test('jendela sempit/pendek: bounds tidak negatif', () => {
  const narrow = contentBounds({ width: 500, height: 300, queueOpen: true });
  assert.equal(narrow.width, 0);
  assert.ok(narrow.height >= 0);
  assert.equal(contentBounds({ width: 0, height: 0 }).height, 0);
});

test('pengaturan ciut hanya true boolean yang diterima', () => {
  assert.equal(normalizeSidebarCollapsed(true), true);
  assert.equal(normalizeSidebarCollapsed(false), false);
  assert.equal(normalizeSidebarCollapsed('true'), false);
  assert.equal(normalizeSidebarCollapsed(undefined), false);
});
