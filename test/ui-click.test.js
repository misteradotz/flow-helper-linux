'use strict';
// Self-check klik renderer tanpa Electron GUI: DOM minimal + bridge
// palsu menjalankan app.js sungguhan dan mengklik tombol utama.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

class ClassList {
  constructor(el) { this.el = el; }
  add(...names) { names.forEach(n => this.el.classes.add(n)); }
  remove(...names) { names.forEach(n => this.el.classes.delete(n)); }
  contains(name) { return this.el.classes.has(name); }
  toggle(name, force) {
    const on = force === undefined ? !this.contains(name) : !!force;
    if (on) this.add(name); else this.remove(name);
    return on;
  }
}
class El {
  constructor(tag, id) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.id = id || '';
    this.children = [];
    this.classes = new Set();
    this.classList = new ClassList(this);
    this.style = {};
    this.dataset = {};
    this.listeners = {};
    this.textContent = '';
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.open = false;
    this.title = '';
    this._innerHTML = '';
    this._query = {};
  }
  set className(v) { this.classes = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get className() { return [...this.classes].join(' '); }
  set innerHTML(v) { this._innerHTML = String(v); if (!v) this.children = []; }
  get innerHTML() { return this._innerHTML; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  async fire(type, event) {
    const e = Object.assign({
      target: this, preventDefault() {}, stopPropagation() {}
    }, event || {});
    for (const fn of this.listeners[type] || []) await fn(e);
  }
  click() { return this.fire('click'); }
  appendChild(child) { this.children.push(child); return child; }
  querySelector(sel) {
    if (!this._query[sel]) this._query[sel] = new El('input');
    return this._query[sel];
  }
  closest() { return null; }
  setAttribute(name, value) { this[name] = value; }
  focus() {}
  select() {}
  showModal() { this.open = true; }
  show() { this.open = true; }
  close() {
    this.open = false;
    for (const fn of this.listeners.close || []) fn({ target: this });
  }
  getBoundingClientRect() {
    if (this.id === 'queue-panel') {
      return { left: 752, right: 1392, top: 120, bottom: 800, width: 640, height: 680 };
    }
    return { left: 280, right: 1400, top: 154, bottom: 816, width: 1120, height: 662 };
  }
}

test('klik tombol utama, dialog, antrean, dan update benar-benar bekerja', async () => {
  const root = path.join(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'src/index.html'), 'utf8');
  const appCode = fs.readFileSync(path.join(root, 'src/app.js'), 'utf8');
  const elements = new Map();
  for (const m of html.matchAll(/<([a-z]+)[^>]* id="([^"]+)"/g)) {
    elements.set(m[2], new El(m[1], m[2]));
  }
  const dialogs = [...elements.values()].filter(el => el.tagName === 'DIALOG');
  const closeButtons = [...html.matchAll(/data-close-dialog="([^"]+)"/g)].map(m => {
    const el = new El('button');
    el.dataset.closeDialog = m[1];
    return el;
  });
  const body = new El('body');
  const document = {
    body,
    activeElement: null,
    getElementById: id => elements.get(id) || null,
    createElement: tag => new El(tag),
    querySelector: sel => sel === 'dialog[open]'
      ? dialogs.find(d => d.open) || null : null,
    querySelectorAll: sel => {
      if (sel === 'dialog') return dialogs;
      if (sel === '[data-close-dialog]') return closeButtons;
      return [];
    },
    addEventListener() {}
  };
  const account = {
    id: 'akun1', name: 'Akun 1', mode: 'flow', email: '', used: 0,
    limit: 0, pro: false, disabled: false, queueSelected: true,
    queueUsed: 0, queueExhausted: false, creditResetAt: ''
  };
  const baseState = {
    accounts: [account], activeId: 'akun1',
    openTabs: [{ tabId: 'tab-akun1', accountId: 'akun1' }],
    activeTabId: 'tab-akun1', openTabIds: ['akun1'],
    outputDir: '/tmp/hasil', nextFileName: '', lastDownload: null,
    sidebarCollapsed: false, version: '1.0.15', update: null,
    updateState: { phase: 'idle' },
    auto: { phase: 'idle', scenes: [], savedCount: 0, message: '', detail: '' },
    statusText: '', statusProgress: ''
  };
  const calls = [];
  const stateResult = name => async (...args) => {
    calls.push([name, ...args]);
    return structuredClone(baseState);
  };
  const bridge = {
    sortAccounts: a => a.slice(),
    accountCapacity: () => 2,
    queueLimitOf: () => 2,
    modeLabel: m => m === 'gemini' ? 'Gemini' : 'Flow',
    previewQueue: () => ({ prompts: [], ready: [], capacity: 0, excess: 0,
      label: '0 prompt • 0 akun siap • kapasitas 0' }),
    formatSize: () => '',
    getState: stateResult('getState'),
    toggleSidebar: stateResult('toggleSidebar'),
    activate: stateResult('activate'),
    activateTab: stateResult('activateTab'),
    addTab: stateResult('addTab'),
    nextAccount: stateResult('nextAccount'),
    openMode: stateResult('openMode'),
    closeTab: stateResult('closeTab'),
    setOverlay: async open => { calls.push(['setOverlay', open]); },
    setQueueOpen: async open => { calls.push(['setQueueOpen', open]); },
    setWebBounds: async bounds => { calls.push(['setWebBounds', bounds]); },
    addAccount: stateResult('addAccount'),
    editAccount: stateResult('editAccount'),
    removeAccount: stateResult('removeAccount'),
    setCredit: stateResult('setCredit'),
    setQueueSelected: stateResult('setQueueSelected'),
    resetAll: stateResult('resetAll'),
    pickFolder: stateResult('pickFolder'),
    openFolder: stateResult('openFolder'),
    setNextFileName: stateResult('setNextFileName'),
    openExternal: stateResult('openExternal'),
    queueStart: stateResult('queueStart'),
    queuePause: stateResult('queuePause'),
    queueStop: stateResult('queueStop'),
    queueRefresh: stateResult('queueRefresh'),
    queueRetry: stateResult('queueRetry'),
    queueSkip: stateResult('queueSkip'),
    backupSessions: async () => ({ ok: false, canceled: true, message: 'Batal' }),
    restorePickFile: async () => ({ ok: false, canceled: true }),
    restoreSessions: async () => ({ ok: false, canceled: true }),
    restoreCancel: async () => {},
    openBackupFolder: stateResult('openBackupFolder'),
    checkUpdate: stateResult('checkUpdate'),
    installUpdate: stateResult('installUpdate'),
    restartUpdate: stateResult('restartUpdate'),
    onState: () => {}
  };
  elements.get('queue-prefix').value = 'scene-';
  elements.get('queue-start-number').value = '1';
  const windowListeners = {};
  const sandbox = {
    console,
    document,
    structuredClone,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: fn => { fn(); return 1; },
    cancelAnimationFrame() {},
    ResizeObserver: class { observe() {} },
    window: null
  };
  sandbox.window = {
    flowHelper: bridge,
    addEventListener: (type, fn) => { windowListeners[type] = fn; },
    ResizeObserver: sandbox.ResizeObserver
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(appCode, sandbox, { filename: 'src/app.js' });
  await new Promise(r => setImmediate(r));

  const click = async id => {
    const el = elements.get(id);
    assert.ok(el, id);
    assert.ok((el.listeners.click || []).length, id + ' punya handler klik');
    await el.click();
  };
  await click('toggle-sidebar');
  await click('next-account');
  await click('open-mode');
  await click('reset-all');
  await click('pick-folder');
  await click('check-update');
  await click('install-update');
  await click('status-open-folder');

  await click('add');
  assert.equal(elements.get('account-dlg').open, true, 'dialog tambah akun tampil');
  await click('account-cancel');
  assert.equal(elements.get('account-dlg').open, false, 'dialog bisa ditutup');

  await click('help');
  assert.equal(elements.get('help-dlg').open, true);
  await closeButtons.find(b => b.dataset.closeDialog === 'help-dlg').click();
  assert.equal(elements.get('help-dlg').open, false);

  await click('backup');
  assert.equal(elements.get('pwd-dlg').open, true);
  await click('pwd-cancel');
  assert.equal(elements.get('pwd-dlg').open, false);
  await click('restore');

  await click('generate-auto');
  assert.equal(elements.get('queue-panel').classList.contains('show'), true);
  assert.equal(body.classList.contains('queue-open'), true);
  await click('queue-start');
  await click('queue-refresh');
  await click('queue-retry');
  await click('queue-skip');
  await click('queue-pause');
  await click('queue-stop');
  await click('queue-reset');
  await click('queue-close');
  assert.equal(elements.get('queue-panel').classList.contains('show'), false);

  await click('status-auto');
  assert.equal(elements.get('queue-panel').classList.contains('show'), true);
  await click('queue-close');

  const names = calls.map(c => c[0]);
  for (const name of ['toggleSidebar', 'nextAccount', 'openMode', 'resetAll',
    'pickFolder', 'checkUpdate', 'installUpdate', 'openFolder',
    'queueStart', 'queueRefresh', 'queueRetry', 'queueSkip',
    'queuePause', 'queueStop', 'setWebBounds']) {
    assert.ok(names.includes(name), name + ' terpanggil dari klik');
  }
  const bounds = calls.filter(c => c[0] === 'setWebBounds').at(-1)[1];
  assert.equal(bounds.x, 280);
  assert.equal(bounds.y, 154);
});
