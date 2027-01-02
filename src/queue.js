'use strict';
// Panel Antrean Otomatis (disamakan desktop terbaru): semua prompt
// ditulis dalam satu textarea, dipisah baris --- atau heading Scene,
// atau baris kosong bila tidak ada pemisah/heading. Nomor scene
// berurutan dari nomor awal (heading hanya pemisah, bukan nomor).
// Prompt hanya runtime; yang tersimpan hanya state akun/folder/nama
// file berikutnya. Logika murni supaya bisa diuji node --test.
const { sortAccounts, accountCapacity, capacityReason } = require('./accounts');

const MAX_SCENES = 500;

// Parser prompt persis desktop: pemisah --- menang; heading
// "Scene 1"/"Scene 1:"/"## Scene 1" (teks sesudahnya ikut prompt);
// tanpa keduanya, blok dipisah baris kosong. Blok kosong dibuang.
function parseQueuePrompts(text) {
  const raw = String(text || '').replace(/\r\n?/g, '\n').trim();
  if (!raw) return [];
  const lines = raw.split('\n');
  const cleanBlock = b => {
    const ls = b.trim().split('\n');
    while (ls.length && /^\s*(?:#{1,6}\s*)?scene\s*\d+\s*[:.\-]?\s*$/i.test(ls[0])) ls.shift();
    if (ls.length) ls[0] = ls[0].replace(/^\s*(?:#{1,6}\s*)?scene\s*\d+\s*[:.\-]\s+/i, '');
    return ls.join('\n').trim();
  };
  if (lines.some(l => /^\s*---\s*$/.test(l))) {
    return raw.split(/^\s*---\s*$/m).map(cleanBlock).filter(Boolean);
  }
  const heading = /^\s*(?:#{1,6}\s*)?scene\s*\d+\s*[:.\-]?\s*$/i;
  const headingInline = /^\s*(?:#{1,6}\s*)?scene\s*\d+\s*[:.\-]\s+(.+)$/i;
  if (lines.some(l => heading.test(l) || headingInline.test(l))) {
    const blocks = [];
    let cur = null;
    for (const line of lines) {
      const inline = line.match(headingInline);
      if (heading.test(line)) { if (cur !== null) blocks.push(cur); cur = []; }
      else if (inline) { if (cur !== null) blocks.push(cur); cur = [inline[1]]; }
      else { if (cur === null) cur = []; cur.push(line); }
    }
    if (cur !== null) blocks.push(cur);
    return blocks.map(b => b.join('\n').trim()).filter(Boolean);
  }
  return raw.split(/\n[ \t]*\n+/).map(b => b.trim()).filter(Boolean);
}

// Teks semua prompt -> [{number, prompt}] nomor berurutan dari awal.
function parsePrompts(text, startNumber) {
  const start = Math.max(1, Math.floor(Number(startNumber)) || 1);
  return parseQueuePrompts(text).slice(0, MAX_SCENES)
    .map((prompt, i) => ({ number: start + i, prompt: prompt.slice(0, 8000) }));
}

// Akun antrean siap: dipilih dan kapasitas > 0 (tab diperiksa terpisah
// untuk akun yang benar-benar dibutuhkan rencana).
function eligibleAccounts(accounts) {
  return sortAccounts(accounts).filter(a => a.queueSelected && accountCapacity(a) > 0);
}
function readyAccounts(accounts, openTabIds) {
  const open = new Set(Array.isArray(openTabIds) ? openTabIds : []);
  return eligibleAccounts(accounts).filter(a => open.has(a.id));
}
function selectedAccounts(accounts) {
  return sortAccounts(accounts).filter(a => a.queueSelected);
}
function queueCapacity(accounts) {
  return eligibleAccounts(accounts).reduce((sum, a) => sum + accountCapacity(a), 0);
}
// Rencana pembagian scene ke akun menurut urutan sidebar; akun
// menyelesaikan jatahnya dulu sebelum pindah ke akun berikutnya.
function planAssignments(prompts, accounts) {
  let remaining = (prompts || []).length;
  const plan = [];
  for (const a of eligibleAccounts(accounts)) {
    if (remaining <= 0) break;
    const count = Math.min(accountCapacity(a), remaining);
    if (count > 0) { plan.push({ accountId: a.id, count }); remaining -= count; }
  }
  return {
    plan, remaining, capacity: queueCapacity(accounts),
    assigned: (prompts || []).length - remaining
  };
}
// Akun berikutnya dinamis tiap scene: akun yang sedang jalan
// diselesaikan jatahnya dulu (sticky), akun ter-skip dilewati, akun
// cadangan yang baru dicentang di tengah antrean langsung ikut.
function chooseQueueAccount(accounts, stickyId, skippedIds, openIds) {
  const skipped = new Set(skippedIds || []);
  const open = openIds ? new Set(openIds) : null;
  const eligible = eligibleAccounts(accounts).filter(a => !skipped.has(a.id));
  if (stickyId) {
    const cur = eligible.find(a => a.id === stickyId);
    if (cur) return cur;
  }
  return eligible.find(a => !open || open.has(a.id)) || eligible[0] || null;
}

// Pratinjau panel persis desktop: "n prompt terdeteksi • n akun
// antrean siap • kapasitas n scene • n prompt melebihi kapasitas...".
function previewQueue(text, accounts, openTabIds, startNumber) {
  const prompts = parsePrompts(text, startNumber);
  const ready = eligibleAccounts(accounts);
  const capacity = queueCapacity(accounts);
  const excess = Math.max(0, prompts.length - capacity);
  let label = prompts.length + ' prompt terdeteksi • ' + ready.length +
    ' akun antrean siap • kapasitas ' + capacity + ' scene';
  if (excess > 0) {
    label += ' • ' + excess + ' prompt melebihi kapasitas dan akan tersisa';
  }
  return { prompts, ready, capacity, excess, label: label + '.' };
}

// Validasi tombol Mulai dengan pesan spesifik per penyebab (desktop):
// tanpa prompt, tanpa akun siap, tab akun yang dibutuhkan belum
// terbuka. Kapasitas kurang tidak menolak mulai; antrean berhenti
// menunggu akun cadangan di tengah jalan.
function validateStart(text, accounts, openTabIds, startNumber) {
  const preview = previewQueue(text, accounts, openTabIds, startNumber);
  if (!preview.prompts.length) {
    return { ok: false, preview, reason: 'Tidak ada prompt terdeteksi. Paste semua prompt dulu, pisahkan antar scene dengan baris ---.' };
  }
  if (!preview.ready.length) {
    const selected = selectedAccounts(accounts);
    const reason = selected.length
      ? (selected.map(capacityReason).filter(Boolean)[0] ||
        'Tidak ada akun antrean siap. Centang Pilih antrean pada akun yang aktif, atau klik Reset / Aktifkan Semua dulu.')
      : 'Tidak ada akun antrean siap. Centang Pilih antrean pada akun yang aktif, atau klik Reset / Aktifkan Semua dulu.';
    return { ok: false, preview, reason };
  }
  const plan = planAssignments(preview.prompts, accounts);
  const neededIds = new Set(plan.plan.map(p => p.accountId));
  const open = new Set(Array.isArray(openTabIds) ? openTabIds : []);
  const notOpen = preview.ready.filter(a => neededIds.has(a.id) && !open.has(a.id));
  if (notOpen.length) {
    return {
      ok: false, preview, plan,
      reason: 'Antrean belum dimulai: tab ' + notOpen.map(a => a.name).join(', ') +
        ' belum terbuka. Buka tab akun itu dan klik New Project sendiri menyiapkan area kerja sampai kotak prompt siap, lalu Mulai lagi. Aplikasi tidak membuka/navigasi halaman sendiri.'
    };
  }
  return { ok: true, preview, plan, reason: '' };
}

module.exports = {
  MAX_SCENES, parseQueuePrompts, parsePrompts, eligibleAccounts,
  readyAccounts, selectedAccounts, queueCapacity, planAssignments,
  chooseQueueAccount, previewQueue, validateStart
};
