'use strict';
// Logika daftar akun murni (tanpa Electron), disamakan dengan Flow Helper
// Desktop v1.0.15: tiap akun punya mode Flow/Gemini, email, batas generate,
// hitungan terpakai, status kredit habis, pilihan antrean, dan status Pro.
// generateCount/quota/quotaReset dipertahankan sebagai cerminan lama supaya
// data + backup .mmabak versi Linux sebelumnya tetap terbaca.
const COLORS = ['#2563eb', '#ea580c', '#0d9488', '#9333ea', '#dc2626', '#0891b2', '#65a30d', '#db2777'];
const FLOW_URL = 'https://labs.google/fx/tools/flow';
const GEMINI_URL = 'https://gemini.google.com/app';
const HOME_URL = FLOW_URL;
// Batas scene antrean per akun bisa diatur per akun (queueLimit);
// bawaan Flow 2, Gemini 5. MAX_QUEUE_PER_ACCOUNT dipertahankan sebagai
// nama lama untuk bawaan Flow.
const DEFAULT_QUEUE_LIMITS = { flow: 2, gemini: 5 };
const MAX_QUEUE_PER_ACCOUNT = DEFAULT_QUEUE_LIMITS.flow;

function cleanName(name, fallback) {
  const n = String(name == null ? '' : name).trim().replace(/\s+/g, ' ').slice(0, 40);
  return n || fallback;
}
function cleanCount(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}
function cleanLimit(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}
function cleanMode(v) { return v === 'gemini' ? 'gemini' : 'flow'; }
function defaultQueueLimit(mode) { return DEFAULT_QUEUE_LIMITS[cleanMode(mode)]; }
// queueLimit 0/kosong/tidak valid = bawaan mode (Flow 2, Gemini 5).
function cleanQueueLimit(v, mode) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0
    ? Math.min(99, Math.floor(n)) : defaultQueueLimit(mode);
}
function queueLimitOf(account) {
  return cleanQueueLimit(account && (account.queueLimit != null ? account.queueLimit : account.sceneLimit),
    account && account.mode);
}
function modeLabel(mode) { return cleanMode(mode) === 'gemini' ? 'Gemini' : 'Flow'; }
function accountUrl(account) {
  return cleanMode(account && account.mode) === 'gemini' ? GEMINI_URL : FLOW_URL;
}
function cleanEmail(v) {
  return typeof v === 'string' ? v.trim().slice(0, 120) : '';
}
// Tanggal reset kredit: terima "YYYY-MM-DD" lama dan datetime-local
// "YYYY-MM-DDTHH:mm" dari dialog Desktop. Selain itu kosong.
function cleanReset(v) {
  if (typeof v !== 'string') return '';
  const s = v.trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return s.slice(0, 16);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return '';
}
function cleanDate(v) { return cleanReset(v) || null; }
function resetTime(v) {
  const s = cleanReset(v);
  if (!s) return null;
  const t = new Date(s.length === 10 ? s + 'T00:00:00' : s).getTime();
  return Number.isFinite(t) ? t : null;
}
function isResetInFuture(v, now) {
  const t = resetTime(v);
  return t !== null && t > (now instanceof Date ? now.getTime() : Date.now());
}

// Samakan used/creditResetAt (Desktop) dengan generateCount/quota/
// quotaReset (Linux lama + .mmabak).
function syncQuota(account) {
  account.used = cleanCount(
    account.used !== undefined && account.used !== null ? account.used
      : account.generateCount !== undefined && account.generateCount !== null
        ? account.generateCount : account.quota);
  account.generateCount = account.used;
  account.quota = account.used;
  account.creditResetAt = cleanReset(
    account.creditResetAt !== undefined && account.creditResetAt !== null
      ? account.creditResetAt : account.quotaReset);
  account.quotaReset = account.creditResetAt || null;
  return account;
}

// Isi dialog Tambah/Edit akun -> nilai bersih. Nama kosong menjadi "Akun",
// mode selain gemini menjadi flow, batas tidak valid menjadi 0 (tanpa
// batas), email tanpa validasi keras.
function normalizeAccountInput(input) {
  const raw = input && typeof input === 'object' ? input : {};
  const creditResetAt = cleanReset(raw.creditResetAt);
  const mode = cleanMode(raw.mode);
  return {
    name: cleanName(raw.name, 'Akun'),
    mode,
    email: cleanEmail(raw.email),
    limit: cleanLimit(raw.limit),
    queueLimit: cleanQueueLimit(raw.queueLimit != null ? raw.queueLimit : raw.sceneLimit, mode),
    pro: raw.pro === true,
    creditResetAt,
    disabled: raw.disabled === true || isResetInFuture(creditResetAt)
  };
}

function newAccountId(existing, now) {
  const taken = new Set((existing || []).map(a => a.id));
  let id = 'akun' + (now || Date.now()).toString(36);
  let suffix = 1;
  while (taken.has(id)) id = 'akun' + (now || Date.now()).toString(36) + (suffix++).toString(36);
  return id;
}

// createAccount(nama, existing) untuk pemanggil lama; createAccount(
// {name,mode,email,limit,pro,creditResetAt}, existing) dari dialog akun.
function createAccount(input, existing, now) {
  const list = Array.isArray(existing) ? existing : [];
  const fields = typeof input === 'string' || input == null
    ? { ...normalizeAccountInput({}), name: cleanName(input, 'Akun ' + (list.length + 1)) }
    : normalizeAccountInput(input);
  return syncQuota({
    id: newAccountId(list, now),
    ...fields,
    used: 0,
    queueSelected: false, // seperti desktop: centang Pilih antrean manual
    queueUsed: 0,
    queueExhausted: false,
    color: COLORS[list.length % COLORS.length],
    avatar: null,
    createdAt: new Date().toISOString(),
    lastOpenedAt: null
  });
}

function sanitizeAccounts(raw, options) {
  if (!Array.isArray(raw)) return [];
  const defaultMode = cleanMode(options && options.defaultMode);
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id || '').replace(/[^a-zA-Z0-9-]/g, '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const creditResetAt = cleanReset(item.creditResetAt || item.quotaReset);
    const mode = item.mode === undefined ? defaultMode : cleanMode(item.mode);
    const queueLimit = cleanQueueLimit(item.queueLimit != null ? item.queueLimit : item.sceneLimit, mode);
    const queueUsed = Math.min(queueLimit, cleanCount(item.queueUsed));
    // queueExhausted lama hanya dipertahankan bila jatah memang habis;
    // batas scene yang dinaikkan membuka jatah lagi.
    const queueExhausted = queueUsed >= queueLimit;
    out.push(syncQuota({
      id,
      name: cleanName(item.name, 'Akun ' + (out.length + 1)),
      mode,
      email: cleanEmail(item.email),
      limit: cleanLimit(item.limit),
      queueLimit,
      pro: item.pro === true,
      creditResetAt,
      disabled: item.disabled === true || isResetInFuture(creditResetAt),
      queueSelected: item.queueSelected === true && !queueExhausted,
      queueUsed,
      queueExhausted,
      used: item.used !== undefined ? item.used
        : item.generateCount !== undefined ? item.generateCount : item.quota,
      color: COLORS.includes(item.color) ? item.color : COLORS[out.length % COLORS.length],
      avatar: typeof item.avatar === 'string' ? item.avatar.slice(0, 200) : null,
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
      lastOpenedAt: typeof item.lastOpenedAt === 'string' ? item.lastOpenedAt : null
    }));
  }
  return out;
}

// Urutan sidebar + daftar antrean: Pro Flow abjad, Pro Gemini abjad,
// lalu Free abjad (angka dibandingkan sebagai angka: Akun 2 < Akun 10).
function sortAccounts(accounts) {
  const rank = a => (a.pro ? (cleanMode(a.mode) === 'flow' ? 0 : 1) : 2);
  return (Array.isArray(accounts) ? accounts.slice() : []).sort((a, b) =>
    rank(a) - rank(b) ||
    String(a.name).localeCompare(String(b.name), 'id', { numeric: true, sensitivity: 'base' }));
}

// Kapasitas antrean satu akun: min(batas scene - queueUsed,
// limit - used); limit 0 = tanpa batas; akun nonaktif/habis jatah = 0.
function accountCapacity(account) {
  if (!account || account.disabled) return 0;
  const queueRoom = Math.max(0, queueLimitOf(account) - cleanCount(account.queueUsed));
  if (account.queueExhausted && queueRoom <= 0) return 0;
  const limit = cleanLimit(account.limit);
  const limitRoom = limit > 0 ? Math.max(0, limit - cleanCount(account.used)) : Infinity;
  return Math.min(queueRoom, limitRoom);
}
function capacityReason(account) {
  if (!account) return 'Akun tidak ditemukan.';
  if (account.disabled) return 'Kredit ' + account.name + ' habis, akun nonaktif.';
  if (cleanCount(account.queueUsed) >= queueLimitOf(account)) {
    return account.name + ' sudah ' + queueLimitOf(account) +
      ' sukses antrean (batas scene akun ini), jatahnya habis.';
  }
  if (cleanLimit(account.limit) > 0 && cleanCount(account.used) >= cleanLimit(account.limit)) {
    return account.name + ' sudah mencapai batas generate ' + account.limit + '.';
  }
  return '';
}
function setQueueSelected(account, selected) {
  if (!account) return { ok: false, reason: 'Akun tidak ditemukan.' };
  if (selected && accountCapacity(account) <= 0) {
    return { ok: false, reason: capacityReason(account) || account.name + ' tidak punya kapasitas antrean.' };
  }
  account.queueSelected = selected === true;
  return { ok: true, reason: '' };
}
// Centang Kredit habis: akun nonaktif + pilihan antrean dilepas.
// Lepas centang: akun normal lagi dan creditResetAt dikosongkan.
function setCreditExhausted(account, checked) {
  if (!account) return account;
  if (checked) {
    account.disabled = true;
    account.queueSelected = false;
  } else {
    account.disabled = false;
    account.creditResetAt = '';
    syncQuota(account);
  }
  return account;
}
// Reset / Aktifkan Semua (desktop terbaru): semua akun aktif lagi,
// centang pilihan antrean dibersihkan, jatah antrean mulai dari nol,
// dan hitungan terpakai kembali 0. Batas scene/generate tidak berubah.
function resetAllAccounts(accounts) {
  for (const account of Array.isArray(accounts) ? accounts : []) {
    account.queueSelected = false;
    account.queueUsed = 0;
    account.queueExhausted = false;
    account.disabled = false;
    account.creditResetAt = '';
    account.used = 0;
    syncQuota(account);
  }
  return accounts;
}
// Reset kredit yang sudah lewat: akun normal lagi, terpakai kembali 0.
// Dicek saat aplikasi mulai dan berkala 60 detik di proses utama.
function applyCreditResets(accounts, now) {
  const at = now instanceof Date ? now.getTime() : Date.now();
  let changed = 0;
  for (const account of Array.isArray(accounts) ? accounts : []) {
    const t = resetTime(account.creditResetAt);
    if (t !== null && t <= at && (account.disabled || account.creditResetAt)) {
      account.disabled = false;
      account.creditResetAt = '';
      account.used = 0;
      syncQuota(account);
      changed++;
    }
  }
  return changed;
}
// Akun berikutnya mengikuti urutan sidebar, melewati akun nonaktif.
function nextAccount(accounts, activeId) {
  const sorted = sortAccounts(accounts).filter(a =>
    !a.disabled && !(cleanLimit(a.limit) > 0 && cleanCount(a.used) >= cleanLimit(a.limit)));
  if (!sorted.length) return null;
  const idx = sorted.findIndex(a => a.id === activeId);
  return sorted[(idx + 1) % sorted.length];
}
// Sukses antrean tercatat: queueUsed naik; mencapai batas scene akun
// (bawaan Flow 2/Gemini 5) = queueExhausted, tampil abu, centang hilang.
function recordQueueSuccess(account) {
  if (!account) return account;
  const cap = queueLimitOf(account);
  account.queueUsed = Math.min(cap, cleanCount(account.queueUsed) + 1);
  if (account.queueUsed >= cap) {
    account.queueExhausted = true;
    account.queueSelected = false;
  }
  return account;
}

// Partition Electron per akun persisten. Awalan "flow-" dipertahankan dari
// versi Linux sebelumnya supaya sesi login yang sudah tersimpan tidak
// hilang; Desktop memakai persist:<id-akun> polos.
function partitionFor(account) {
  const id = String(account && account.id ? account.id : '').replace(/[^a-zA-Z0-9-]/g, '');
  if (!id) throw new Error('Akun tidak punya id yang valid');
  return 'persist:flow-' + id;
}

module.exports = {
  COLORS, FLOW_URL, GEMINI_URL, HOME_URL, MAX_QUEUE_PER_ACCOUNT,
  DEFAULT_QUEUE_LIMITS, defaultQueueLimit, cleanQueueLimit, queueLimitOf,
  createAccount, partitionFor, sanitizeAccounts, cleanName, syncQuota,
  cleanCount, cleanDate, cleanLimit, cleanMode, cleanEmail, cleanReset,
  modeLabel, accountUrl, normalizeAccountInput, sortAccounts,
  accountCapacity, capacityReason, setQueueSelected, setCreditExhausted,
  resetAllAccounts, applyCreditResets, nextAccount, recordQueueSuccess,
  isResetInFuture
};
