'use strict';
// Baca email akun otomatis dari sesi login Google tiap akun, supaya kartu
// tidak terus "Email belum terbaca" padahal sudah login di Flow/Gemini.
// Dua jalur, tanpa password/token:
// 1. Endpoint ListAccounts Google lewat session partition akun itu
//    (bekerja walau tab akun belum dibuka, mis. akun kedua di sidebar).
// 2. Cadangan: tombol akun Google di halaman Flow/Gemini, yang
//    aria-label/title-nya biasanya "Akun Google: Nama (email@...)".
// Email hanya dipakai untuk ditampilkan di kartu akun sendiri.

const LIST_ACCOUNTS_URLS = [
  'https://accounts.google.com/ListAccounts?gpsia=1&source=ChromiumBrowser&json=standard',
  'https://www.google.com/accounts/ListAccounts?gpsia=1&source=ChromiumBrowser&json=standard'
];

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

// Email contoh/placeholder tidak boleh dianggap email akun.
const REJECTED = new Set([
  'nama@email.com', 'email@email.com', 'contoh@email.com',
  'name@example.com', 'user@example.com', 'test@example.com'
]);

function cleanDetectedEmail(value) {
  const email = String(value == null ? '' : value).trim().toLowerCase()
    .replace(/^[<(]+|[>).,;]+$/g, '');
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) return '';
  if (REJECTED.has(email)) return '';
  const domain = email.slice(email.indexOf('@') + 1);
  if (/(^|\.)example\.(com|org|net)$/.test(domain)) return '';
  if (domain === 'email.com' || domain === 'domain.com') return '';
  return email;
}

function extractEmails(text) {
  const found = [];
  const seen = new Set();
  for (const match of String(text == null ? '' : text).matchAll(EMAIL_RE)) {
    const email = cleanDetectedEmail(match[0]);
    if (email && !seen.has(email)) { seen.add(email); found.push(email); }
  }
  return found;
}

// Respons ListAccounts diawali )]}' lalu JSON bersarang:
// [["gaia.l.a.r",[["gaia.l.a",1,"Nama","email@...","url-foto",...]]]]
// Entri pertama adalah akun bawaan sesi itu. Bila JSON gagal dibaca,
// regex tetap menemukan emailnya.
function parseListAccounts(text) {
  const raw = String(text == null ? '' : text);
  const jsonText = raw.replace(/^\s*\)\]\}'/, '').trim();
  try {
    const data = JSON.parse(jsonText);
    const emails = [];
    const walk = node => {
      if (typeof node === 'string') {
        const email = cleanDetectedEmail(node);
        if (email && !emails.includes(email)) emails.push(email);
      } else if (Array.isArray(node)) {
        node.forEach(walk);
      }
    };
    walk(data);
    if (emails.length) return emails[0];
  } catch (_) { /* jatuh ke regex di bawah */ }
  return extractEmails(raw)[0] || '';
}

// Kandidat dari halaman: [{email, score}] -> email skor tertinggi.
// Skor rendah (email sekadar disebut di atribut biasa) ditolak supaya
// email kolaborator/contoh di halaman tidak salah jadi email akun.
function pickEmailCandidate(candidates) {
  let best = null;
  for (const item of Array.isArray(candidates) ? candidates : []) {
    if (!item || typeof item !== 'object') continue;
    const email = cleanDetectedEmail(item.email);
    const score = Number(item.score) || 0;
    if (!email || score < 50) continue;
    if (!best || score > best.score) best = { email, score };
  }
  return best ? best.email : '';
}

// Terapkan email hasil deteksi ke akun. Sesi login adalah sumber
// kebenaran, jadi email manual yang berbeda ikut diperbarui; hasil
// kosong/tidak valid tidak pernah menghapus email yang sudah ada.
function applyDetectedEmail(account, detected) {
  if (!account) return false;
  const email = cleanDetectedEmail(detected);
  if (!email || account.email === email) return false;
  account.email = email;
  return true;
}

// Skrip yang dijalankan di halaman Flow/Gemini. Berdiri sendiri karena
// diserialkan ke halaman. Hanya membaca atribut tombol akun (aria-label,
// title, alt, data-email), bukan isi prompt/proyek di badan halaman.
function scanPageForEmail() {
  var EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  var candidates = [];
  function consider(text, baseScore) {
    var value = String(text || '');
    var matches = value.match(EMAIL) || [];
    matches.forEach(function (raw) {
      var score = baseScore;
      if (/google account|akun google/i.test(value)) score += 100;
      else if (/\b(account|akun|profile|profil)\b/i.test(value)) score += 50;
      candidates.push({ email: raw, score: score });
    });
  }
  var els = document.querySelectorAll(
    '[aria-label], [title], img[alt], [data-email], a[href*="accounts.google"]');
  Array.prototype.forEach.call(els, function (el) {
    var base = 0;
    var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    // Tombol akun Google selalu di kanan atas halaman.
    if (rect && rect.top >= 0 && rect.top < 140 &&
        rect.left > window.innerWidth / 2) base += 20;
    consider(el.getAttribute('data-email'), 80 + base);
    consider(el.getAttribute('aria-label'), base);
    consider(el.getAttribute('title'), base);
    consider(el.getAttribute('alt'), base);
  });
  return candidates;
}

function emailScanScript() {
  return '(' + scanPageForEmail.toString() + ')()';
}

module.exports = {
  LIST_ACCOUNTS_URLS, cleanDetectedEmail, extractEmails,
  parseListAccounts, pickEmailCandidate, applyDetectedEmail,
  emailScanScript
};
