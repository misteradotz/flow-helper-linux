'use strict';
// Folder data dipaku ke satu nama tetap, apa pun cara aplikasi dibuka
// (npm start, shortcut install.sh, AppImage, .deb). Tanpa ini Electron
// menurunkan userData dari nama aplikasi; bila nama berubah antar
// versi, accounts.json lama tidak terbaca, akun dibuat ulang dengan id
// baru, partition berubah, dan sesi login tab terasa "reset" padahal
// cookie lama masih ada di folder sebelah.
const fs = require('fs');
const path = require('path');

const STABLE_DIR_NAME = 'flow-helper';
// 'Electron' hanya dipakai bila di dalamnya benar ada accounts.json
// milik aplikasi ini (partition flow-*).
const LEGACY_DIR_NAMES = ['Flow Helper', 'flow-helper-linux', 'Electron'];

function readAccounts(dir) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'accounts.json'), 'utf8'));
    return Array.isArray(raw) ? raw.filter(a => a && typeof a.id === 'string' && a.id) : [];
  } catch (_) { return null; }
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

function planUserData(appDataDir) {
  const stable = path.join(appDataDir, STABLE_DIR_NAME);
  const stableScore = scoreDir(stable);
  let best = null;
  for (const name of LEGACY_DIR_NAMES) {
    const dir = path.join(appDataDir, name);
    if (dir === stable) continue;
    const score = scoreDir(dir);
    if (score > 0 && (!best || score > best.score)) best = { dir, score };
  }
  // Migrasi hanya bila folder lama lebih baik; data folder tetap
  // tidak pernah ditimpa.
  const migrateFrom = best && best.score > stableScore ? best.dir : null;
  return { dir: stable, migrateFrom };
}

function migrateUserData(appDataDir) {
  const plan = planUserData(appDataDir);
  fs.mkdirSync(plan.dir, { recursive: true });
  if (plan.migrateFrom) {
    fs.cpSync(plan.migrateFrom, plan.dir, {
      recursive: true, force: false, errorOnExist: false
    });
  }
  return plan;
}

module.exports = { STABLE_DIR_NAME, LEGACY_DIR_NAMES, planUserData, migrateUserData, scoreDir };
