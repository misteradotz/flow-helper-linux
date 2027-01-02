'use strict';
// Renderer Flow Helper Linux: toolbar lega, sidebar kartu akun, bar tab,
// bar status, dialog akun, panel Antrean Otomatis, backup/restore, update,
// dan cara pakai. Semua fitur lama dipertahankan.
const $ = id => document.getElementById(id);
let state = {
  accounts: [], activeId: null, openTabs: [], activeTabId: null,
  openTabIds: [], outputDir: '',
  nextFileName: '', lastDownload: null, sidebarCollapsed: false,
  version: '', update: null, updateState: { phase: 'idle' },
  auto: { phase: 'idle', scenes: [], savedCount: 0, message: '', detail: '' },
  statusText: '', statusProgress: ''
};
let accountDlgMode = null; // {type:'add'} | {type:'edit', id, disabled}
let confirmAction = null;
let pwdMode = null; // 'backup' | 'restore'
let pwdDone = false;
let backupDir = '';
let shownUpdateKey = '';

// Bila preload gagal, UI tetap bisa dibuka dan penyebabnya terlihat,
// bukan semua tombol diam. Fungsi murni cadangan hanya untuk render.
if (!window.flowHelper) {
  const unavailable = async () => {
    throw new Error('Jembatan aplikasi tidak termuat. Tutup lalu buka lagi Flow Helper.');
  };
  window.flowHelper = {
    sortAccounts: a => Array.isArray(a) ? a.slice() : [],
    accountCapacity: () => 0,
    queueLimitOf: a => a && a.mode === 'gemini' ? 5 : 2,
    modeLabel: m => m === 'gemini' ? 'Gemini' : 'Flow',
    previewQueue: () => ({ prompts: [], ready: [], capacity: 0, excess: 0,
      label: '0 prompt • 0 akun siap • kapasitas 0' }),
    formatSize: () => '',
    getState: unavailable, toggleSidebar: unavailable, activate: unavailable,
    activateTab: unavailable, addTab: unavailable,
    nextAccount: unavailable, openMode: unavailable, closeTab: unavailable,
    setOverlay: async () => {}, setQueueOpen: async () => {},
    setWebBounds: async () => {}, addAccount: unavailable,
    editAccount: unavailable, removeAccount: unavailable, setCredit: unavailable,
    setQueueSelected: unavailable, resetAll: unavailable, pickFolder: unavailable,
    openFolder: unavailable, setNextFileName: unavailable, openExternal: unavailable,
    queueStart: unavailable, queuePause: unavailable, queueStop: unavailable,
    queueRefresh: unavailable, queueRetry: unavailable, queueSkip: unavailable,
    backupSessions: unavailable, restorePickFile: unavailable,
    restoreSessions: unavailable, restoreCancel: async () => {},
    openBackupFolder: unavailable, checkUpdate: unavailable,
    installUpdate: unavailable, restartUpdate: unavailable,
    onState: () => {}
  };
  state.statusText = 'Jembatan aplikasi tidak termuat. Tutup lalu buka lagi Flow Helper.';
}
function showUiError(err) {
  const message = err && err.message ? err.message : String(err || 'Terjadi kesalahan.');
  state.statusText = 'Tidak bisa: ' + message;
  const el = $('status-text');
  if (el) { el.textContent = state.statusText; el.title = state.statusText; }
  console.error(err);
}
window.addEventListener('unhandledrejection', event => showUiError(event.reason));
window.addEventListener('error', event => showUiError(event.error || event.message));

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function activeAccount() {
  return state.accounts.find(a => a.id === state.activeId) || null;
}
function formatReset(v) {
  return v ? String(v).replace('T', ' ') : '';
}
async function setOverlay(open) {
  try { await window.flowHelper.setOverlay(open); } catch (err) { showUiError(err); }
}
let boundsFrame = 0;
function reportWebBounds() {
  const area = $('web-area');
  if (!area || !window.flowHelper.setWebBounds) return;
  const rect = area.getBoundingClientRect();
  let bounds = { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
  const panel = $('queue-panel');
  if (panel && panel.classList.contains('show')) {
    const p = panel.getBoundingClientRect();
    const overlaps = rect.left < p.right && rect.right > p.left &&
      rect.top < p.bottom && rect.bottom > p.top;
    // Di jendela sempit panel dan halaman tidak muat berdampingan:
    // sembunyikan halaman sementara agar tombol panel tetap bisa diklik.
    if (overlaps) bounds = { x: rect.left, y: rect.top, width: 0, height: 0 };
  }
  window.flowHelper.setWebBounds(bounds).catch(showUiError);
}
function scheduleWebBounds() {
  if (boundsFrame) cancelAnimationFrame(boundsFrame);
  boundsFrame = requestAnimationFrame(() => {
    boundsFrame = 0;
    reportWebBounds();
  });
}
// Webview native harus sudah disembunyikan proses utama SEBELUM dialog
// tampil, kalau tidak dialog tertutup halaman Flow/Gemini.
async function showDialog(dlg) {
  for (const other of document.querySelectorAll('dialog')) {
    if (other !== dlg && other.open) other.close();
  }
  await setOverlay(true);
  if (!dlg.open) {
    try { dlg.showModal(); } catch (_) { dlg.show(); }
  }
  scheduleWebBounds();
}
function closeDialog(dlg) {
  if (dlg.open) dlg.close();
  if (!document.querySelector('dialog[open]')) setOverlay(false);
  scheduleWebBounds();
}

function render() {
  document.body.classList.toggle('collapsed', !!state.sidebarCollapsed);
  const toggle = $('toggle-sidebar');
  toggle.textContent = state.sidebarCollapsed ? '▶' : '◀';
  toggle.title = state.sidebarCollapsed
    ? 'Tampilkan panel akun (Ctrl+B)' : 'Minimize panel akun (Ctrl+B)';
  toggle.setAttribute('aria-label', toggle.title);
  $('version').textContent = state.version ? 'v.' + state.version : '';
  const active = activeAccount();
  $('open-mode-label').textContent = window.flowHelper.modeLabel(active && active.mode);
  $('open-mode').title = 'Buka ' + window.flowHelper.modeLabel(active && active.mode) + ' akun aktif';
  $('open-mode').setAttribute('aria-label', $('open-mode').title);
  $('sidebar-folder').textContent = 'Folder hasil unduhan: ' + (state.outputDir || '');
  renderAccounts();
  renderTabs();
  renderStatus();
  renderQueue();
  renderUpdate();
  scheduleWebBounds();
}

function renderAccounts() {
  const list = $('list');
  list.innerHTML = '';
  for (const account of window.flowHelper.sortAccounts(state.accounts)) {
    const isActive = account.id === state.activeId;
    const el = document.createElement('div');
    el.className = 'account' + (isActive ? ' active' : '') +
      (account.disabled ? ' disabled' : '') +
      (!account.disabled && account.queueExhausted ? ' exhausted' : '');
    el.title = account.name + ' • ' + window.flowHelper.modeLabel(account.mode) +
      (account.pro ? ' • Pro' : ' • Free') + ' — klik untuk membuka tab akun ini';
    const usedText = 'Terpakai ' + (account.used || 0) +
      (account.limit > 0 ? ' / batas ' + account.limit : ' / tanpa batas') +
      ' • antrean maks ' + window.flowHelper.queueLimitOf(account) + ' scene';
    el.innerHTML =
      '<div class="top"><div class="avatar">' +
        esc(account.name.trim().charAt(0).toUpperCase() || 'A') + '</div>' +
      '<div class="meta"><b>' + esc(account.name) + '</b>' +
      '<span class="mode">' + esc(window.flowHelper.modeLabel(account.mode)) +
        ' • ' + (account.pro ? 'Pro' : 'Free') + '</span></div></div>' +
      (account.email
        ? '<div class="email">' + esc(account.email) + '</div>'
        : '<div class="email empty">Email belum terbaca</div>') +
      '<div class="used">' + esc(usedText) + '</div>' +
      (account.disabled
        ? '<div class="credit-note">Kredit habis — nonaktif' +
          (account.creditResetAt ? ' • reset ' + esc(formatReset(account.creditResetAt)) : '') + '</div>'
        : '') +
      '<div class="checks">' +
      '<label><input type="checkbox" data-act="credit"' +
        (account.disabled ? ' checked' : '') + '> Kredit habis</label>' +
      '<label class="queue-check"><input type="checkbox" data-act="queue"' +
        (account.queueSelected ? ' checked' : '') +
        ((account.queueExhausted || account.disabled) ? ' disabled' : '') +
        '> Pilih antrean</label>' +
      '</div>' +
      '<div class="card-actions">' +
      (account.mode === 'gemini'
        ? '<button type="button" class="add-tab" data-act="add-tab" ' +
          'title="Buka tab Gemini lain dengan akun yang sama">+ Tab</button>' : '') +
      '<button type="button" data-act="edit">Edit</button>' +
      '<button type="button" data-act="remove">Hapus</button></div>';
    el.addEventListener('click', async e => {
      if (e.target.closest('label, input')) return; // checkbox tidak membuka kartu
      const target = e.target.closest('[data-act]');
      const act = target && target.dataset.act;
      if (act === 'edit') { openAccountDialog(account); return; }
      if (act === 'remove') { openDeleteConfirm(account); return; }
      if (act === 'add-tab') {
        state = await window.flowHelper.addTab(account.id);
        render();
        return;
      }
      if (act === 'credit' || act === 'queue') return; // ditangani change
      state = await window.flowHelper.activate(account.id);
      render();
    });
    el.querySelector('[data-act="credit"]').addEventListener('change', async e => {
      e.stopPropagation();
      state = await window.flowHelper.setCredit(account.id, e.target.checked);
      render();
    });
    el.querySelector('[data-act="queue"]').addEventListener('change', async e => {
      e.stopPropagation();
      state = await window.flowHelper.setQueueSelected(account.id, e.target.checked);
      render();
    });
    list.appendChild(el);
  }
}

function renderTabs() {
  const bar = $('tabbar');
  bar.innerHTML = '';
  const tabs = state.openTabs && state.openTabs.length
    ? state.openTabs
    : (state.openTabIds || []).map(id => ({ tabId: 'tab-' + id, accountId: id }));
  for (const tab of tabs) {
    const account = state.accounts.find(a => a.id === tab.accountId);
    if (!account) continue;
    const mine = tabs.filter(t => t.accountId === tab.accountId);
    const suffix = mine.length > 1 ? ' ' + (mine.indexOf(tab) + 1) : '';
    const el = document.createElement('div');
    el.className = 'tab' + (tab.tabId === state.activeTabId ? ' active' : '');
    el.title = account.name + suffix + ' • ' +
      window.flowHelper.modeLabel(account.mode) +
      (account.email ? ' • ' + account.email : '');
    el.innerHTML = '<span class="tname">' + esc(account.name + suffix) + '</span>' +
      '<span class="tmode">' + esc(window.flowHelper.modeLabel(account.mode)) + '</span>' +
      '<button type="button" class="tclose" title="Tutup tab (profil dan sesi tetap tersimpan)" ' +
      'aria-label="Tutup tab ' + esc(account.name + suffix) + '">×</button>';
    el.addEventListener('click', async e => {
      state = e.target.closest('.tclose')
        ? await window.flowHelper.closeTab(tab.tabId)
        : await window.flowHelper.activateTab(tab.tabId);
      render();
    });
    bar.appendChild(el);
  }
}

function renderStatus() {
  const active = activeAccount();
  $('status-active').textContent = active
    ? active.name + ' • ' + window.flowHelper.modeLabel(active.mode) + ' • ' +
      (active.email || 'Email belum terbaca')
    : '';
  const nextFile = $('next-file');
  if (document.activeElement !== nextFile) nextFile.value = state.nextFileName || '';
  $('status-text').textContent = state.statusText || '';
  $('status-text').title = state.statusText || '';
  $('status-progress').textContent = state.statusProgress || '';
  const running = ['running', 'paused', 'awaiting'].includes(state.auto.phase);
  document.body.classList.toggle('auto-running', running);
  $('status-pause').textContent = state.auto.phase === 'paused' ? '▶ Lanjut' : '⏸ Pause';
}

function queueDraft() {
  return {
    text: $('queue-prompts').value,
    prefix: $('queue-prefix').value,
    startNumber: Number($('queue-start-number').value) || 1
  };
}

function renderQueue() {
  $('queue-folder').textContent = state.outputDir || '';
  const wrap = $('queue-accounts');
  wrap.innerHTML = '';
  for (const account of window.flowHelper.sortAccounts(state.accounts)) {
    const row = document.createElement('div');
    row.className = 'queue-account' +
      ((account.disabled || account.queueExhausted) ? ' disabled' : '');
    row.innerHTML = '<label style="display:flex;align-items:center;gap:8px;flex:1;cursor:pointer">' +
      '<input type="checkbox"' +
      (account.queueSelected ? ' checked' : '') +
      ((account.disabled || account.queueExhausted) ? ' disabled' : '') + '>' +
      '<span><b>' + esc(account.name) + '</b> <span class="qmode">' +
      esc(window.flowHelper.modeLabel(account.mode)) +
      ' • maks ' + window.flowHelper.queueLimitOf(account) + ' scene' +
      (account.queueUsed ? ' • terpakai antrean ' + account.queueUsed : '') +
      '</span>' +
      (account.disabled ? ' <span class="qcredit">kredit habis</span>' : '') +
      '</span></label>' +
      (account.mode === 'gemini'
        ? '<button type="button" class="add-tab" ' +
          'title="Buka tab Gemini lain dengan akun yang sama">+ Tab</button>' : '');
    row.querySelector('input').addEventListener('change', async e => {
      state = await window.flowHelper.setQueueSelected(account.id, e.target.checked);
      render();
    });
    const addTabBtn = row.querySelector('.add-tab');
    if (addTabBtn) {
      addTabBtn.addEventListener('click', async () => {
        state = await window.flowHelper.addTab(account.id);
        render();
      });
    }
    wrap.appendChild(row);
  }
  const draft = queueDraft();
  const preview = window.flowHelper.previewQueue(
    draft.text, state.accounts, state.openTabIds, draft.startNumber);
  $('queue-preview').textContent = preview.label;
  const auto = state.auto || { scenes: [], savedCount: 0 };
  const scenes = auto.scenes && auto.scenes.length
    ? auto.scenes
    : preview.prompts.map(p => ({
        number: p.number, prompt: p.prompt, status: 'menunggu',
        accountName: '', detail: ''
      }));
  const total = scenes.length;
  const done = auto.scenes && auto.scenes.length
    ? (auto.savedCount || 0) : 0;
  const current = total
    ? Math.min(total, Math.max(1, (auto.currentIndex || 0) + 1)) : 0;
  const phaseLabel = {
    running: 'Berjalan', paused: 'Dijeda', awaiting: 'Berhenti total',
    stopped: 'Dihentikan', done: 'Selesai', error: 'Berhenti aman'
  }[auto.phase] || 'Siap';
  const percent = total ? Math.round((done / total) * 100) : 0;
  $('queue-progress-title').textContent = total
    ? 'Progres: Scene ' + current + ' dari ' + total + ' • ' + done +
      ' tersimpan (' + percent + '%) • ' + phaseLabel +
      (auto.currentAccountName ? ' • akun ' + auto.currentAccountName : '')
    : 'Progres: belum ada prompt';
  $('queue-progress-detail').textContent =
    auto.detail || auto.message || '';
  $('queue-progress-bar').style.width = percent + '%';
  $('queue-progress-status').textContent = total
    ? 'Kapasitas akun tercentang sehat: ' +
      (auto.capacity != null ? auto.capacity : preview.capacity) + ' scene'
    : '';
  const list = $('queue-scenes');
  list.innerHTML = '';
  scenes.forEach((scene, i) => {
    const row = document.createElement('div');
    row.className = 'scene-row';
    const snippet = String(scene.prompt || '').slice(0, 110);
    row.innerHTML = '<button type="button" class="copy-prompt" ' +
      'title="Salin prompt scene ini untuk generate manual">📋 Salin prompt</button>' +
      '<b>' + (i + 1) + '. scene-' + esc(scene.number) + '</b> — ' +
      esc(scene.status || 'menunggu') +
      (scene.accountName ? ' • ' + esc(scene.accountName) : '') +
      (scene.detail ? '<div>' + esc(scene.detail) + '</div>' : '') +
      '<div class="snippet">' + esc(snippet) +
      (String(scene.prompt || '').length > 110 ? '…' : '') + '</div>';
    row.querySelector('.copy-prompt').addEventListener('click', async () => {
      const ok = await copyText(scene.prompt || '');
      state.statusText = ok
        ? 'Prompt scene-' + scene.number + ' tersalin. Tempel manual di tab akun bila perlu.'
        : 'Gagal menyalin prompt scene-' + scene.number + '. Salin manual dari kotak Semua prompt.';
      renderStatus();
    });
    list.appendChild(row);
  });
  const running = ['running', 'paused', 'awaiting'].includes(auto.phase);
  const awaiting = auto.phase === 'awaiting' && auto.awaiting;
  $('queue-start').disabled = running;
  $('queue-pause').disabled = !running || !!awaiting;
  $('queue-pause').textContent = auto.phase === 'paused' ? '▶ Lanjut' : '⏸ Pause';
  $('queue-stop').disabled = !running;
  const refreshBtn = $('queue-refresh');
  const retryBtn = $('queue-retry');
  const skipBtn = $('queue-skip');
  const failedCard = !!(awaiting && awaiting.kind === 'failed-card');
  refreshBtn.classList.toggle('show', failedCard);
  refreshBtn.disabled = !!(awaiting && awaiting.refreshed);
  refreshBtn.textContent = awaiting && awaiting.refreshed
    ? '↻ Tab sudah di-refresh' : '↻ Refresh tab akun ini';
  retryBtn.classList.toggle('show', failedCard && !!(awaiting && awaiting.refreshed));
  skipBtn.classList.toggle('show', !!awaiting);
  skipBtn.textContent = awaiting && awaiting.kind === 'capacity'
    ? '▶ Lanjut (kapasitas dihitung ulang)'
    : '⏭ Skip akun ini, lanjut akun berikutnya';
}

async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_) { /* coba cara lama di bawah */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return !!ok;
  } catch (_) { return false; }
}

function renderUpdate() {
  const u = state.update;
  const s = state.updateState || { phase: 'idle' };
  const status = $('update-status');
  const install = $('install-update');
  install.classList.remove('show');
  install.disabled = false;
  if (s.phase === 'checking') status.textContent = 'Mengecek update…';
  else if (s.phase === 'downloading' || s.phase === 'installing') {
    status.textContent = (s.phase === 'installing' ? 'Memasang' : 'Mengunduh') +
      ' update' + (u ? ' v' + u.version : '') + '… ' +
      (s.percent == null ? '' : s.percent + '%');
  } else if (s.phase === 'downloaded') {
    status.textContent = 'Update terpasang, restart untuk memakai.';
    const key = u ? u.version + ':' + (u.commit || '') : 'downloaded';
    if (shownUpdateKey !== key) {
      shownUpdateKey = key;
      showDialog($('update-dlg'));
    }
  } else if (s.phase === 'error') {
    status.textContent = 'Cek update gagal' + (s.error ? ': ' + s.error : '.');
    if (u) install.classList.add('show');
  } else if (u) {
    const size = window.flowHelper.formatSize(u.size);
    status.textContent = 'Ada update v' + u.version + (size ? ' (' + size + ')' : '');
    install.classList.add('show');
  } else if (s.phase === 'latest') {
    status.textContent = 'Sudah versi terbaru.';
  } else {
    status.textContent = 'Klik Cek update untuk memeriksa versi terbaru.';
  }
  status.title = status.textContent;
}

$('credit-link').addEventListener('click', e => {
  e.preventDefault();
  window.flowHelper.openExternal('https://facebook.com/clayfit');
});
document.addEventListener('contextmenu', e => e.preventDefault());

// Ribbon Akun
$('toggle-sidebar').addEventListener('click', async () => {
  state = await window.flowHelper.toggleSidebar();
  render();
});
$('next-account').addEventListener('click', async () => {
  state = await window.flowHelper.nextAccount();
  render();
});
$('open-mode').addEventListener('click', async () => {
  state = await window.flowHelper.openMode();
  render();
});
$('reset-all').addEventListener('click', async () => {
  state = await window.flowHelper.resetAll();
  render();
});
$('pick-folder').addEventListener('click', async () => {
  state = await window.flowHelper.pickFolder();
  render();
});

// Dialog akun
async function openAccountDialog(account) {
  const dlg = $('account-dlg');
  if (account) {
    accountDlgMode = { type: 'edit', id: account.id, disabled: !!account.disabled };
    $('account-title').textContent = 'Edit akun';
    $('account-name').value = account.name;
    $('account-mode').value = account.mode === 'gemini' ? 'gemini' : 'flow';
    $('account-email').value = account.email || '';
    $('account-limit').value = account.limit || 0;
    $('account-queue-limit').value = window.flowHelper.queueLimitOf(account);
    $('account-pro').checked = !!account.pro;
    $('account-reset').value = account.creditResetAt
      ? (account.creditResetAt.length === 10 ? account.creditResetAt + 'T00:00' : account.creditResetAt)
      : '';
    $('account-enable-wrap').style.display = account.disabled ? 'flex' : 'none';
    $('account-enable').checked = false;
    $('account-reset-wrap').style.display = 'flex';
    $('account-reset-used').checked = false;
  } else {
    accountDlgMode = { type: 'add' };
    $('account-title').textContent = 'Tambah akun';
    $('account-name').value = 'Akun ' + (state.accounts.length + 1);
    $('account-mode').value = 'flow';
    $('account-email').value = '';
    $('account-limit').value = 0;
    $('account-queue-limit').value = 2;
    $('account-pro').checked = false;
    $('account-reset').value = '';
    $('account-enable-wrap').style.display = 'none';
    $('account-reset-wrap').style.display = 'none';
  }
  await showDialog(dlg);
  $('account-name').focus();
  $('account-name').select();
}
$('add').addEventListener('click', () => openAccountDialog(null));
$('account-cancel').addEventListener('click', () => closeDialog($('account-dlg')));
$('account-mode').addEventListener('change', () => {
  const el = $('account-queue-limit');
  const cur = parseInt(el.value, 10);
  if (!accountDlgMode || accountDlgMode.type !== 'edit' || cur === 2 || cur === 5) {
    el.value = $('account-mode').value === 'gemini' ? 5 : 2;
  }
});
$('account-save').addEventListener('click', async () => {
  const reset = $('account-reset').value;
  const input = {
    name: $('account-name').value,
    mode: $('account-mode').value,
    email: $('account-email').value,
    limit: Number($('account-limit').value),
    queueLimit: Number($('account-queue-limit').value),
    pro: $('account-pro').checked,
    creditResetAt: reset,
    disabled: !!(accountDlgMode && accountDlgMode.disabled && reset),
    resetUsed: $('account-reset-used').checked,
    enableAgain: $('account-enable').checked
  };
  closeDialog($('account-dlg'));
  state = accountDlgMode && accountDlgMode.type === 'edit'
    ? await window.flowHelper.editAccount(accountDlgMode.id, input)
    : await window.flowHelper.addAccount(input);
  accountDlgMode = null;
  render();
});

// Hapus akun: hanya kartunya, partition sesi tidak dihapus.
function openDeleteConfirm(account) {
  $('confirm-title').textContent = 'Hapus akun?';
  $('confirm-text').textContent = 'Hapus "' + account.name + '" dari daftar?';
  confirmAction = async () => {
    state = await window.flowHelper.removeAccount(account.id);
    render();
  };
  showDialog($('confirm-dlg'));
}
$('confirm-cancel').addEventListener('click', () => closeDialog($('confirm-dlg')));
$('confirm-ok').addEventListener('click', async () => {
  closeDialog($('confirm-dlg'));
  if (confirmAction) await confirmAction();
  confirmAction = null;
});

// Panel antrean: tutup panel tidak menghentikan antrean.
async function openQueue() {
  document.body.classList.add('queue-open');
  $('queue-panel').classList.add('show');
  renderQueue();
  scheduleWebBounds();
  try { await window.flowHelper.setQueueOpen(true); } catch (err) { showUiError(err); }
  scheduleWebBounds();
}
async function closeQueue() {
  document.body.classList.remove('queue-open');
  $('queue-panel').classList.remove('show');
  scheduleWebBounds();
  try { await window.flowHelper.setQueueOpen(false); } catch (err) { showUiError(err); }
  scheduleWebBounds();
}
$('generate-auto').addEventListener('click', openQueue);
$('status-auto').addEventListener('click', openQueue);
$('queue-close').addEventListener('click', closeQueue);
for (const id of ['queue-prompts', 'queue-prefix', 'queue-start-number']) {
  $(id).addEventListener('input', renderQueue);
}
$('queue-pick-folder').addEventListener('click', async () => {
  state = await window.flowHelper.pickFolder();
  render();
});
$('queue-start').addEventListener('click', async () => {
  state = await window.flowHelper.queueStart(queueDraft());
  render();
});
$('queue-refresh').addEventListener('click', async () => {
  state = await window.flowHelper.queueRefresh();
  render();
});
$('queue-retry').addEventListener('click', async () => {
  state = await window.flowHelper.queueRetry();
  render();
});
$('queue-skip').addEventListener('click', async () => {
  state = await window.flowHelper.queueSkip();
  render();
});
$('queue-pause').addEventListener('click', async () => {
  state = await window.flowHelper.queuePause();
  render();
});
$('queue-stop').addEventListener('click', async () => {
  state = await window.flowHelper.queueStop();
  render();
});
$('queue-reset').addEventListener('click', async () => {
  state = await window.flowHelper.resetAll();
  render();
});
$('status-pause').addEventListener('click', async () => {
  state = await window.flowHelper.queuePause();
  render();
});
$('status-stop').addEventListener('click', async () => {
  state = await window.flowHelper.queueStop();
  render();
});
$('status-open-folder').addEventListener('click', async () => {
  state = await window.flowHelper.openFolder();
  render();
});
$('next-file').addEventListener('change', async e => {
  state = await window.flowHelper.setNextFileName(e.target.value);
  render();
});

// Backup / restore .mmabak
function setPwdStatus(text, kind) {
  const el = $('pwd-status');
  el.textContent = text || '';
  el.className = text ? 'show' + (kind ? ' ' + kind : '') : '';
}
async function openPasswordDialog(mode, fileName) {
  pwdMode = mode;
  pwdDone = false;
  backupDir = '';
  $('pwd-input').value = '';
  $('pwd-confirm').value = '';
  $('pwd-ok').disabled = false;
  $('pwd-ok').style.display = '';
  $('pwd-cancel').disabled = false;
  $('pwd-cancel').textContent = 'Batal';
  $('pwd-open-folder').classList.remove('show');
  setPwdStatus('');
  if (mode === 'backup') {
    $('pwd-title').textContent = 'Backup Sesi';
    $('pwd-text').textContent = 'Semua akun dan sesi login disimpan ke satu file .mmabak terenkripsi. ' +
      'Buat password minimal 8 karakter; file ini seperti kunci akun dan passwordnya wajib untuk restore.';
    $('pwd-confirm-wrap').style.display = '';
    $('pwd-ok').textContent = 'Backup';
  } else {
    $('pwd-title').textContent = 'Restore .mmabak';
    $('pwd-text').textContent = 'File: ' + (fileName || '') + '. Masukkan password backup-nya. ' +
      'Akun dengan id sama diperbarui, akun lain tetap ada.';
    $('pwd-confirm-wrap').style.display = 'none';
    $('pwd-ok').textContent = 'Lanjut';
  }
  await showDialog($('pwd-dlg'));
  $('pwd-input').focus();
}
async function closePasswordDialog() {
  $('pwd-input').value = '';
  $('pwd-confirm').value = '';
  if (pwdMode === 'restore' && !pwdDone) await window.flowHelper.restoreCancel();
  pwdMode = null;
  closeDialog($('pwd-dlg'));
}
$('backup').addEventListener('click', () => openPasswordDialog('backup'));
$('restore').addEventListener('click', async () => {
  const picked = await window.flowHelper.restorePickFile();
  if (picked.ok) openPasswordDialog('restore', picked.fileName);
  else if (!picked.canceled) {
    state = await window.flowHelper.getState();
    render();
  }
});
$('pwd-cancel').addEventListener('click', closePasswordDialog);
$('pwd-open-folder').addEventListener('click', async () => {
  if (backupDir) await window.flowHelper.openBackupFolder(backupDir);
});
$('pwd-ok').addEventListener('click', async () => {
  const password = $('pwd-input').value;
  if (pwdMode === 'backup') {
    if (password.length < 8) { setPwdStatus('Password backup minimal 8 karakter.', 'error'); return; }
    if (password !== $('pwd-confirm').value) {
      setPwdStatus('Password dan ulangannya tidak sama.', 'error');
      return;
    }
  } else if (!password) {
    setPwdStatus('Password tidak boleh kosong.', 'error');
    return;
  }
  // Modal terkunci selama proses berjalan.
  $('pwd-ok').disabled = true;
  $('pwd-cancel').disabled = true;
  $('pwd-input').disabled = true;
  $('pwd-confirm').disabled = true;
  setPwdStatus(pwdMode === 'backup' ? 'Membuat backup…' : 'Memulihkan sesi…', '');
  const result = pwdMode === 'backup'
    ? await window.flowHelper.backupSessions(password)
    : await window.flowHelper.restoreSessions(password);
  $('pwd-input').disabled = false;
  $('pwd-confirm').disabled = false;
  $('pwd-input').value = '';
  $('pwd-confirm').value = '';
  if (result.canceled) {
    setPwdStatus(result.message || 'Dibatalkan.', '');
    $('pwd-ok').disabled = false;
    $('pwd-cancel').disabled = false;
    return;
  }
  if (!result.ok) {
    setPwdStatus(result.message || 'Gagal.', 'error');
    $('pwd-ok').disabled = false;
    $('pwd-cancel').disabled = false;
    $('pwd-input').focus();
    return;
  }
  pwdDone = true;
  setPwdStatus(result.message || 'Selesai.', 'success');
  $('pwd-ok').style.display = 'none';
  $('pwd-cancel').disabled = false;
  $('pwd-cancel').textContent = 'Tutup';
  if (result.dir) {
    backupDir = result.dir;
    $('pwd-open-folder').classList.add('show');
  }
  if (result.state) { state = result.state; render(); }
});
$('pwd-input').addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  if (pwdMode === 'backup') $('pwd-confirm').focus();
  else $('pwd-ok').click();
});
$('pwd-confirm').addEventListener('keydown', e => {
  if (e.key === 'Enter') $('pwd-ok').click();
});

// Bantuan + update
$('help').addEventListener('click', () => showDialog($('help-dlg')));
$('help-close').addEventListener('click', () => closeDialog($('help-dlg')));
$('check-update').addEventListener('click', async () => {
  state = await window.flowHelper.checkUpdate();
  render();
});
$('install-update').addEventListener('click', async () => {
  state = await window.flowHelper.installUpdate();
  render();
});
$('update-later').addEventListener('click', () => closeDialog($('update-dlg')));
$('update-restart').addEventListener('click', async () => {
  closeDialog($('update-dlg'));
  state = await window.flowHelper.restartUpdate();
  render();
});
for (const btn of document.querySelectorAll('[data-close-dialog]')) {
  btn.addEventListener('click', () => closeDialog($(btn.dataset.closeDialog)));
}
for (const dlg of document.querySelectorAll('dialog')) {
  dlg.addEventListener('cancel', () => {
    setTimeout(() => {
      if (!document.querySelector('dialog[open]')) setOverlay(false);
      scheduleWebBounds();
    }, 0);
  });
  dlg.addEventListener('close', () => {
    if (!document.querySelector('dialog[open]')) setOverlay(false);
    scheduleWebBounds();
  });
}
window.addEventListener('resize', scheduleWebBounds);
if (window.ResizeObserver) {
  const observer = new ResizeObserver(scheduleWebBounds);
  observer.observe($('web-area'));
  observer.observe(document.body);
}

window.flowHelper.onState(s => { state = s; render(); });
render();
window.flowHelper.getState()
  .then(s => { state = s; render(); })
  .catch(err => { showUiError(err); render(); });
