'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SIDEBAR_EXPANDED_WIDTH,
  SIDEBAR_COLLAPSED_WIDTH,
  sidebarWidth,
  normalizeSidebarCollapsed
} = require('../src/sidebar');

test('sidebar penuh 340px, ciut 72px ikon saja', () => {
  assert.equal(SIDEBAR_EXPANDED_WIDTH, 340);
  assert.equal(SIDEBAR_COLLAPSED_WIDTH, 72);
  assert.equal(sidebarWidth(false), 340);
  assert.equal(sidebarWidth(true), 72);
});

test('pengaturan ciut hanya true boolean yang diterima', () => {
  assert.equal(normalizeSidebarCollapsed(true), true);
  assert.equal(normalizeSidebarCollapsed(false), false);
  assert.equal(normalizeSidebarCollapsed('true'), false);
  assert.equal(normalizeSidebarCollapsed(undefined), false);
  assert.equal(normalizeSidebarCollapsed(null), false);
});
