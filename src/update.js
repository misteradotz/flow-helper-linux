'use strict';
// Logika cek + unduh update (bisa diuji tanpa Electron).
// Dua jalur:
// - Terpasang dari folder (Chromebook/Linux, cara pengguna): update
//   langsung dari branch main repo GitHub. Klik Update mengunduh file
//   terbaru dan menimpa folder aplikasi, lalu Restart. TIDAK perlu
//   git pull / install.sh manual, dan TIDAK menunggu GitHub Release.
// - Terpasang sebagai paket (AppImage/.deb): update dari GitHub
//   Releases seperti sebelumnya.
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const vm = require('vm');

const REPO = 'misteradotz/flow-helper-linux';
const BRANCH = 'main';
const RELEASES_API = 'https://api.github.com/repos/' + REPO + '/releases/latest';
const RELEASES_PAGE = 'https://github.com/' + REPO + '/releases/latest';
const COMMIT_API = 'https://api.github.com/repos/' + REPO + '/commits/' + BRANCH;
const TREE_API = 'https://api.github.com/repos/' + REPO + '/git/trees/';
const RAW_BASE = 'https://raw.githubusercontent.com/' + REPO + '/';
// Penanda commit yang terpasang + daftar file hasil update, di folder
// aplikasi. Dipakai mendeteksi update berikutnya walau nomor versi
// tidak berubah (perubahan kode kecil tetap terdeteksi).
const COMMIT_MARKER = '.flow-helper-commit';
const FILES_MARKER = '.flow-helper-files.json';
// Folder/file yang tidak boleh disentuh update sumber.
const PROTECTED_PREFIXES = ['node_modules/', '.git/', 'dist/', 'updates/'];
// Whitelist patch kecil jalur update utama (seperti desktop): hanya
// file aplikasi yang boleh ditimpa update, data akun/sesi di folder
// data terpisah tidak pernah disentuh.
const PATCH_WHITELIST = [
  /^package\.json$/, /^package-lock\.json$/, /^install\.sh$/,
  /^README\.md$/, /^src\/[^/]+$/, /^build\/[^/]+$/,
  /^assets\/[^/]+$/
];
function isWhitelistedPatchPath(p) {
  return typeof p === 'string' && PATCH_WHITELIST.some(re => re.test(p));
}
const MAX_SOURCE_FILES = 500;
const MAX_SOURCE_BYTES = 64 * 1024 * 1024;

// "v1.2.3" / "1.2.3" -> [1,2,3]; tidak valid -> null
function parseVersion(v) {
  const m = String(v || '').trim().match(/^v?(\d+)\.(\d+)\.(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function isNewer(latest, current) {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

// Pilih aset installer Linux: AppImage didahulukan, lalu .deb.
function pickAsset(assets) {
  const list = Array.isArray(assets) ? assets : [];
  const byExt = ext => list.find(a => a && typeof a.name === 'string' &&
    a.name.toLowerCase().endsWith(ext) && a.browser_download_url);
  return byExt('.appimage') || byExt('.deb') || null;
}

// Respons API rilis -> info update, atau null bila tidak ada yang lebih baru.
function updateFromRelease(release, currentVersion) {
  if (!release || release.draft || release.prerelease) return null;
  const version = String(release.tag_name || '').replace(/^v/, '');
  if (!isNewer(version, currentVersion)) return null;
  const asset = pickAsset(release.assets);
  return {
    version,
    name: release.name || ('v' + version),
    notes: String(release.body || '').slice(0, 500),
    downloadUrl: asset ? asset.browser_download_url : (release.html_url || RELEASES_PAGE),
    fileName: asset ? asset.name : null,
    size: asset && Number.isFinite(asset.size) ? asset.size : null,
    pageUrl: release.html_url || RELEASES_PAGE
  };
}

// Nama file installer yang aman disimpan lokal (tanpa path traversal).
function safeFileName(name, version) {
  const base = path.basename(String(name || '')).replace(/[^\w.\- ]+/g, '_').trim();
  if (/\.(appimage|deb)$/i.test(base)) return base;
  return 'Flow-Helper-' + (version || 'baru') + '.AppImage';
}

// Ukuran update untuk status Bantuan, mis. "123 KB" / "1,2 MB".
function formatSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + ' KB';
  return (n / (1024 * 1024)).toFixed(1).replace('.', ',') + ' MB';
}

function progressPercent(received, total) {
  if (!total || total <= 0) return null;
  return Math.max(0, Math.min(100, Math.floor((received / total) * 100)));
}

// Rencana memasang installer yang sudah terunduh saat restart:
// - berjalan sebagai AppImage + unduhan AppImage: ganti file AppImage lama
//   dengan yang baru lalu jalankan ulang (seperti Scanly mengganti file-nya).
// - selain itu (mis. paket .deb): buka installer-nya dan aplikasi ditutup
//   supaya installer sistem bisa menimpa yang lama.
function installPlan(currentAppImage, downloadedPath) {
  if (currentAppImage && downloadedPath && /\.appimage$/i.test(downloadedPath)) {
    return { mode: 'replace-appimage', target: currentAppImage };
  }
  return { mode: 'open-installer', target: downloadedPath || null };
}

// Unduh installer mengikuti redirect GitHub -> penyimpanan rilis.
// onProgress(received, total) dipanggil selama unduhan berjalan.
// File ditulis ke "<tujuan>.part" dulu, baru diganti nama bila utuh
// (dan ukurannya cocok bila expectedSize diketahui).
function downloadFile(url, destPath, onProgress, expectedSize, redirectsLeft) {
  const left = redirectsLeft == null ? 5 : redirectsLeft;
  return new Promise((resolve, reject) => {
    let parsed;
    try { parsed = new URL(url); } catch (e) { return reject(e); }
    const lib = parsed.protocol === 'http:' ? http : https;
    const req = lib.get(parsed, {
      headers: { 'User-Agent': 'Flow-Helper', Accept: 'application/octet-stream' },
      timeout: 30000
    }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (left <= 0) return reject(new Error('terlalu banyak redirect'));
        return resolve(downloadFile(new URL(res.headers.location, parsed).href,
          destPath, onProgress, expectedSize, left - 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error('unduhan gagal: HTTP ' + res.statusCode));
      }
      const total = Number(res.headers['content-length']) || expectedSize || null;
      const partPath = destPath + '.part';
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      const out = fs.createWriteStream(partPath);
      let received = 0;
      let lastPercent = -1;
      const fail = err => { out.destroy(); fs.rm(partPath, { force: true }, () => reject(err)); };
      res.on('data', chunk => {
        received += chunk.length;
        const percent = progressPercent(received, total);
        if (onProgress && percent !== lastPercent) {
          lastPercent = percent;
          onProgress(received, total, percent);
        }
      });
      res.on('error', fail);
      out.on('error', fail);
      res.pipe(out);
      out.on('finish', () => {
        if (expectedSize && received !== expectedSize) {
          return fail(new Error('ukuran unduhan tidak cocok (' + received + ' dari ' + expectedSize + ' byte)'));
        }
        try {
          fs.renameSync(partPath, destPath);
          if (onProgress) onProgress(received, total || received, 100);
          resolve({ path: destPath, bytes: received });
        } catch (err) { fail(err); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout saat mengunduh update')));
    req.on('error', reject);
  });
}

function fetchText(url, accept) {
  return new Promise((resolve, reject) => {
    let parsed;
    try { parsed = new URL(url); } catch (e) { return reject(e); }
    const lib = parsed.protocol === 'http:' ? http : https;
    const req = lib.get(parsed, {
      headers: { 'User-Agent': 'Flow-Helper', Accept: accept || 'application/vnd.github+json' },
      timeout: 15000
    }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        return resolve(fetchText(new URL(res.headers.location, parsed).href, accept));
      }
      let data = '';
      res.on('data', chunk => {
        data += chunk;
        if (data.length > 4 * 1024 * 1024) req.destroy(new Error('respons terlalu besar'));
      });
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error('GitHub HTTP ' + res.statusCode));
        resolve(data);
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

async function fetchJson(url) {
  return JSON.parse(await fetchText(url));
}

function fetchLatestRelease() {
  return fetchJson(RELEASES_API);
}

// -> info update | null (sudah terbaru). Melempar error bila jaringan gagal.
async function checkForUpdate(currentVersion) {
  return updateFromRelease(await fetchLatestRelease(), currentVersion);
}

// ---------- Update langsung dari branch main (tanpa rilis) ----------

// Commit main + versi di package.json commit itu -> info update | null.
// Update tersedia bila commit main beda dari commit terpasang, walau
// nomor versi sama. Belum ada penanda commit (pasang pertama dari
// salinan folder/clone): tawarkan sekali supaya penanda terpasang,
// kecuali versi di repo lebih tua dari yang berjalan.
function updateFromCommit(commit, remoteVersion, currentVersion, installedCommit) {
  const sha = commit && typeof commit.sha === 'string' ? commit.sha : null;
  if (!sha) return null;
  if (installedCommit && installedCommit === sha) return null;
  const version = parseVersion(remoteVersion) ? String(remoteVersion) : String(currentVersion || '');
  if (!installedCommit && isNewer(currentVersion, version)) return null;
  const message = commit.commit && typeof commit.commit.message === 'string'
    ? commit.commit.message.split('\n')[0].slice(0, 200) : '';
  return {
    kind: 'source',
    version,
    size: Number.isFinite(commit.size) && commit.size > 0 ? commit.size : null,
    commit: sha,
    shortCommit: sha.slice(0, 7),
    name: 'v' + version + ' (' + sha.slice(0, 7) + ')',
    notes: message,
    pageUrl: commit.html_url || ('https://github.com/' + REPO + '/commit/' + sha)
  };
}

async function checkForSourceUpdate(currentVersion, installedCommit, fetchers) {
  const getJson = (fetchers && fetchers.fetchJson) || fetchJson;
  const getText = (fetchers && fetchers.fetchText) || fetchText;
  const commit = await getJson(COMMIT_API);
  let remoteVersion = null;
  if (commit && commit.sha) {
    try {
      const pkg = JSON.parse(await getText(RAW_BASE + commit.sha + '/package.json', 'text/plain'));
      remoteVersion = pkg && pkg.version;
    } catch (_) { remoteVersion = null; } // versi tidak terbaca: commit tetap penentu
  }
  const info = updateFromCommit(commit, remoteVersion, currentVersion, installedCommit);
  if (info && !info.size) {
    // Ukuran unduhan sumber untuk status "ada update n KB"; gagal baca
    // pohon repo tidak membatalkan deteksi update.
    try {
      const tree = await getJson(TREE_API + commit.sha + '?recursive=1');
      info.size = planSourceFiles(tree).totalBytes || null;
    } catch (_) { info.size = null; }
  }
  return info;
}

// Path file repo yang aman ditulis ke folder aplikasi.
function isSafeRepoPath(p) {
  if (typeof p !== 'string' || !p || p.length > 300) return false;
  if (p.startsWith('/') || p.includes('\\') || p.includes('\0')) return false;
  const parts = p.split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) return false;
  if (p === COMMIT_MARKER || p === FILES_MARKER) return false;
  return !PROTECTED_PREFIXES.some(prefix => p.startsWith(prefix));
}

// Pohon file repo (git/trees recursive) -> daftar file yang diunduh.
// Symlink/submodule dan path tidak aman dilewati, bukan diikuti.
function planSourceFiles(tree) {
  const entries = tree && Array.isArray(tree.tree) ? tree.tree : [];
  const files = [];
  let totalBytes = 0;
  for (const entry of entries) {
    if (!entry || entry.type !== 'blob') continue;
    if (entry.mode === '120000' || entry.mode === '160000') continue;
    if (!isSafeRepoPath(entry.path)) continue;
    if (!isWhitelistedPatchPath(entry.path)) continue;
    const size = Number.isFinite(entry.size) ? entry.size : 0;
    files.push({
      path: entry.path, size, executable: entry.mode === '100755',
      blobSha: typeof entry.sha === 'string' && /^[0-9a-f]{40}$/i.test(entry.sha)
        ? entry.sha.toLowerCase() : null
    });
    totalBytes += size;
  }
  if (!files.some(f => f.path === 'package.json') ||
      !files.some(f => f.path === 'src/main.js')) {
    throw new Error('isi repo tidak dikenal (package.json/src/main.js tidak ada), update dibatalkan');
  }
  if (files.length > MAX_SOURCE_FILES || totalBytes > MAX_SOURCE_BYTES) {
    throw new Error('isi repo terlalu besar untuk update langsung, update dibatalkan');
  }
  return { files, totalBytes };
}

function rawFileUrl(commit, repoPath) {
  return RAW_BASE + commit + '/' + repoPath.split('/').map(encodeURIComponent).join('/');
}

function readInstalledCommit(appDir) {
  try {
    const text = fs.readFileSync(path.join(appDir, COMMIT_MARKER), 'utf8').trim();
    return /^[0-9a-f]{7,64}$/i.test(text) ? text : null;
  } catch (_) { return null; }
}

function readInstalledFiles(appDir) {
  try {
    const list = JSON.parse(fs.readFileSync(path.join(appDir, FILES_MARKER), 'utf8'));
    return Array.isArray(list) ? list.filter(isSafeRepoPath) : [];
  } catch (_) { return []; }
}

function sha256File(filePath) {
  try { return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex'); }
  catch (_) { return null; }
}

// SHA blob git ("blob <ukuran>\0" + isi) untuk memverifikasi file
// hasil unduhan persis sama dengan pohon repo commit tujuan.
function gitBlobSha(buffer) {
  return crypto.createHash('sha1')
    .update('blob ' + buffer.length + '\0').update(buffer).digest('hex');
}
// Periksa file hasil unduhan sebelum menyentuh aplikasi terpasang:
// ukuran + SHA blob cocok, package.json valid + versi cocok bila
// diharapkan, semua src/*.js lulus pemeriksaan sintaks.
function verifyStaged(stagingDir, files, expectedVersion) {
  const pkg = JSON.parse(fs.readFileSync(path.join(stagingDir, 'package.json'), 'utf8'));
  if (!pkg || typeof pkg.version !== 'string') throw new Error('package.json hasil unduhan tidak valid');
  if (expectedVersion && pkg.version !== expectedVersion) {
    throw new Error('versi package hasil unduhan (' + pkg.version +
      ') tidak cocok dengan info update (' + expectedVersion + '), update dibatalkan');
  }
  for (const file of files) {
    const staged = path.join(stagingDir, file.path);
    const data = fs.readFileSync(staged);
    if (file.size && data.length !== file.size) {
      throw new Error('ukuran file update tidak cocok: ' + file.path + ', update dibatalkan');
    }
    if (file.blobSha && gitBlobSha(data) !== file.blobSha) {
      throw new Error('hash file update tidak cocok: ' + file.path + ', update dibatalkan');
    }
    if (/^src\/[^/]+\.js$/.test(file.path)) {
      // Hanya kompilasi, tidak dijalankan.
      new vm.Script(data.toString('utf8'), { filename: file.path });
    }
  }
  return pkg.version;
}

// Unduh semua file commit dari GitHub lalu timpa folder aplikasi.
// node_modules, data akun/sesi (di folder data terpisah), dan file
// pengguna lain di folder aplikasi tidak disentuh. File yang dulu
// hasil update tapi sudah dihapus di repo ikut dibersihkan.
// onProgress(percent) selama unduhan. -> {version, files, packageChanged}
async function applySourceUpdate(options) {
  const { appDir, commit, onProgress } = options;
  const getJson = options.fetchJson || fetchJson;
  const download = options.downloadFile || downloadFile;
  if (!appDir || !commit) throw new Error('folder aplikasi/commit update tidak diketahui');
  const tree = await getJson(TREE_API + commit + '?recursive=1');
  if (tree && tree.truncated) throw new Error('daftar file repo terpotong, update dibatalkan');
  const { files, totalBytes } = planSourceFiles(tree);
  const previousFiles = readInstalledFiles(appDir);
  const packageBefore = sha256File(path.join(appDir, 'package.json')) + ':' +
    sha256File(path.join(appDir, 'package-lock.json'));

  const stagingDir = fs.mkdtempSync(path.join(appDir, '.update-staging-'));
  try {
    let received = 0;
    for (const file of files) {
      const dest = path.join(stagingDir, file.path);
      await download(rawFileUrl(commit, file.path), dest,
        (fileReceived) => {
          if (onProgress) {
            onProgress(progressPercent(received + fileReceived, totalBytes) || 0);
          }
        }, file.size || null);
      received += file.size;
      if (onProgress) onProgress(progressPercent(received, totalBytes) || 0);
    }
    const version = verifyStaged(stagingDir, files, options.expectedVersion || null);

    // Semua file utuh dan valid: baru timpa aplikasi terpasang.
    // File lama dicadangkan dulu; bila penimpaan gagal di tengah,
    // rollback mengembalikan aplikasi lama utuh (update tidak mati
    // tanpa jalan pulang), data akun/sesi tidak disentuh.
    const backupDir = path.join(stagingDir, '.rollback');
    const touched = [];
    try {
      for (const file of files) {
        const dest = path.join(appDir, file.path);
        const backup = path.join(backupDir, file.path);
        const existed = fs.existsSync(dest);
        if (existed) {
          fs.mkdirSync(path.dirname(backup), { recursive: true });
          fs.copyFileSync(dest, backup);
        }
        touched.push({ path: file.path, existed });
        const src = path.join(stagingDir, file.path);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        const tmp = dest + '.update-tmp';
        fs.copyFileSync(src, tmp);
        if (file.executable) { try { fs.chmodSync(tmp, 0o755); } catch (_) { /* abaikan */ } }
        fs.renameSync(tmp, dest);
      }
      const newPaths = new Set(files.map(f => f.path));
      for (const oldPath of previousFiles) {
        if (!newPaths.has(oldPath) && isWhitelistedPatchPath(oldPath)) {
          const dest = path.join(appDir, oldPath);
          const backup = path.join(backupDir, oldPath);
          const existed = fs.existsSync(dest);
          if (existed) {
            fs.mkdirSync(path.dirname(backup), { recursive: true });
            fs.copyFileSync(dest, backup);
          }
          touched.push({ path: oldPath, existed });
          try { fs.rmSync(dest, { force: true }); } catch (_) { /* abaikan */ }
        }
      }
    } catch (err) {
      for (const entry of touched.reverse()) {
        const dest = path.join(appDir, entry.path);
        try {
          if (entry.existed) {
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.copyFileSync(path.join(backupDir, entry.path), dest);
          } else {
            fs.rmSync(dest, { force: true });
          }
        } catch (_) { /* rollback terbaik */ }
      }
      throw new Error('pemasangan update gagal dan sudah di-rollback ke ' +
        'versi lama: ' + err.message);
    }
    fs.writeFileSync(path.join(appDir, COMMIT_MARKER), commit + '\n');
    fs.writeFileSync(path.join(appDir, FILES_MARKER),
      JSON.stringify(files.map(f => f.path), null, 2) + '\n');
    const packageAfter = sha256File(path.join(appDir, 'package.json')) + ':' +
      sha256File(path.join(appDir, 'package-lock.json'));
    if (onProgress) onProgress(100);
    return { version, files: files.length, packageChanged: packageBefore !== packageAfter };
  } finally {
    fs.rmSync(stagingDir, { recursive: true, force: true });
  }
}

// Argumen untuk menjalankan ulang Electron dari folder aplikasi
// setelah update sumber, mempertahankan --no-sandbox (Crostini) dan
// argumen aplikasi yang semula diberikan.
function relaunchArgs(argv, appDir, hasNoSandbox) {
  const list = Array.isArray(argv) ? argv : [];
  const appIndex = list.findIndex((arg, i) => i > 0 &&
    (arg === appDir || arg === '.' || arg === './'));
  const extra = appIndex >= 0 ? list.slice(appIndex + 1) : [];
  const args = [];
  if (hasNoSandbox || list.includes('--no-sandbox')) args.push('--no-sandbox');
  args.push(appDir);
  return args.concat(extra.filter(arg => arg !== '--no-sandbox'));
}

module.exports = {
  REPO, BRANCH, RELEASES_API, RELEASES_PAGE, COMMIT_API, COMMIT_MARKER, FILES_MARKER,
  parseVersion, isNewer, pickAsset, updateFromRelease,
  checkForUpdate, safeFileName, progressPercent, installPlan, downloadFile, formatSize,
  fetchJson, fetchText, updateFromCommit, checkForSourceUpdate,
  isSafeRepoPath, isWhitelistedPatchPath, gitBlobSha, planSourceFiles, rawFileUrl,
  readInstalledCommit, readInstalledFiles, applySourceUpdate, relaunchArgs
};
