'use strict';
// Backup/restore sesi format .mmabak, kompatibel dengan skema desktop:
// kotak luar JSON { magic, version, kdf, cipher, salt, iv, tag, data }
// (salt/iv/tag/data base64), kunci diturunkan dari password pengguna dengan
// scrypt N=32768 r=8 p=1, isi terenkripsi AES-256-GCM. Password tidak pernah
// disimpan; dekripsi/ekripsi hanya lokal di perangkat ini.
// Modul murni tanpa Electron supaya bisa diuji dengan node --test.
const crypto = require('crypto');
const { COLORS, cleanName, cleanMode, cleanEmail, cleanLimit, cleanCount, cleanReset, syncQuota, cleanQueueLimit, queueLimitOf } = require('./accounts');

const MAGIC = 'MUSE-MULTI-AKUN-SESSION-BACKUP';
const FORMAT_VERSION = 1;
const KDF_NAME = 'scrypt';
const CIPHER_NAME = 'aes-256-gcm';
const SCRYPT = { N: 32768, r: 8, p: 1, keyLength: 32 };
const MAX_SESSIONS = 50;
const MAX_COOKIES_PER_SESSION = 2000;
const MIN_PASSWORD_LENGTH = 8;

function deriveKey(password, salt, params) {
  const p = { ...SCRYPT, ...(params || {}) };
  // 128 * N * r untuk N=32768,r=8 adalah 32 MiB, di atas batas bawaan Node,
  // jadi maxmem harus dinaikkan eksplisit.
  return crypto.scryptSync(String(password), salt, p.keyLength, {
    N: p.N, r: p.r, p: p.p, maxmem: 256 * 1024 * 1024
  });
}

function checkPassword(password, forBackup) {
  const pw = typeof password === 'string' ? password : '';
  if (forBackup && pw.length < MIN_PASSWORD_LENGTH) {
    throw new Error('Password backup minimal ' + MIN_PASSWORD_LENGTH + ' karakter.');
  }
  if (!pw) throw new Error('Password tidak boleh kosong.');
  return pw;
}

// payload -> teks JSON .mmabak terenkripsi.
function encryptBackup(payload, password) {
  const pw = checkPassword(password, true);
  const clean = sanitizePayload(payload).payload;
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = deriveKey(pw, salt);
  const cipher = crypto.createCipheriv(CIPHER_NAME, key, iv);
  const data = Buffer.concat([
    cipher.update(Buffer.from(JSON.stringify(clean), 'utf8')),
    cipher.final()
  ]);
  const envelope = {
    magic: MAGIC,
    version: FORMAT_VERSION,
    kdf: KDF_NAME,
    cipher: CIPHER_NAME,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64')
  };
  return JSON.stringify(envelope, null, 2);
}

function b64(value, field, minLength) {
  if (typeof value !== 'string' || !value) {
    throw new Error('File backup rusak: kolom ' + field + ' hilang.');
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value.replace(/\s/g, ''))) {
    throw new Error('File backup rusak: kolom ' + field + ' bukan base64 yang valid.');
  }
  const buf = Buffer.from(value, 'base64');
  if (!buf.length || (minLength && buf.length < minLength)) {
    throw new Error('File backup rusak: kolom ' + field + ' kosong atau terlalu pendek.');
  }
  return buf;
}

// Nama file backup bawaan Desktop + pastikan ekstensi .mmabak menempel
// walau pengguna menghapusnya di dialog simpan.
function backupFileName(date) {
  const d = date instanceof Date ? date : new Date();
  const stamp = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') +
    '-' + String(d.getDate()).padStart(2, '0');
  return 'flow-helper-session-backup-' + stamp + '.mmabak';
}
function ensureMmabakExtension(filePath) {
  const s = String(filePath || '');
  return /\.(mmabak|mbackup)$/i.test(s) ? s : s + '.mmabak';
}

// Teks/objek .mmabak + password -> payload bersih. Toleran terhadap variasi
// penamaan kolom (data/ciphertext, tag/authTag, iv/nonce) dan kdf berupa
// string "scrypt" atau objek parameter, supaya backup dari versi desktop
// tetap terbaca. Password salah / file diubah -> error, tidak ada isi bocor.
function decryptBackup(raw, password) {
  const pw = checkPassword(password, false);
  let envelope = raw;
  if (typeof raw === 'string') {
    try { envelope = JSON.parse(raw); } catch (_) {
      throw new Error('File ini bukan backup .mmabak yang valid (bukan JSON).');
    }
  }
  if (!envelope || typeof envelope !== 'object') {
    throw new Error('File ini bukan backup .mmabak yang valid.');
  }
  const appTag = String(envelope.app || envelope.appName || envelope.platform || '').toLowerCase();
  const magicTag = String(envelope.magic || '').toLowerCase();
  if (/android|mbackup/.test(appTag) || /android/.test(magicTag)) {
    throw new Error('File ini backup Android, bukan backup sesi Flow Helper Desktop/Linux (.mmabak).');
  }
  if (/muse[- ]?multi/.test(appTag)) {
    throw new Error('File ini backup Muse Multi Akun, bukan backup sesi Flow Helper (.mmabak).');
  }
  const looksEncrypted = envelope.salt && (envelope.data || envelope.ciphertext);
  if (!looksEncrypted && (Array.isArray(envelope.accounts) || Array.isArray(envelope.profiles))) {
    throw new Error('File ini JSON akun Chromebook tanpa enkripsi sesi, bukan backup .mmabak. Backup dulu dari aplikasi asal.');
  }
  if (envelope.magic !== undefined && envelope.magic !== MAGIC) {
    throw new Error('File ini bukan backup Flow Helper (.mmabak).');
  }
  if (!looksEncrypted) {
    throw new Error('File ini bukan backup Flow Helper (.mmabak): kolom salt/data tidak ada.');
  }
  if (envelope.version !== undefined && Number(envelope.version) !== FORMAT_VERSION) {
    throw new Error('Versi format backup ' + envelope.version + ' belum didukung aplikasi ini.');
  }
  const cipherName = String(envelope.cipher || CIPHER_NAME).toLowerCase();
  if (cipherName !== CIPHER_NAME) throw new Error('Cipher backup tidak didukung: ' + cipherName);
  let params = null;
  const kdf = envelope.kdf;
  if (typeof kdf === 'string') {
    if (kdf.toLowerCase() !== KDF_NAME) throw new Error('KDF backup tidak didukung: ' + kdf);
  } else if (kdf && typeof kdf === 'object') {
    const name = String(kdf.name || kdf.type || KDF_NAME).toLowerCase();
    if (name !== KDF_NAME) throw new Error('KDF backup tidak didukung: ' + name);
    params = {};
    for (const k of ['N', 'r', 'p', 'keyLength']) {
      const v = Number(kdf[k] !== undefined ? kdf[k] : kdf[k.toLowerCase()]);
      if (Number.isFinite(v) && v > 0) params[k] = v;
    }
    // Tolak parameter scrypt yang tidak masuk akal (file jahat bisa membuat
    // aplikasi hang / kehabisan memori saat dekripsi).
    const merged = { ...SCRYPT, ...params };
    if (merged.N > 2 ** 20 || merged.r > 32 || merged.p > 16 || merged.keyLength !== 32) {
      throw new Error('Parameter enkripsi backup tidak wajar, restore dibatalkan.');
    }
  }
  const salt = b64(envelope.salt, 'salt', 8);
  const iv = b64(envelope.iv || envelope.nonce, 'iv', 12);
  const tag = b64(envelope.tag || envelope.authTag, 'tag', 16);
  const data = b64(envelope.data || envelope.ciphertext, 'data');
  const key = deriveKey(pw, salt, params);
  let plain;
  try {
    const decipher = crypto.createDecipheriv(CIPHER_NAME, key, iv);
    decipher.setAuthTag(tag);
    plain = Buffer.concat([decipher.update(data), decipher.final()]);
  } catch (_) {
    throw new Error('Password salah atau file backup rusak/diubah.');
  }
  let payload;
  try { payload = JSON.parse(plain.toString('utf8')); } catch (_) {
    throw new Error('Isi backup rusak (bukan JSON).');
  }
  return sanitizePayload(payload);
}

function cleanId(id) {
  return String(id == null ? '' : id).replace(/[^a-zA-Z0-9-]/g, '').slice(0, 80);
}

function cleanOptional(value, maxLen) {
  if (typeof value === 'string') return value.slice(0, maxLen || 200);
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return null;
}

function sanitizeCookie(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const domain = typeof raw.domain === 'string' ? raw.domain.trim().toLowerCase() : '';
  if (!name || /[\s;=]/.test(name)) return null;
  // Domain boleh diawali titik (cookie subdomain); tanpa titik = host-only.
  if (!/^\.?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(domain) &&
      !/^\.?localhost$/.test(domain)) return null;
  const path = typeof raw.path === 'string' && raw.path.startsWith('/') ? raw.path.slice(0, 500) : '/';
  const sameSiteRaw = String(raw.sameSite || 'unspecified').toLowerCase();
  const sameSite = ['unspecified', 'no_restriction', 'lax', 'strict'].includes(sameSiteRaw)
    ? sameSiteRaw : 'unspecified';
  const isSession = raw.session === true;
  let expirationDate = null;
  if (!isSession && Number.isFinite(Number(raw.expirationDate)) && Number(raw.expirationDate) > 0) {
    expirationDate = Number(raw.expirationDate);
  }
  return {
    name,
    value: typeof raw.value === 'string' ? raw.value : '',
    domain,
    path,
    secure: raw.secure === true,
    httpOnly: raw.httpOnly === true,
    session: isSession,
    expirationDate,
    sameSite
  };
}

// Payload mentah -> payload bersih sesuai skema + statistik pemotongan.
// Batas sama dengan desktop: maks 50 sesi, maks 2000 cookie per sesi.
function sanitizePayload(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('Isi backup tidak valid.');
  const stats = { profilesTruncated: 0, sessionsTruncated: 0, cookiesTruncated: 0, cookiesDropped: 0 };
  const profiles = [];
  const seenProfile = new Set();
  for (const item of Array.isArray(raw.profiles) ? raw.profiles : []) {
    if (!item || typeof item !== 'object') continue;
    const id = cleanId(item.id);
    if (!id || seenProfile.has(id)) continue;
    if (profiles.length >= MAX_SESSIONS) { stats.profilesTruncated++; continue; }
    seenProfile.add(id);
    profiles.push({
      id,
      name: cleanName(item.name, 'Akun ' + (profiles.length + 1)),
      avatar: cleanOptional(item.avatar, 200),
      mode: cleanMode(item.mode),
      email: cleanEmail(item.email),
      limit: cleanLimit(item.limit),
      queueLimit: cleanQueueLimit(item.queueLimit, item.mode),
      used: cleanCount(item.used !== undefined ? item.used : item.quota),
      disabled: item.disabled === true,
      queueSelected: item.queueSelected !== false,
      queueUsed: cleanCount(item.queueUsed),
      queueExhausted: item.queueExhausted === true,
      pro: item.pro === true,
      creditResetAt: cleanReset(item.creditResetAt || item.quotaReset),
      quota: cleanCount(item.used !== undefined ? item.used : item.quota),
      quotaReset: cleanReset(item.creditResetAt || item.quotaReset) || null
    });
  }
  const sessionsByProfile = new Map();
  let sessionCount = 0;
  for (const item of Array.isArray(raw.sessions) ? raw.sessions : []) {
    if (!item || typeof item !== 'object') continue;
    const profileId = cleanId(item.profileId);
    if (!profileId) continue;
    if (!sessionsByProfile.has(profileId)) {
      if (sessionCount >= MAX_SESSIONS) { stats.sessionsTruncated++; continue; }
      sessionsByProfile.set(profileId, []);
      sessionCount++;
    }
    const bucket = sessionsByProfile.get(profileId);
    for (const c of Array.isArray(item.cookies) ? item.cookies : []) {
      const cookie = sanitizeCookie(c);
      if (!cookie) { stats.cookiesDropped++; continue; }
      if (bucket.length >= MAX_COOKIES_PER_SESSION) { stats.cookiesTruncated++; continue; }
      bucket.push(cookie);
    }
  }
  // Sesi tanpa profil tetap diselamatkan: buat profil placeholder supaya
  // cookie-nya tidak hilang.
  for (const profileId of sessionsByProfile.keys()) {
    if (!seenProfile.has(profileId) && profiles.length < MAX_SESSIONS) {
      seenProfile.add(profileId);
      profiles.push({
        id: profileId,
        name: 'Akun ' + (profiles.length + 1),
        avatar: null, mode: 'flow', email: '', limit: 0, queueLimit: 2, used: 0,
        disabled: false, queueSelected: false, queueUsed: 0,
        queueExhausted: false, pro: false, creditResetAt: '',
        quota: 0, quotaReset: null
      });
    }
  }
  const sessions = [...sessionsByProfile.entries()]
    .filter(([profileId]) => seenProfile.has(profileId))
    .map(([profileId, cookies]) => ({ profileId, cookies }));
  return {
    payload: {
      createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
      appVersion: typeof raw.appVersion === 'string' ? raw.appVersion.slice(0, 40) : '',
      platform: typeof raw.platform === 'string' ? raw.platform.slice(0, 40) : 'desktop',
      profiles,
      sessions
    },
    stats
  };
}

// Akun aplikasi ini + cookie per akun (dari Electron) -> payload .mmabak.
// accountsWithCookies: [{ account, cookies: [cookie Electron] }]
function buildPayload(accountsWithCookies, appVersion) {
  const list = Array.isArray(accountsWithCookies) ? accountsWithCookies : [];
  return sanitizePayload({
    createdAt: new Date().toISOString(),
    appVersion: appVersion || '',
    platform: 'desktop',
    profiles: list.map(({ account }) => ({
      id: account.id,
      name: account.name,
      // Warna akun disimpan di avatar supaya restore di sini warnanya sama;
      // versi desktop mengabaikan/menampilkan apa adanya.
      avatar: account.avatar || account.color || null,
      mode: account.mode, email: account.email, limit: account.limit,
      queueLimit: queueLimitOf(account),
      used: account.used !== undefined ? account.used : account.generateCount,
      disabled: account.disabled, queueSelected: account.queueSelected,
      queueUsed: account.queueUsed, queueExhausted: account.queueExhausted,
      pro: account.pro, creditResetAt: account.creditResetAt,
      quota: account.used !== undefined ? account.used : (account.generateCount !== undefined ? account.generateCount : account.quota),
      quotaReset: account.creditResetAt || account.quotaReset || null
    })),
    sessions: list.map(({ account, cookies }) => ({
      profileId: account.id,
      cookies: (Array.isArray(cookies) ? cookies : []).map(electronCookieToBackup)
    }))
  }).payload;
}

// Cookie Electron -> cookie skema .mmabak. Domain diawali titik berarti
// cookie subdomain; host-only tanpa titik.
function electronCookieToBackup(cookie) {
  const c = cookie || {};
  let domain = String(c.domain || '').trim().toLowerCase();
  if (c.hostOnly === true) domain = domain.replace(/^\./, '');
  else if (c.hostOnly === false && domain && !domain.startsWith('.')) domain = '.' + domain;
  return {
    name: c.name,
    value: c.value,
    domain,
    path: c.path || '/',
    secure: c.secure === true,
    httpOnly: c.httpOnly === true,
    session: c.session === true,
    expirationDate: c.session === true ? null
      : (Number.isFinite(Number(c.expirationDate)) ? Number(c.expirationDate) : null),
    sameSite: c.sameSite || 'unspecified'
  };
}

// Cookie skema .mmabak -> rincian ses.cookies.set() Electron.
// Mengembalikan null bila cookie kedaluwarsa / tidak layak dipasang.
function cookieToSetDetails(cookie, nowSeconds) {
  const c = sanitizeCookie(cookie);
  if (!c) return null;
  const now = Number.isFinite(nowSeconds) ? nowSeconds : Math.floor(Date.now() / 1000);
  if (!c.session && c.expirationDate !== null && c.expirationDate <= now) return null;
  const isDomainCookie = c.domain.startsWith('.');
  const host = isDomainCookie ? c.domain.slice(1) : c.domain;
  const details = {
    url: (c.secure ? 'https://' : 'http://') + host + c.path,
    name: c.name,
    value: c.value,
    path: c.path,
    secure: c.secure,
    httpOnly: c.httpOnly,
    // SameSite=None (no_restriction) wajib Secure di Chromium; tanpa Secure
    // cookie akan ditolak, jadi turunkan ke unspecified.
    sameSite: c.sameSite === 'no_restriction' && !c.secure ? 'unspecified' : c.sameSite
  };
  // Hanya cookie subdomain yang diberi domain; host-only sengaja tanpa
  // domain supaya Electron membuatnya host-only seperti aslinya.
  if (isDomainCookie) details.domain = host;
  if (!c.session && c.expirationDate !== null) details.expirationDate = c.expirationDate;
  return details;
}

// Rencana restore: gabungkan profil backup ke daftar akun yang ada.
// Akun dengan id sama diperbarui (nama/avatar/kuota dari backup, warna dan
// tanggal dibuat lama dipertahankan kecuali avatar berupa warna hex);
// akun baru ditambahkan. Akun lama yang tidak ada di backup tidak dihapus.
function planRestore(payload, existingAccounts) {
  const existing = Array.isArray(existingAccounts) ? existingAccounts : [];
  const byId = new Map(existing.map(a => [a.id, a]));
  const cookiesByProfile = new Map(
    (payload.sessions || []).map(s => [s.profileId, s.cookies || []])
  );
  const entries = (payload.profiles || []).map((profile, i) => {
    const old = byId.get(profile.id);
    const avatarColor = typeof profile.avatar === 'string' && COLORS.includes(profile.avatar)
      ? profile.avatar : null;
    const restored = {
      name: profile.name,
      avatar: profile.avatar,
      mode: cleanMode(profile.mode),
      email: cleanEmail(profile.email),
      limit: cleanLimit(profile.limit),
      queueLimit: cleanQueueLimit(profile.queueLimit, profile.mode),
      used: cleanCount(profile.used !== undefined ? profile.used : profile.quota),
      disabled: profile.disabled === true,
      queueSelected: profile.queueSelected !== false,
      queueUsed: Math.min(cleanQueueLimit(profile.queueLimit, profile.mode),
        cleanCount(profile.queueUsed)),
      queueExhausted: cleanCount(profile.queueUsed) >=
        cleanQueueLimit(profile.queueLimit, profile.mode),
      pro: profile.pro === true,
      creditResetAt: cleanReset(profile.creditResetAt || profile.quotaReset)
    };
    const account = syncQuota(old ? {
      ...old, ...restored, color: avatarColor || old.color
    } : {
      id: profile.id, ...restored,
      color: avatarColor || COLORS[(existing.length + i) % COLORS.length],
      createdAt: new Date().toISOString(),
      lastOpenedAt: null
    });
    return { account, isNew: !old, cookies: cookiesByProfile.get(profile.id) || [] };
  });
  return entries;
}

module.exports = {
  MAGIC, FORMAT_VERSION, SCRYPT, MAX_SESSIONS, MAX_COOKIES_PER_SESSION,
  MIN_PASSWORD_LENGTH, encryptBackup, decryptBackup, sanitizePayload,
  buildPayload, electronCookieToBackup, cookieToSetDetails, planRestore,
  backupFileName, ensureMmabakExtension
};
