'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SIDEBAR_EXPANDED_WIDTH,
  SIDEBAR_COLLAPSED_WIDTH,
  RIBBON_HEIGHT,
  TABBAR_HEIGHT,
  sidebarWidth,
  normalizeSidebarCollapsed,
  contentBounds
} = require('../src/sidebar');

test('sidebar penuh 270px, minimize 72px ikon saja', () => {
  assert.equal(SIDEBAR_EXPANDED_WIDTH, 270);
  assert.equal(SIDEBAR_COLLAPSED_WIDTH, 72);
  assert.equal(sidebarWidth(false), 270);
  assert.equal(sidebarWidth(true), 72);
});

test('bounds webview: kanan sidebar, bawah ribbon + bar tab; overlay menyembunyikan', () => {
  assert.deepEqual(
    contentBounds({ width: 1280, height: 820, sidebarCollapsed: false }),
    { x: 270, y: RIBBON_HEIGHT + TABBAR_HEIGHT, width: 1010, height: 820 - RIBBON_HEIGHT - TABBAR_HEIGHT });
  assert.equal(contentBounds({ width: 1280, height: 820, sidebarCollapsed: true }).x, 72);
  assert.deepEqual(
    contentBounds({ width: 1280, height: 820, overlay: true }),
    { x: 0, y: 0, width: 0, height: 0 });
});

test('pengaturan ciut hanya true boolean yang diterima', () => {
  assert.equal(normalizeSidebarCollapsed(true), true);
  assert.equal(normalizeSidebarCollapsed(false), false);
  assert.equal(normalizeSidebarCollapsed('true'), false);
  assert.equal(normalizeSidebarCollapsed(undefined), false);
  assert.equal(normalizeSidebarCollapsed(null), false);
});
