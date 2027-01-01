'use strict';
// Logika daftar akun murni (tanpa Electron) supaya bisa diuji dengan node --test.
// Prinsip sama seperti Muse Multi Akun: tiap akun Google punya sesi login
// terpisah; klik akun langsung membuka Flow/Gemini akun itu.
const crypto = require('crypto');

const COLORS = ['#2563eb', '#ea580c', '#0d9488', '#9333ea', '#dc2626', '#0891b2', '#65a30d', '#db2777'];
const FLOW_URL = 'https://labs.google/fx/tools/flow';
const GEMINI_URL = 'https://gemini.google.com/';
const HOME_URL = FLOW_URL;

function newId() {
  return crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex');
}

function cleanName(name, fallback) {
  const n = String(name == null ? '' : name).trim().replace(/\s+/g, ' ').slice(0, 40);
  return n || fallback;
}

function cleanCount(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function cleanDate(v) {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;
}

function createAccount(name, existing) {
  const list = Array.isArray(existing) ? existing : [];
  return {
    id: newId(),
    name: cleanName(name, 'Akun ' + (list.length + 1)),
    color: COLORS[list.length % COLORS.length],
    avatar: null,
    // Hitungan generate + tanggal reset kredit (fitur Flow Helper Friday).
    // quota/quotaReset cerminannya untuk kompatibilitas backup .mmabak.
    generateCount: 0,
    creditResetAt: null,
    quota: 0,
    quotaReset: null,
    createdAt: new Date().toISOString(),
    lastOpenedAt: null
  };
}

// Samakan generateCount/creditResetAt dengan quota/quotaReset .mmabak.
function syncQuota(account) {
  account.generateCount = cleanCount(
    account.generateCount !== undefined && account.generateCount !== null
      ? account.generateCount : account.quota);
  account.creditResetAt = cleanDate(account.creditResetAt || account.quotaReset);
  account.quota = account.generateCount;
  account.quotaReset = account.creditResetAt;
  return account;
}

// Partition Electron per akun: cookie/login Google tiap akun tersimpan
// terpisah dan persisten (prefix persist:), tidak saling menimpa.
function partitionFor(account) {
  const id = String(account && account.id ? account.id : '').replace(/[^a-zA-Z0-9-]/g, '');
  if (!id) throw new Error('Akun tidak punya id yang valid');
  return 'persist:flow-' + id;
}

function sanitizeAccounts(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id || '').replace(/[^a-zA-Z0-9-]/g, '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(syncQuota({
      id,
      name: cleanName(item.name, 'Akun ' + (out.length + 1)),
      color: COLORS.includes(item.color) ? item.color : COLORS[out.length % COLORS.length],
      avatar: typeof item.avatar === 'string' ? item.avatar.slice(0, 200) : null,
      generateCount: item.generateCount,
      creditResetAt: item.creditResetAt,
      quota: item.quota,
      quotaReset: item.quotaReset,
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
      lastOpenedAt: typeof item.lastOpenedAt === 'string' ? item.lastOpenedAt : null
    }));
  }
  return out;
}

module.exports = {
  COLORS, FLOW_URL, GEMINI_URL, HOME_URL,
  createAccount, partitionFor, sanitizeAccounts, cleanName, syncQuota, cleanCount, cleanDate
};
