'use strict';
// Folder data dipaku ke satu nama tetap, apa pun cara aplikasi dibuka
// (npm start, shortcut install.sh, AppImage, .deb). Tanpa ini Electron
// menurunkan userData dari nama aplikasi; bila nama berubah antar
// versi, accounts.json lama tidak terbaca, akun dibuat ulang dengan id
// baru, partition berubah, dan sesi login tab terasa "reset" padahal
// cookie lama masih ada di folder sebelah.
//
// Pemulihan akun lama: folder tetap bisa saja sudah terisi akun
// bawaan "Akun 1" oleh versi yang gagal migrasi (salin tanpa menimpa
// tidak pernah mengganti accounts.json yang sudah ada), jadi akun dari
// folder lama DIGABUNGKAN berdasarkan id, bukan sekadar disalin.
// Penggabungan dicatat di penanda pemulihan supaya akun yang sengaja
// dihapus pengguna sesudahnya tidak hidup lagi dari folder lama.
const fs = require('fs');
const path = require('path');

const STABLE_DIR_NAME = 'flow-helper';
// 'Electron' hanya dipakai bila di dalamnya benar ada accounts.json
// milik aplikasi ini (partition flow-*).
const LEGACY_DIR_NAMES = [
  'Flow Helper', 'Flow Helper Desktop', 'flow-helper-linux',
  'flow-helper-desktop', 'FlowHelper', 'id.clayfit.flowhelper', 'Electron'
];
const RECOVERY_MARKER = '.accounts-recovered.json';

function accountList(raw) {
  const list = Array.isArray(raw) ? raw
    : raw && Array.isArray(raw.accounts) ? raw.accounts
      : raw && Array.isArray(raw.profiles) ? raw.profiles : null;
  if (!list) return null;
  return list.filter(a => a && typeof a.id === 'string' && a.id);
}
function readAccounts(dir) {
  try {
    return accountList(JSON.parse(fs.readFileSync(path.join(dir, 'accounts.json'), 'utf8')));
  } catch (_) { return null; }
}
function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; }
}

function partitionCount(dir) {
  try {
    return fs.readdirSync(path.join(dir, 'Partitions'))
      .filter(name => name.startsWith('flow-')).length;
  } catch (_) { return 0; }
}

function scoreDir(dir) {
  const accounts = readAccounts(dir);
  if (!accounts) return -1;
  return accounts.length * 10 + partitionCount(dir);
}

// Folder lama yang benar milik aplikasi ini: ada accounts.json berisi,
// atau (khusus 'Electron') partition flow-*.
function legacyCandidates(appDataDir) {
  const stable = path.join(appDataDir, STABLE_DIR_NAME);
  const out = [];
  for (const name of LEGACY_DIR_NAMES) {
    const dir = path.join(appDataDir, name);
    if (dir === stable) continue;
    const accounts = readAccounts(dir);
    if (accounts && accounts.length) out.push({ dir, name, accounts });
    else if (name === 'Electron' && accounts && partitionCount(dir) > 0) {
      out.push({ dir, name, accounts });
    }
  }
  return out;
}

function planUserData(appDataDir) {
  const stable = path.join(appDataDir, STABLE_DIR_NAME);
  const stableScore = scoreDir(stable);
  let best = null;
  for (const cand of legacyCandidates(appDataDir)) {
    const score = scoreDir(cand.dir);
    if (score > 0 && (!best || score > best.score)) best = { dir: cand.dir, score };
  }
  const migrateFrom = best && best.score > stableScore ? best.dir : null;
  return { dir: stable, migrateFrom };
}

function copyMissing(from, to) {
  try {
    fs.cpSync(from, to, { recursive: true, force: false, errorOnExist: false });
  } catch (_) { /* folder/file tidak ada: abaikan */ }
}

// Akun bawaan hasil gagal migrasi: satu-satunya akun, nama "Akun 1",
// tanpa email/batas/Pro/pemakaian. Bila akun lama ditemukan, akun
// bawaan ini dibuang supaya daftar kembali seperti semula.
function isPristineDefault(accounts) {
  if (!accounts || accounts.length !== 1) return false;
  const a = accounts[0];
  return a.name === 'Akun 1' && !a.email && !a.pro &&
    !(Number(a.limit) > 0) && !(Number(a.used) > 0) &&
    !(Number(a.generateCount) > 0) && !a.disabled;
}

function migrateUserData(appDataDir) {
  const plan = planUserData(appDataDir);
  fs.mkdirSync(plan.dir, { recursive: true });
  const candidates = legacyCandidates(appDataDir);
  const recovered = [];
  if (candidates.length) {
    // Sesi/partition dan berkas lain yang belum ada ikut disalin dari
    // semua folder lama (tidak menimpa yang sudah ada di folder tetap).
    for (const cand of candidates) {
      if (cand.name === 'Electron') {
        // Folder generik: hanya partition flow-* milik aplikasi ini.
        const partsDir = path.join(cand.dir, 'Partitions');
        let names = [];
        try { names = fs.readdirSync(partsDir); } catch (_) { names = []; }
        for (const name of names.filter(n => n.startsWith('flow-'))) {
          copyMissing(path.join(partsDir, name),
            path.join(plan.dir, 'Partitions', name));
        }
      } else {
        copyMissing(cand.dir, plan.dir);
      }
    }

    // Gabungkan daftar akun: akun folder tetap dipertahankan, akun lama
    // yang belum ada ditambahkan. Sumber+id yang sudah pernah
    // digabungkan dilewati (penanda), jadi penghapusan sesudahnya tetap.
    const markerFile = path.join(plan.dir, RECOVERY_MARKER);
    const marker = readJson(markerFile) || {};
    const done = new Set(Array.isArray(marker.done) ? marker.done : []);
    let current = readAccounts(plan.dir) || [];
    const known = new Set(current.map(a => a.id));
    const additions = [];
    for (const cand of candidates) {
      for (const account of cand.accounts) {
        const key = cand.name + ':' + account.id;
        if (done.has(key)) continue;
        done.add(key);
        if (!known.has(account.id)) {
          known.add(account.id);
          additions.push(account);
          recovered.push(account.id);
        }
      }
    }
    if (additions.length) {
      if (isPristineDefault(current)) current = [];
      current = current.concat(additions);
      fs.writeFileSync(path.join(plan.dir, 'accounts.json'),
        JSON.stringify(current, null, 2));
      // Pengaturan lama (akun aktif/tab terbuka) dipakai bila folder
      // tetap belum punya pengaturan yang menunjuk akun hasil pulihan.
      const settings = readJson(path.join(plan.dir, 'settings.json'));
      const ids = new Set(current.map(a => a.id));
      if (!settings || !ids.has(settings.activeId)) {
        for (const cand of candidates) {
          const old = readJson(path.join(cand.dir, 'settings.json'));
          if (old && ids.has(old.activeId)) {
            fs.writeFileSync(path.join(plan.dir, 'settings.json'),
              JSON.stringify(old, null, 2));
            break;
          }
        }
      }
    }
    try {
      fs.writeFileSync(markerFile, JSON.stringify({ done: [...done] }, null, 2));
    } catch (_) { /* penanda gagal ditulis: pemulihan tetap jalan */ }
  }
  return { ...plan, recovered };
}

module.exports = {
  STABLE_DIR_NAME, LEGACY_DIR_NAMES, RECOVERY_MARKER,
  planUserData, migrateUserData, scoreDir, isPristineDefault
};
