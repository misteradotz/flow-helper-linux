'use strict';
const listEl = document.getElementById('list');
const summaryEl = document.getElementById('summary');
const dlg = document.getElementById('dlg');
const dlgTitle = document.getElementById('dlg-title');
const dlgInput = document.getElementById('dlg-input');
let state = { accounts: [], activeId: null };
let dlgMode = null; // {type:'add'} | {type:'rename', id}
const statusById = new Map();

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

let dismissedUpdate = null; // "Nanti Saja": sembunyikan banner sesi ini

// Interface update seperti Scanly: banner -> klik Update -> progress
// unduhan -> selesai -> tawaran restart untuk memasang.
function renderUpdate() {
  const banner = document.getElementById('update-banner');
  const u = state.update;
  const s = state.updateState || { phase: 'idle' };
  if (!u || dismissedUpdate === u.version + ':' + (u.commit || '') + ':' + s.phase) {
    banner.classList.remove('show');
    return;
  }
  const title = document.getElementById('update-title');
  const text = document.getElementById('update-text');
  const startBtn = document.getElementById('start-update');
  const restartBtn = document.getElementById('restart-update');
  const laterBtn = document.getElementById('later-update');
  const wrap = document.getElementById('update-progress-wrap');
  const bar = document.getElementById('update-progress');
  const percentEl = document.getElementById('update-percent');
  banner.classList.add('show');
  restartBtn.textContent = state.sidebarCollapsed ? '↻' : '↻ Restart Sekarang';
  restartBtn.title = 'Restart Sekarang untuk memasang update';
  laterBtn.textContent = state.sidebarCollapsed ? '✕' : 'Nanti Saja';
  laterBtn.title = 'Nanti Saja';
  startBtn.style.display = '';
  restartBtn.classList.remove('show');
  laterBtn.classList.remove('show');
  wrap.classList.remove('show');
  percentEl.classList.remove('show');

  if (s.phase === 'downloading' || s.phase === 'installing') {
    title.textContent = s.phase === 'installing'
      ? 'Memasang update v' + u.version + '…'
      : 'Mengunduh update v' + u.version + '…';
    text.textContent = 'Jangan tutup aplikasi dulu. Akun dan sesi login tetap aman.';
    wrap.classList.add('show');
    bar.style.width = (s.percent == null ? 0 : s.percent) + '%';
    percentEl.classList.add('show');
    percentEl.textContent = s.phase === 'installing'
      ? 'Memasang…' : (s.percent == null ? 'Mengunduh…' : s.percent + '%');
    startBtn.disabled = true;
    startBtn.textContent = state.sidebarCollapsed ? '⬆'
      : (s.phase === 'installing' ? 'Memasang…' : 'Mengunduh…');
  } else if (s.phase === 'downloaded') {
    title.textContent = 'Update v' + u.version + ' siap dipakai';
    text.textContent = 'Klik Restart Sekarang untuk memakai update. Akun dan sesi login tetap aman, tidak perlu login ulang.' +
      (s.error ? ' Catatan: ' + s.error : '');
    wrap.classList.add('show');
    bar.style.width = '100%';
    percentEl.classList.add('show');
    percentEl.textContent = '100% — unduhan selesai';
    startBtn.style.display = 'none';
    restartBtn.classList.add('show');
    laterBtn.classList.add('show');
  } else if (s.phase === 'error') {
    title.textContent = 'Update v' + u.version + ' gagal diunduh';
    text.textContent = (s.error || 'Periksa koneksi internet.') + ' Aplikasi lama tetap bisa dipakai, akun dan sesi tetap aman.';
    startBtn.disabled = false;
    startBtn.textContent = state.sidebarCollapsed ? '↻' : '↻ Coba Update Lagi';
    laterBtn.classList.add('show');
  } else {
    title.textContent = 'Update v' + u.version + ' tersedia';
    text.textContent =
      'Kamu memakai v' + (state.version || '?') + '. Cukup klik Update, file terbaru diambil langsung dari GitHub dan dipasang sendiri, lalu klik Restart. Tanpa perintah Terminal. Akun dan sesi login tetap aman.' +
      (u.notes ? ' Perubahan: ' + u.notes : '');
    startBtn.disabled = false;
    startBtn.textContent = state.sidebarCollapsed ? '⬆' : '⬆ Update Sekarang';
    laterBtn.classList.add('show');
  }
}

function renderSidebar() {
  const collapsed = !!state.sidebarCollapsed;
  document.body.classList.toggle('collapsed', collapsed);
  const btn = document.getElementById('toggle-sidebar');
  btn.textContent = collapsed ? '»' : '«';
  btn.title = collapsed ? 'Lebarkan sidebar' : 'Ciutkan sidebar jadi ikon saja';
  btn.setAttribute('aria-label', btn.title);
  btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
}

function render() {
  renderSidebar();
  renderUpdate();
  const opened = state.accounts.filter(a => a.opened).length;
  const q = state.queue || [];
  const pending = q.filter(j => !j.done).length;
  summaryEl.textContent = state.accounts.length + ' akun • ' + opened + ' tab terbuka • antrean ' +
    pending + ' prompt • sesi tiap akun terpisah';
  document.getElementById('svc-flow').classList.toggle('on', state.service !== 'gemini');
  document.getElementById('svc-gemini').classList.toggle('on', state.service === 'gemini');
  const activeAcc = state.accounts.find(a => a.id === state.activeId);
  const creditRow = document.getElementById('credit-row');
  if (activeAcc && activeAcc.creditResetAt) {
    creditRow.style.display = 'block';
    creditRow.textContent = '⛔ Kredit ' + activeAcc.name + ' habis, reset ' + activeAcc.creditResetAt + '. Ganti akun aktif.';
  } else creditRow.style.display = 'none';
  renderQueue();
  renderTabs();
  renderAuto();
  document.getElementById('version').textContent = state.version ? 'v' + state.version : '';
  listEl.innerHTML = '';
  for (const account of state.accounts) {
    const active = account.id === state.activeId;
    const el = document.createElement('div');
    el.className = 'account' + (active ? ' active' : '');
    el.title = account.name + (active ? ' (aktif)' : '') + ' — klik untuk membuka akun ini';
    const status = (statusById.get(account.id) || (account.opened ? 'Siap' : 'Belum dibuka')) +
      ' • generate ' + (account.generateCount || 0) +
      (account.creditResetAt ? ' • kredit habis, reset ' + account.creditResetAt : '');
    el.innerHTML =
      '<div class="avatar" style="background:' + esc(account.color) + '">' + esc(account.name.trim().charAt(0).toUpperCase() || 'F') + '</div>' +
      '<div class="meta"><b>' + esc(account.name) + (active ? ' • AKTIF' : '') + '</b><span>' + esc(status) + '</span></div>' +
      '<div class="tools">' +
      '<button data-act="rename" title="Ganti nama">✎</button>' +
      '<button data-act="remove" title="Hapus akun dan data loginnya">🗑</button>' +
      '</div>';
    el.addEventListener('click', async e => {
      const act = e.target.closest('button')?.dataset.act;
      if (act === 'rename') { openDialog({ type: 'rename', id: account.id }, 'Ganti nama akun', account.name); return; }
      if (act === 'remove') {
        if (confirm('Hapus "' + account.name + '"? Data login akun ini di perangkat akan ikut dihapus.')) {
          state = await window.flowHelper.removeAccount(account.id);
          render();
        }
        return;
      }
      state = await window.flowHelper.activate(account.id);
      render();
    });
    listEl.appendChild(el);
  }
}

function renderQueue() {
  const wrap = document.getElementById('queue-list');
  if (!wrap) return;
  const q = state.queue || [];
  const next = q.find(j => !j.done);
  wrap.innerHTML = q.length ? '' : '<p id="queue-help">Antrean kosong. Tambah prompt di bawah.</p>';
  for (const job of q) {
    const el = document.createElement('div');
    el.className = 'job' + (job.done ? ' done' : (next && job.id === next.id ? ' next' : ''));
    const head = [job.title, job.scene ? 'Scene ' + job.scene : ''].filter(Boolean).join(' • ') ||
      (job.done ? 'Selesai' : 'Prompt');
    el.innerHTML = '<b>' + esc(head) + (job.done ? ' ✓' : (next && job.id === next.id ? ' ← berikutnya' : '')) + '</b>' +
      '<div class="prompt">' + esc(job.prompt) + '</div>' +
      (job.fileName ? '<div class="file">📁 ' + esc(job.fileName) + '</div>' : '') +
      (job.autoStatus && !job.done ? '<div class="file">🤖 ' + esc(job.autoStatus) + '</div>' : '') +
      (job.resultPath ? '<div class="file">💾 ' + esc(job.resultPath) + '</div>' : '') +
      (job.done && job.doneBy ? '<div class="file">oleh ' + esc(job.doneBy) + '</div>' : '') +
      '<div class="actions">' +
      (job.done
        ? '<button data-act="reopen">↩ Buka lagi</button>'
        : '<button data-act="copy" class="copy">📋 Salin prompt</button>' +
          '<button data-act="done">✓ Tandai selesai</button>') +
      '<button data-act="remove">🗑</button></div>';
    el.addEventListener('click', async e => {
      const act = e.target.closest('button')?.dataset.act;
      if (!act) return;
      if (act === 'copy') {
        await window.flowHelper.copyPrompt(job.id);
        e.target.textContent = '✓ Tersalin, tempel di Flow/Gemini';
        setTimeout(renderQueue, 1600);
      } else if (act === 'done') { state = await window.flowHelper.markDoneJob(job.id); render(); }
      else if (act === 'reopen') { state = await window.flowHelper.reopenJob(job.id); render(); }
      else if (act === 'remove') { state = await window.flowHelper.removeJob(job.id); render(); }
    });
    wrap.appendChild(el);
  }
}

document.getElementById('svc-flow').addEventListener('click', async () => {
  state = await window.flowHelper.openService('flow'); render();
});
document.getElementById('svc-gemini').addEventListener('click', async () => {
  state = await window.flowHelper.openService('gemini'); render();
});
document.getElementById('add-jobs').addEventListener('click', async () => {
  const promptEl = document.getElementById('q-prompt');
  if (!promptEl.value.trim()) { promptEl.focus(); return; }
  state = await window.flowHelper.addJobs({
    title: document.getElementById('q-title').value,
    scene: document.getElementById('q-scene').value,
    prompt: promptEl.value,
    fileName: document.getElementById('q-file').value
  });
  promptEl.value = '';
  render();
});
document.getElementById('clear-done').addEventListener('click', async () => {
  state = await window.flowHelper.clearDoneJobs(); render();
});
document.getElementById('credit-out').addEventListener('click', async () => {
  const d = prompt('Tanggal reset kredit akun aktif (YYYY-MM-DD):',
    new Date(Date.now() + 86400000).toISOString().slice(0, 10));
  if (d === null) return;
  state = await window.flowHelper.setCreditReset(d.trim());
  render();
});
document.getElementById('credit-reset-count').addEventListener('click', async () => {
  if (!confirm('Nolkan hitungan generate dan hapus catatan kredit habis akun aktif?')) return;
  state = await window.flowHelper.resetGenerateCount();
  render();
});

async function setOverlay(open) {
  try { await window.flowHelper.setOverlay(open); } catch (_) { /* abaikan */ }
}
function openDialog(mode, title, value) {
  dlgMode = mode;
  dlgTitle.textContent = title;
  dlgInput.value = value || '';
  setOverlay(true);
  dlg.showModal();
  dlgInput.focus();
  dlgInput.select();
}

document.getElementById('toggle-sidebar').addEventListener('click', async () => {
  state = await window.flowHelper.toggleSidebar();
  render();
});
document.getElementById('add').addEventListener('click', () =>
  openDialog({ type: 'add' }, 'Tambah akun Google', 'Akun ' + (state.accounts.length + 1)));
document.getElementById('dlg-cancel').addEventListener('click', () => { dlg.close(); setOverlay(false); });
document.getElementById('dlg-ok').addEventListener('click', async () => {
  const name = dlgInput.value.trim();
  dlg.close();
  setOverlay(false);
  if (!dlgMode) return;
  state = dlgMode.type === 'add'
    ? await window.flowHelper.addAccount(name)
    : await window.flowHelper.renameAccount(dlgMode.id, name);
  dlgMode = null;
  render();
});
dlgInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') document.getElementById('dlg-ok').click();
});
document.getElementById('reload').addEventListener('click', () => window.flowHelper.reloadActive());
document.getElementById('home').addEventListener('click', () => window.flowHelper.homeActive());
document.getElementById('external').addEventListener('click', () => window.flowHelper.openExternalActive());
document.getElementById('start-update').addEventListener('click', async () => {
  dismissedUpdate = null;
  state = await window.flowHelper.startUpdate();
  render();
});
document.getElementById('restart-update').addEventListener('click', async () => {
  const btn = document.getElementById('restart-update');
  btn.disabled = true;
  btn.textContent = state.sidebarCollapsed ? '↻' : 'Memasang & restart…';
  state = await window.flowHelper.restartUpdate();
  render();
});
document.getElementById('later-update').addEventListener('click', () => {
  if (state.update) dismissedUpdate = state.update.version + ':' + (state.update.commit || '') + ':' + ((state.updateState || {}).phase || 'idle');
  renderUpdate();
});
document.getElementById('check-update').addEventListener('click', async () => {
  const status = document.getElementById('update-status');
  status.textContent = 'Mengecek update…';
  const result = await window.flowHelper.checkUpdate();
  if (!result.ok) status.textContent = 'Cek update gagal, periksa koneksi internet.';
  else if (result.update) status.textContent = 'Update v' + result.update.version + ' tersedia, klik Update Sekarang di atas.';
  else status.textContent = 'Sudah versi terbaru.';
});

// Backup/restore .mmabak: password hanya dikirim ke proses utama untuk
// enkripsi/dekripsi lokal, tidak disimpan, dan kolomnya dikosongkan lagi.
const pwdDlg = document.getElementById('pwd-dlg');
const pwdTitle = document.getElementById('pwd-title');
const pwdText = document.getElementById('pwd-text');
const pwdError = document.getElementById('pwd-error');
const pwdInput = document.getElementById('pwd-input');
const pwdConfirm = document.getElementById('pwd-confirm');
const pwdOk = document.getElementById('pwd-ok');
let pwdMode = null; // 'backup' | 'restore'

function openPasswordDialog(mode, fileName) {
  pwdMode = mode;
  pwdError.style.display = 'none';
  pwdInput.value = '';
  pwdConfirm.value = '';
  pwdOk.disabled = false;
  if (mode === 'backup') {
    pwdTitle.textContent = 'Backup sesi (.mmabak)';
    pwdText.textContent = 'Semua akun dan sesi login disimpan ke satu file terenkripsi. ' +
      'Buat password minimal 8 karakter; password ini wajib untuk restore dan tidak disimpan aplikasi.';
    pwdConfirm.style.display = '';
    pwdOk.textContent = 'Backup';
  } else {
    pwdTitle.textContent = 'Restore sesi (.mmabak)';
    pwdText.textContent = 'File: ' + (fileName || '') + '. Masukkan password backup-nya. ' +
      'Akun dengan id sama sesinya akan ditimpa isi backup; akun lain tidak dihapus.';
    pwdConfirm.style.display = 'none';
    pwdOk.textContent = 'Restore';
  }
  setOverlay(true);
  pwdDlg.showModal();
  pwdInput.focus();
}

function closePasswordDialog() {
  pwdInput.value = '';
  pwdConfirm.value = '';
  pwdMode = null;
  pwdDlg.close();
  setOverlay(false);
}

function showPwdError(message) {
  pwdError.textContent = message;
  pwdError.style.display = 'block';
  pwdOk.disabled = false;
  pwdOk.textContent = pwdMode === 'backup' ? 'Backup' : 'Restore';
  pwdInput.focus();
  pwdInput.select();
}

document.getElementById('backup').addEventListener('click', () => openPasswordDialog('backup'));
document.getElementById('restore').addEventListener('click', async () => {
  const picked = await window.flowHelper.restorePickFile();
  if (picked.ok) openPasswordDialog('restore', picked.fileName);
  else if (!picked.canceled) document.getElementById('backup-status').textContent = picked.message;
});
document.getElementById('pwd-cancel').addEventListener('click', async () => {
  if (pwdMode === 'restore') await window.flowHelper.restoreCancel();
  closePasswordDialog();
});
pwdOk.addEventListener('click', async () => {
  const password = pwdInput.value;
  if (pwdMode === 'backup') {
    if (password.length < 8) { showPwdError('Password backup minimal 8 karakter.'); return; }
    if (password !== pwdConfirm.value) { showPwdError('Password dan ulangannya tidak sama.'); return; }
  } else if (!password) {
    showPwdError('Password tidak boleh kosong.');
    return;
  }
  pwdError.style.display = 'none';
  pwdOk.disabled = true;
  pwdOk.textContent = pwdMode === 'backup' ? 'Membuat backup…' : 'Memulihkan & membuka Flow…';
  const result = pwdMode === 'backup'
    ? await window.flowHelper.backupSessions(password)
    : await window.flowHelper.restoreSessions(password);
  if (!result.ok && !result.canceled) { showPwdError(result.message); return; }
  closePasswordDialog();
  document.getElementById('backup-status').textContent = result.message || '';
  if (result.state) { state = result.state; render(); }
});
pwdInput.addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  if (pwdMode === 'backup' && document.activeElement === pwdInput) pwdConfirm.focus();
  else pwdOk.click();
});
pwdConfirm.addEventListener('keydown', e => {
  if (e.key === 'Enter') pwdOk.click();
});


// Bar tab: satu tab per akun terbuka; × menutup tab saja, akun dan
// sesi loginnya tetap tersimpan.
function renderTabs() {
  const bar = document.getElementById('tabbar');
  if (!bar) return;
  bar.innerHTML = '';
  const tabs = state.tabIds || [];
  for (const id of tabs) {
    const account = state.accounts.find(a => a.id === id);
    if (!account) continue;
    const el = document.createElement('div');
    el.className = 'tab' + (id === state.activeId ? ' active' : '');
    el.title = account.name + (account.opened ? '' : ' (belum dimuat, klik untuk membuka)');
    el.innerHTML = '<span class="dot" style="background:' + esc(account.color) + '"></span>' +
      '<span class="tname">' + esc(account.name) + '</span>' +
      '<button class="tclose" title="Tutup tab (akun & sesi tetap tersimpan)">×</button>';
    el.addEventListener('click', async e => {
      if (e.target.closest('.tclose')) {
        state = await window.flowHelper.closeTab(id);
      } else {
        state = await window.flowHelper.activate(id);
      }
      render();
    });
    bar.appendChild(el);
  }
  const addBtn = document.createElement('button');
  addBtn.id = 'tab-add';
  addBtn.textContent = '+';
  addBtn.title = 'Tambah akun Google (tab baru)';
  addBtn.addEventListener('click', () =>
    openDialog({ type: 'add' }, 'Tambah akun Google', 'Akun ' + (state.accounts.length + 1)));
  bar.appendChild(addBtn);
  document.getElementById('placeholder').style.display =
    state.activeId ? 'none' : 'flex';
}

// Panel Antrean Otomatis (modal) + strip status di sidebar.
function renderAuto() {
  const auto = state.auto || { phase: 'idle', message: '', log: [] };
  document.getElementById('auto-folder').textContent =
    state.outputFolder || 'belum dipilih';
  document.getElementById('auto-message').textContent = auto.message || '';
  const logEl = document.getElementById('auto-log');
  logEl.textContent = (auto.log || []).map(l => l.at + '  ' + l.text).join('\n');
  logEl.scrollTop = logEl.scrollHeight;
  const running = auto.phase === 'running';
  const paused = auto.phase === 'paused';
  const attention = auto.phase === 'attention';
  document.getElementById('auto-start').disabled = running || paused || attention;
  document.getElementById('auto-pause').disabled = !running;
  document.getElementById('auto-resume').disabled = !paused;
  document.getElementById('auto-stop').disabled = !(running || paused || attention);
  const att = document.getElementById('auto-attention');
  att.classList.toggle('show', attention);
  if (attention) document.getElementById('auto-attention-text').textContent = auto.message || '';
  const strip = document.getElementById('auto-strip');
  const showStrip = running || paused || attention;
  strip.classList.toggle('show', showStrip);
  strip.classList.toggle('attention', attention);
  if (showStrip) {
    strip.textContent = (attention ? '⚠ Perlu bantuan: ' : '🤖 Antrean Otomatis: ') +
      (auto.message || '');
  }
}

const autoDlg = document.getElementById('auto-dlg');
function openAuto() { setOverlay(true); if (!autoDlg.open) autoDlg.showModal(); renderAuto(); }
function closeAuto() { if (autoDlg.open) autoDlg.close(); setOverlay(false); }
document.getElementById('auto-open').addEventListener('click', openAuto);
document.getElementById('auto-close').addEventListener('click', closeAuto);
document.getElementById('auto-view-page').addEventListener('click', closeAuto);
autoDlg.addEventListener('cancel', () => setOverlay(false));
document.getElementById('auto-pick-folder').addEventListener('click', async () => {
  state = await window.flowHelper.autoPickFolder(); render();
});
document.getElementById('auto-start').addEventListener('click', async () => {
  state = await window.flowHelper.autoStart(); render();
});
document.getElementById('auto-pause').addEventListener('click', async () => {
  state = await window.flowHelper.autoPause(); render();
});
document.getElementById('auto-resume').addEventListener('click', async () => {
  state = await window.flowHelper.autoResume(); render();
});
document.getElementById('auto-stop').addEventListener('click', async () => {
  state = await window.flowHelper.autoStop(); render();
});
document.getElementById('auto-reset').addEventListener('click', async () => {
  if (!confirm('Reset Antrean Otomatis? Hitungan sukses per akun mulai dari nol; antrean prompt tidak dihapus.')) return;
  state = await window.flowHelper.autoReset(); render();
});
for (const [id, action] of [['auto-att-resume', 'resume'], ['auto-att-done', 'done'], ['auto-att-skip', 'skip']]) {
  document.getElementById(id).addEventListener('click', async () => {
    state = await window.flowHelper.autoAttention(action); render();
  });
}
document.getElementById('rename-active').addEventListener('click', () => {
  const account = state.accounts.find(a => a.id === state.activeId);
  if (account) openDialog({ type: 'rename', id: account.id }, 'Ganti nama akun', account.name);
});
document.getElementById('remove-active').addEventListener('click', async () => {
  const account = state.accounts.find(a => a.id === state.activeId);
  if (!account) return;
  if (confirm('Hapus "' + account.name + '"? Data login akun ini di perangkat akan ikut dihapus.')) {
    state = await window.flowHelper.removeAccount(account.id);
    render();
  }
});

window.flowHelper.onState(s => { state = s; render(); });
window.flowHelper.onStatus(({ id, text }) => { statusById.set(id, text); render(); });
window.flowHelper.getState().then(s => { state = s; render(); });
