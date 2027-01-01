'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SIDEBAR_EXPANDED_WIDTH, SIDEBAR_COLLAPSED_WIDTH, HEADER_HEIGHT,
  TABBAR_HEIGHT, STATUSBAR_HEIGHT, QUEUE_PANEL_WIDTH,
  sidebarWidth, normalizeSidebarCollapsed, contentBounds, sanitizeWebBounds
} = require('../src/sidebar');

test('sidebar penuh 280px, minimize rail 60px', () => {
  assert.equal(SIDEBAR_EXPANDED_WIDTH, 280);
  assert.equal(SIDEBAR_COLLAPSED_WIDTH, 60);
  assert.equal(sidebarWidth(false), 280);
  assert.equal(sidebarWidth(true), 60);
});

test('bounds webview: kanan sidebar, bawah header+tab, di atas bar status', () => {
  assert.deepEqual(
    contentBounds({ width: 1400, height: 860, sidebarCollapsed: false }),
    { x: 280, y: HEADER_HEIGHT + TABBAR_HEIGHT, width: 1120,
      height: 860 - HEADER_HEIGHT - TABBAR_HEIGHT - STATUSBAR_HEIGHT });
  assert.equal(contentBounds({ width: 1400, height: 860, sidebarCollapsed: true }).x, 60);
});

test('dialog menyembunyikan webview, panel antrean menyusutkan dari kanan', () => {
  assert.deepEqual(contentBounds({ width: 1400, height: 860, overlay: true }),
    { x: 0, y: 0, width: 0, height: 0 });
  const queued = contentBounds({ width: 1400, height: 860, queueOpen: true });
  assert.equal(queued.width, 1400 - 280 - QUEUE_PANEL_WIDTH - 24);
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

test('bounds terukur renderer dijepit ke jendela dan tidak menutup toolbar', () => {
  assert.deepEqual(
    sanitizeWebBounds({ x: 280.4, y: 154.2, width: 2000, height: 900 }, 1400, 860),
    { x: 280, y: 154, width: 1120, height: 706 });
  assert.deepEqual(
    sanitizeWebBounds({ x: -20, y: -5, width: 100, height: 50 }, 1400, 860),
    { x: 0, y: 0, width: 100, height: 50 });
  assert.equal(sanitizeWebBounds(null, 1400, 860), null);
});
