'use strict';
// Logika Antrean Otomatis Flow Helper (samakan Desktop v1.0.15 Friday),
// murni tanpa Electron supaya bisa diuji node --test.
// Aturan tetap: maks 2 sukses per akun per jalan, jeda 10 detik antar
// job, download otomatis hanya SEKALI dan hanya bila kandidatnya jelas
// (tepat satu tombol download baru). Bila tidak jelas: berhenti minta
// bantuan pengguna, jangan asal klik.

const MAX_SUCCESS_PER_ACCOUNT = 2;
const DELAY_SECONDS = 10;
const DELAY_MS = DELAY_SECONDS * 1000;
const GENERATE_TIMEOUT_MS = 10 * 60 * 1000; // tunggu hasil maks 10 menit
const POLL_MS = 3000;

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
const CAPTCHA_PATTERNS = [
  /captcha/i,
  /verify (that )?you are human/i,
  /verifikasi[^.]{0,40}(manusia|bukan robot)/i,
  /i'?m not a robot/i,
  /saya bukan robot/i,
  /unusual traffic/i,
  /lalu lintas tidak biasa/i
];

// Keadaan halaman dari URL + teks yang terlihat. Urutan penting:
// captcha/login mengalahkan kredit, karena keduanya butuh tangan pengguna.
function detectPageState(input) {
  const url = String((input && input.url) || '');
  const text = String((input && input.text) || '');
  if (/accounts\.google\.com/i.test(url)) return 'login';
  if (CAPTCHA_PATTERNS.some(re => re.test(text))) return 'captcha';
  if (LOGIN_PATTERNS.some(re => re.test(text))) return 'login';
  if (CREDIT_PATTERNS.some(re => re.test(text))) return 'credit';
  return 'ready';
}

function pendingJobs(queue) {
  return (Array.isArray(queue) ? queue : []).filter(j => j && !j.done);
}

// Rencana jalan: job pending dibagi ke akun berurutan, tiap akun maks
// (MAX_SUCCESS_PER_ACCOUNT - sukses yang sudah tercatat jalan ini).
// Akun yang kreditnya tercatat habis (creditResetAt di masa depan)
// dilewati. Mengembalikan [{accountId, jobIds}] + sisa job tak terencana.
function planAutoRun(queue, accounts, successByAccount, today) {
  const jobs = pendingJobs(queue);
  const success = successByAccount || {};
  const todayStr = typeof today === 'string' ? today : new Date().toISOString().slice(0, 10);
  const plan = [];
  let cursor = 0;
  for (const account of Array.isArray(accounts) ? accounts : []) {
    if (cursor >= jobs.length) break;
    if (account.creditResetAt && account.creditResetAt > todayStr) continue;
    const already = Number(success[account.id]) || 0;
    const room = Math.max(0, MAX_SUCCESS_PER_ACCOUNT - already);
    if (!room) continue;
    const take = jobs.slice(cursor, cursor + room);
    cursor += take.length;
    plan.push({ accountId: account.id, jobIds: take.map(j => j.id) });
  }
  return { plan, unplannedJobIds: jobs.slice(cursor).map(j => j.id) };
}

// Nama file hasil dari scene: "Judul - Scene 3.mp4". Nama file yang
// diisi pengguna menang; ekstensi dipertahankan, bawaan .mp4.
function sanitizeFilePart(v, max) {
  return String(v == null ? '' : v)
    .replace(/[\\/:*?\"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .slice(0, max || 80)
    .trim();
}

function resultFileName(job, ext) {
  const wanted = sanitizeFilePart(job && job.fileName, 140);
  if (wanted) {
    return /\.[a-z0-9]{2,5}$/i.test(wanted) ? wanted : wanted + normalizeExt(ext);
  }
  const title = sanitizeFilePart(job && job.title, 60);
  const scene = sanitizeFilePart(job && job.scene, 30);
  let base = '';
  if (title && scene) base = title + ' - Scene ' + scene;
  else if (scene) base = 'Scene ' + scene;
  else if (title) base = title;
  else base = 'hasil-flow';
  return base + normalizeExt(ext);
}

function normalizeExt(ext) {
  const e = String(ext || '').trim().toLowerCase().replace(/^\./, '');
  return /^[a-z0-9]{2,5}$/.test(e) ? '.' + e : '.mp4';
}

// Nama unik di folder hasil: "Scene 1.mp4", "Scene 1 (2).mp4", ...
function uniqueFileName(existingNames, fileName) {
  const taken = new Set((existingNames || []).map(n => String(n).toLowerCase()));
  if (!taken.has(String(fileName).toLowerCase())) return fileName;
  const dot = fileName.lastIndexOf('.');
  const base = dot > 0 ? fileName.slice(0, dot) : fileName;
  const ext = dot > 0 ? fileName.slice(dot) : '';
  for (let i = 2; i < 1000; i++) {
    const candidate = base + ' (' + i + ')' + ext;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return base + ' (' + Date.now() + ')' + ext;
}

// Download otomatis hanya bila jelas: tepat satu kandidat BARU yang
// muncul setelah Generate (dibanding snapshot sebelum Generate).
function clearDownloadCandidate(beforeKeys, afterCandidates) {
  const before = new Set(beforeKeys || []);
  const fresh = (Array.isArray(afterCandidates) ? afterCandidates : [])
    .filter(c => c && c.key && !before.has(c.key));
  if (fresh.length === 1) return { clear: true, candidate: fresh[0], freshCount: 1 };
  return { clear: false, candidate: null, freshCount: fresh.length };
}

// Keadaan mesin antrean otomatis + transisi yang sah.
const AUTO_PHASES = ['idle', 'running', 'paused', 'attention', 'stopping', 'done', 'error'];
function createAutoState() {
  return {
    phase: 'idle',
    currentJobId: null,
    currentAccountId: null,
    stage: null, // membuka|menempel|generate|menunggu|download|jeda
    successByAccount: {},
    doneCount: 0,
    message: 'Antrean otomatis belum jalan.',
    log: []
  };
}

function autoLog(state, text, now) {
  const stamp = (now instanceof Date ? now : new Date())
    .toTimeString().slice(0, 8);
  state.log = (state.log || []).concat([{ at: stamp, text: String(text) }]).slice(-80);
  state.message = String(text);
  return state;
}

module.exports = {
  MAX_SUCCESS_PER_ACCOUNT, DELAY_SECONDS, DELAY_MS,
  GENERATE_TIMEOUT_MS, POLL_MS,
  detectPageState, pendingJobs, planAutoRun,
  sanitizeFilePart, resultFileName, uniqueFileName,
  clearDownloadCandidate, AUTO_PHASES, createAutoState, autoLog
};
