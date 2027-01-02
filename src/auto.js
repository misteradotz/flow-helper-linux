'use strict';
// Logika Antrean Otomatis Flow Helper (desktop terbaru), murni tanpa
// Electron supaya bisa diuji node --test. Aturan: batas scene per akun
// bisa diatur (bawaan Flow 2/Gemini 5), jeda antar-generate 3 detik,
// akun menyelesaikan jatahnya dulu sebelum pindah, download otomatis
// hanya SEKALI lewat langkah yang terbaca (Flow titik tiga -> Download
// -> 720p -> Ukuran asli; Gemini tombol Download video), langkah tidak
// terbaca berhenti aman menyebut langkah dan menunggu unduh manual.
// Kartu aktivitas tidak biasa: berhenti total, tanpa retry otomatis.
const { accountCapacity } = require('./accounts');
const { chooseQueueAccount } = require('./queue');

const MAX_SUCCESS_PER_ACCOUNT = 2; // bawaan Flow; lihat queueLimitOf
const DELAY_SECONDS = 3;
const DELAY_MS = DELAY_SECONDS * 1000;
const READY_TIMEOUT_MS = 10000; // periksa halaman siap maks 10 detik/scene
const PRECHECK_MS = 3000; // pracek sebelum scene
const GENERATE_TIMEOUT_MS = 10 * 60 * 1000; // tunggu hasil maks 10 menit
const POLL_MS = 3000; // cek hasil tiap 3 detik
const DOWNLOAD_MANUAL_AFTER_MS = 25000; // tidak jelas 25 detik -> unduh manual
const SCORE_THRESHOLD = 90;

const CREDIT_PATTERNS = [
  /kredit[^.]{0,40}(habis|tidak cukup|kurang)/i,
  /out of credits?/i,
  /insufficient credits?/i,
  /not enough credits?/i,
  /credits? (exhausted|depleted|ran out)/i,
  /quota (exceeded|exhausted|habis)/i,
  /kuota[^.]{0,40}(habis|penuh|terlampaui)/i,
  /daily limit reached/i,
  /batas harian[^.]{0,40}(tercapai|habis)/i
];
const LOGIN_PATTERNS = [
  /sign in to continue/i,
  /masuk untuk melanjutkan/i,
  /you (are|'re) (signed|logged) out/i,
  /sesi (anda )?(telah )?(berakhir|kedaluwarsa)/i,
  /session (expired|has expired)/i,
  /choose an account/i,
  /pilih akun/i
];
const FAILED_CARD_PATTERNS = [
  /aktivitas yang tidak biasa/i,
  /unusual activity/i,
  /ekstensi browser yang mengubah halaman/i,
  /browser extension.*(modif|chang).*page/i
];
const CAPTCHA_PATTERNS = [
  /captcha/i,
  /verify (that )?you are human/i,
  /verifikasi[^.]{0,40}(manusia|bukan robot)/i,
  /i'?m not a robot/i,
  /saya bukan robot/i,
  /unusual traffic/i,
  /lalu lintas tidak biasa/i
];

// Keadaan halaman dari URL + teks terlihat. Kartu aktivitas tidak
// biasa dideteksi tersendiri (berhenti total + pilihan Refresh/Coba
// lagi/Skip). Captcha/login mengalahkan kredit.
function detectPageState(input) {
  const url = String((input && input.url) || '');
  const text = String((input && input.text) || '');
  if (FAILED_CARD_PATTERNS.some(re => re.test(text))) return 'failed-card';
  if (/accounts\.google\.com/i.test(url)) return 'login';
  if (CAPTCHA_PATTERNS.some(re => re.test(text))) return 'captcha';
  if (LOGIN_PATTERNS.some(re => re.test(text))) return 'login';
  if (CREDIT_PATTERNS.some(re => re.test(text))) return 'credit';
  return 'ready';
}

// Kandidat kotak prompt/tombol dari halaman dipilih berdasarkan skor;
// di bawah ambang 90 atau ambigu (dua kandidat teratas berdekatan)
// ditolak, tidak asal klik.
function chooseCandidate(candidates, threshold) {
  const min = threshold == null ? SCORE_THRESHOLD : threshold;
  const scored = (Array.isArray(candidates) ? candidates : [])
    .filter(c => c && !c.blacklisted && Number(c.score) >= min)
    .sort((a, b) => Number(b.score) - Number(a.score));
  if (!scored.length) return { ok: false, reason: 'tidak ditemukan', candidate: null };
  if (scored.length > 1 && Number(scored[0].score) - Number(scored[1].score) < 10) {
    return { ok: false, reason: 'ambigu', candidate: null };
  }
  return { ok: true, reason: '', candidate: scored[0] };
}

// Akun berikutnya untuk scene: sticky menyelesaikan jatah akun yang
// sedang jalan dulu, akun ter-skip dilewati, cadangan tengah antrean
// langsung ikut dihitung.
function chooseNextAccount(accounts, openTabIds, stickyId, skippedIds) {
  return chooseQueueAccount(accounts, stickyId || null, skippedIds || [], openTabIds);
}
// Jeda antar-generate 3 detik setelah scene tersimpan, selama masih
// ada scene dan akun siap berikutnya (akun sama maupun pindah akun).
function delayBeforeScene(hasMoreScenes, hasReadyAccount) {
  return hasMoreScenes && hasReadyAccount ? DELAY_MS : 0;
}

// Nama file hasil: awalan + nomor scene + ekstensi asli, karakter
// terlarang diganti -, maks 120 karakter.
function sanitizeFilePart(v, max) {
  return String(v == null ? '' : v)
    .replace(/[\\/:*?"<>|\u0000-\u001f\s]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max || 100)
    .replace(/-+$/g, '');
}
function normalizeExt(ext) {
  const e = String(ext || '').trim().toLowerCase().replace(/^\./, '');
  return /^[a-z0-9]{2,5}$/.test(e) ? '.' + e : '.mp4';
}
function resultFileName(prefix, sceneNumber, ext) {
  const cleanPrefix = String(prefix == null || prefix === '' ? 'scene-' : prefix)
    .replace(/[\\/:*?"<>|\u0000-\u001f\s]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 100) || 'scene-';
  const extension = normalizeExt(ext);
  const base = (cleanPrefix + Math.max(1, Math.floor(Number(sceneNumber)) || 1))
    .slice(0, 120 - extension.length).replace(/-+$/g, '');
  return base + extension;
}
// Nama berikutnya bila nama hasil sudah ada: scene-1-2.mp4, scene-1-3.mp4.
function uniqueFileName(existingNames, fileName) {
  const taken = new Set((existingNames || []).map(n => String(n).toLowerCase()));
  if (!taken.has(String(fileName).toLowerCase())) return fileName;
  const dot = fileName.lastIndexOf('.');
  const base = dot > 0 ? fileName.slice(0, dot) : fileName;
  const ext = dot > 0 ? fileName.slice(dot) : '';
  for (let i = 2; i < 1000; i++) {
    const candidate = (base + '-' + i).slice(0, 120 - ext.length) + ext;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return (base + '-' + Date.now()).slice(0, 120 - ext.length) + ext;
}

// Probe download jelas: ada video/media baru DAN tepat satu tombol
// download baru dibanding snapshot sebelum Generate.
function clearDownloadCandidate(beforeKeys, afterCandidates, beforeMediaKeys, afterMediaKeys) {
  const before = new Set(beforeKeys || []);
  const fresh = (Array.isArray(afterCandidates) ? afterCandidates : [])
    .filter(c => c && c.key && !before.has(c.key));
  const beforeMedia = new Set(beforeMediaKeys || []);
  const freshMedia = (Array.isArray(afterMediaKeys) ? afterMediaKeys : [])
    .filter(k => k && !beforeMedia.has(k));
  const clear = fresh.length === 1 && freshMedia.length >= 1;
  return {
    clear,
    candidate: clear ? fresh[0] : null,
    freshCount: fresh.length,
    freshMediaCount: freshMedia.length
  };
}

// Keadaan mesin antrean + daftar scene runtime untuk panel/status bar.
const AUTO_PHASES = ['idle', 'running', 'paused', 'awaiting', 'stopped', 'done', 'error'];
function createAutoState() {
  return {
    phase: 'idle',
    scenes: [], // {number,prompt,status,accountId,accountName,detail,fileName}
    currentIndex: -1,
    currentAccountId: null,
    currentAccountName: '',
    currentTabId: null,
    awaiting: null, // {kind:'failed-card'|'capacity'|'tab', accountId, accountName, refreshed}
    capacity: 0,
    savedCount: 0,
    message: 'Antrean otomatis belum jalan.',
    detail: ''
  };
}
function autoProgressText(state) {
  const total = state && Array.isArray(state.scenes) ? state.scenes.length : 0;
  if (!total) return '';
  const current = Math.min(total, Math.max(1, (state.currentIndex || 0) + 1));
  const phaseLabel = {
    running: 'Berjalan', paused: 'Dijeda', awaiting: 'Berhenti total',
    stopped: 'Dihentikan', done: 'Selesai', error: 'Berhenti aman'
  }[state.phase] || 'Siap';
  return 'Scene ' + current + '/' + total + ' • ' + phaseLabel +
    (state.currentAccountName ? ' • ' + state.currentAccountName : '');
}
function savedPercent(state) {
  const total = state && Array.isArray(state.scenes) ? state.scenes.length : 0;
  if (!total) return 0;
  return Math.round(((state.savedCount || 0) / total) * 100);
}

module.exports = {
  MAX_SUCCESS_PER_ACCOUNT, DELAY_SECONDS, DELAY_MS,
  READY_TIMEOUT_MS, PRECHECK_MS, GENERATE_TIMEOUT_MS, POLL_MS,
  DOWNLOAD_MANUAL_AFTER_MS, SCORE_THRESHOLD, FAILED_CARD_PATTERNS,
  detectPageState, chooseCandidate, chooseNextAccount, delayBeforeScene,
  sanitizeFilePart, resultFileName, uniqueFileName, normalizeExt,
  clearDownloadCandidate, AUTO_PHASES, createAutoState,
  autoProgressText, savedPercent, accountCapacity
};
