'use strict';
// Cookie sesi (tanpa kedaluwarsa) hanya hidup di memori Chromium dan
// hilang saat tutup/restart/update. Modul ini mengubahnya jadi cookie
// persisten 1 tahun di partition akun yang sama. Nilai cookie tidak
// pernah dicatat/dikirim; hanya dipasang ulang ke partition-nya.
const { electronCookieToBackup, cookieToSetDetails } = require('./backup');

const PERSIST_SECONDS = 365 * 24 * 60 * 60;

function persistentDetails(cookie, nowSeconds) {
  if (!cookie || cookie.session !== true) return null;
  const now = Number.isFinite(nowSeconds) ? nowSeconds : Math.floor(Date.now() / 1000);
  const backupCookie = electronCookieToBackup(cookie);
  backupCookie.session = false;
  backupCookie.expirationDate = now + PERSIST_SECONDS;
  return cookieToSetDetails(backupCookie, now);
}

module.exports = { PERSIST_SECONDS, persistentDetails };
