'use strict';
// Skrip yang dijalankan di halaman Flow/Gemini (webview akun) untuk
// Antrean Otomatis. Kotak prompt dan tombol Generate dinilai dengan skor;
// kandidat ber-blacklist dibuang, skor di bawah 90 atau ambigu ditolak
// proses utama (lihat chooseCandidate di auto.js). Generate diklik tepat
// sekali; fallback Enter sekali bila klik tidak terverifikasi. Fungsi di
// bawah berdiri sendiri karena diserialkan ke halaman.

function pageHelpers() {
  function visible(el) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const st = window.getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.display !== 'none' && st.visibility !== 'hidden';
  }
  function label(el) {
    return String(el.getAttribute('aria-label') || el.innerText || el.textContent || '')
      .replace(/\s+/g, ' ').trim().slice(0, 120);
  }
  function promptCandidates() {
    return Array.from(document.querySelectorAll(
      'textarea, [contenteditable="true"], input[type="text"]'))
      .filter(visible)
      .map((el, index) => {
        const hint = ((el.getAttribute('placeholder') || '') + ' ' +
          (el.getAttribute('aria-label') || '')).toLowerCase();
        let score = 0;
        let blacklisted = false;
        if (/search|telusuri|cari|email|password|kata sandi|login|masuk|nama file|file name/.test(hint)) blacklisted = true;
        if (el.disabled || el.readOnly) blacklisted = true;
        if (/prompt|describe|jelaskan|tulis|what do you want|ingin|buat video|create.*video|gemini|ask|tanya/.test(hint)) score += 60;
        if (el.tagName === 'TEXTAREA') score += 25;
        if (el.getAttribute('contenteditable') === 'true') score += 20;
        const r = el.getBoundingClientRect();
        if (r.width >= 300) score += 15;
        else if (r.width >= 180) score += 8;
        if (r.height >= 40) score += 10;
        return { index, score, blacklisted, hint: hint.slice(0, 80) };
      });
  }
  function promptField() {
    const fields = Array.from(document.querySelectorAll(
      'textarea, [contenteditable="true"], input[type="text"]')).filter(visible);
    const cands = promptCandidates()
      .filter(c => !c.blacklisted && c.score >= 90)
      .sort((a, b) => b.score - a.score);
    if (!cands.length) return null;
    if (cands.length > 1 && cands[0].score - cands[1].score < 10) return null;
    return fields[cands[0].index] || null;
  }
  function buttons() {
    return Array.from(document.querySelectorAll('button, a[href], [role="button"]'))
      .filter(visible);
  }
  function generateCandidates() {
    const field = promptField();
    const fr = field ? field.getBoundingClientRect() : null;
    let ancestors = [];
    if (field) {
      let node = field;
      for (let i = 0; i < 7 && node; i++) {
        node = node.parentElement;
        if (node) ancestors.push(node);
      }
    }
    return buttons().map((el, index) => {
      const t = label(el).toLowerCase();
      let score = 0;
      let blacklisted = false;
      if (/^(add|tambah|upload|unggah|attach|lampirkan|settings?|pengaturan|model|video|image|gambar|720p|1080p|480p|aspect|rasio|duration|durasi|mute|suara|download|unduh|more|menu|close|tutup|delete|hapus|edit|share|bagikan|like|dislike|play|pause|stop|berhenti|back|kembali|x1|x2|x3|x4)$/.test(t) ||
          /(upload|unggah|attach|lampirkan|settings|pengaturan|aspect ratio|rasio aspek|download|unduh|delete|hapus|sign out|keluar)/.test(t)) {
        blacklisted = true;
      }
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') blacklisted = true;
      if (/^(generate|create|buat|kirim|send|submit)( video| gambar| image)?$/.test(t)) score = 120;
      else if (/generate|create video|buat video|mulai buat|send message|kirim pesan/.test(t)) score = 100;
      else if (/^(arrow_forward|send|kirim)$/.test(t)) score = 95;
      else if (/\b(buat video|create video|run)\b/.test(t)) score = 90;
      // Tombol panah ikon di kanan bawah kotak prompt (Flow/Gemini):
      // posisi relatif kotak prompt ikut dinilai seperti desktop.
      if (fr && !blacklisted) {
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        if (ancestors.some(n => n.contains(el))) score += 35;
        if (cx >= fr.left + fr.width * 0.62) score += 35;
        if (cx >= fr.right - 90) score += 30;
        if (cy >= fr.top + fr.height * 0.35 && cy <= fr.bottom + 90) score += 30;
        if (cy >= fr.bottom - 70) score += 20;
        if (r.width >= 24 && r.width <= 72 && r.height >= 24 && r.height <= 72) score += 20;
        if (el.querySelector('svg')) score += 15;
        if (Math.abs(r.right - fr.right) > 180) score -= 35;
        if (cy < fr.top - 30 || cy > fr.bottom + 120) score -= 60;
        // Tanpa label generate sama sekali, posisi harus sangat jelas.
        if (!/generate|create|buat|kirim|send|submit|arrow_forward|run/.test(t) && score < 150) {
          score = Math.min(score, 89);
        }
      }
      return { index, score, blacklisted, label: label(el) };
    }).filter(c => c.score > 0 || c.blacklisted);
  }
  function generateButton() {
    const els = buttons();
    const cands = generateCandidates()
      .filter(c => !c.blacklisted && c.score >= 90)
      .sort((a, b) => b.score - a.score);
    if (!cands.length) return null;
    if (cands.length > 1 && cands[0].score - cands[1].score < 10) return null;
    return els[cands[0].index] || null;
  }
  function downloadElements() {
    return buttons().filter(el => {
      const t = label(el).toLowerCase();
      const href = String(el.getAttribute('href') || '');
      return el.hasAttribute('download') ||
        /\b(download|unduh)\b/.test(t) || t === 'download' || t === 'download_2' ||
        /\.(mp4|webm|mov|png|jpe?g)(\?|$)/i.test(href);
    });
  }
  function downloadCandidates() {
    return downloadElements().map((el, index) => {
      const href = String(el.getAttribute('href') || '');
      return {
        key: 'dl:' + label(el).toLowerCase() + '|' + href.slice(0, 160) + '|' + index,
        index,
        label: label(el)
      };
    });
  }
  function mediaKeys() {
    return Array.from(document.querySelectorAll('video')).map((el, i) =>
      'video:' + String(el.currentSrc || el.src || el.poster || i).slice(0, 200));
  }
  return {
    visible, label, promptCandidates, promptField, buttons,
    generateCandidates, generateButton, downloadElements,
    downloadCandidates, mediaKeys
  };
}

function inspectPage() {
  const h = pageHelpers();
  const field = h.promptField();
  const text = String(document.body ? document.body.innerText : '').slice(0, 8000);
  const promptCands = h.promptCandidates();
  const genCands = h.generateCandidates();
  const bestPrompt = promptCands.filter(c => !c.blacklisted)
    .sort((a, b) => b.score - a.score)[0] || null;
  const bestGen = genCands.filter(c => !c.blacklisted)
    .sort((a, b) => b.score - a.score)[0] || null;
  return {
    url: location.href,
    title: document.title,
    text,
    hasPrompt: !!field,
    promptScore: bestPrompt ? bestPrompt.score : 0,
    promptValue: field ? String(field.value != null ? field.value : field.innerText || '') : '',
    generateReady: !!h.generateButton(),
    generateScore: bestGen ? bestGen.score : 0,
    generateLabel: bestGen ? bestGen.label : null,
    generating: /generating|membuat video|processing|memproses|please wait|mohon tunggu/i.test(text) ||
      !!document.querySelector('[role="progressbar"]'),
    downloads: h.downloadCandidates(),
    mediaKeys: h.mediaKeys(),
    mediaCount: document.querySelectorAll('video, img').length
  };
}

function pastePrompt(prompt) {
  const h = pageHelpers();
  const field = h.promptField();
  if (!field) return { ok: false, reason: 'Kotak prompt tidak terbaca (skor di bawah 90 atau ambigu).' };
  field.focus();
  let ok = false;
  try {
    document.execCommand('selectAll', false, null);
    ok = document.execCommand('insertText', false, prompt);
  } catch (_) { ok = false; }
  if (!ok) {
    if (field.tagName === 'TEXTAREA' || field.tagName === 'INPUT') {
      const proto = field.tagName === 'TEXTAREA'
        ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(field, prompt);
    } else {
      field.innerText = prompt;
    }
    field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: prompt }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const normalize = s => String(s || '').replace(/\s+/g, ' ').trim();
  const value = String(field.value != null ? field.value : field.innerText || '');
  return {
    ok: normalize(value) === normalize(prompt),
    reason: normalize(value) === normalize(prompt) ? '' : 'Prompt tidak terverifikasi di kotak prompt.',
    value: value.slice(0, 200)
  };
}

function clickGenerate() {
  const h = pageHelpers();
  const btn = h.generateButton();
  if (!btn) return { ok: false, reason: 'Tombol Generate tidak terbaca (skor di bawah 90, ambigu, atau tidak aktif).' };
  btn.click();
  return { ok: true, label: h.label(btn) };
}

function pressEnter() {
  const h = pageHelpers();
  const field = h.promptField();
  if (!field) return { ok: false, reason: 'Kotak prompt tidak terbaca untuk fallback Enter.' };
  field.focus();
  for (const type of ['keydown', 'keypress', 'keyup']) {
    field.dispatchEvent(new KeyboardEvent(type, {
      key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true
    }));
  }
  return { ok: true };
}

function clickDownload(index) {
  const h = pageHelpers();
  const els = h.downloadElements();
  if (!els[index]) return { ok: false, reason: 'Tombol download hasil tidak ditemukan lagi.' };
  els[index].click();
  return { ok: true, label: h.label(els[index]) };
}


// Baseline media sebelum Generate: src video + jumlah tombol unduh,
// untuk mengenali hasil baru (bukan hasil lama di halaman).
function mediaBaseline() {
  const h = pageHelpers();
  const srcs = Array.from(document.querySelectorAll('video'))
    .map(v => v.currentSrc || v.src || '').filter(Boolean);
  const dlCount = h.downloadElements().length;
  return { srcs, dlCount };
}

// Chat baru Gemini per scene (satu scene satu chat, agar video tidak
// gabung/melanjutkan). Tombol tidak terbaca -> gagal jujur, tidak asal
// klik. Terverifikasi bila kotak prompt kosong tampil.
async function geminiNewChat() {
  const h = pageHelpers();
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const btns = h.buttons();
  const cand = btns.find(e => /^(new chat|chat baru|percakapan baru|new conversation)(\s|$)/i.test(h.label(e))) ||
    btns.find(e => /new chat|chat baru|percakapan baru/i.test(h.label(e)));
  if (!cand) return { ok: false, reason: 'Tombol chat baru Gemini tidak terbaca' };
  cand.click();
  for (let i = 0; i < 20; i++) {
    await wait(400);
    const fields = Array.from(document.querySelectorAll(
      'textarea, [contenteditable="true"], [role="textbox"]'))
      .filter(e => h.visible(e) && e.getBoundingClientRect().width > 40);
    const empty = fields.some(f =>
      !String(f.isContentEditable ? (f.innerText || f.textContent || '') : (f.value || '')).trim());
    const videos = Array.from(document.querySelectorAll('video'))
      .filter(v => { const r = v.getBoundingClientRect(); return r.width > 80 && r.height > 80; });
    if (fields.length && empty && !videos.length) return { ok: true };
    if (fields.length && empty && i > 6) return { ok: true, note: 'kotak prompt kosong di chat baru' };
  }
  return { ok: false, reason: 'Chat baru Gemini belum terverifikasi kosong' };
}

// Unduh hasil satu percobaan, langkah terbaca saja.
// Flow: kartu hasil -> titik tiga -> Download/Unduh -> 720p ->
// Ukuran asli (bila menu itu tampil; label ini masih perlu verifikasi
// situs asli). Gemini: tombol Download video (kanan atas / dekat
// hasil). probeOnly hanya memeriksa tanpa klik. Langkah tidak terbaca
// -> {manual:true, step, reason} supaya antrean berhenti aman menyebut
// langkah dan menunggu unduh manual, tidak memaksa berulang.
async function downloadResult(arg) {
  const baseline = (arg && arg.baseline) || { srcs: [], dlCount: 0 };
  const probeOnly = !!(arg && arg.probeOnly);
  const mode = arg && arg.mode === 'gemini' ? 'gemini' : 'flow';
  const h = pageHelpers();
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const lab = e => h.label(e).toLowerCase();
  const iconText = e => Array.from(e.querySelectorAll('svg,span,i,mat-icon'))
    .map(n => String(n.textContent || '') + ' ' +
      String((n.getAttribute && n.getAttribute('aria-label')) || '')).join(' ').toLowerCase();
  const videos = Array.from(document.querySelectorAll('video'))
    .map(v => ({ v, src: v.currentSrc || v.src || '', r: v.getBoundingClientRect() }))
    .filter(x => x.src && x.r.width > 80 && x.r.height > 80);
  const fresh = videos.filter(x => !baseline.srcs.includes(x.src));
  if (mode === 'gemini') {
    const target = fresh.length
      ? fresh.slice().sort((a, b) => b.r.top - a.r.top)[0] : null;
    if (!target) return { ok: false, ready: false, reason: 'hasil video Gemini belum tampil di chat' };
    try {
      target.v.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      target.v.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    } catch (_) { /* abaikan */ }
    await wait(500);
    const isDl = e => /^(download|unduh|file_download|download video|unduh video|download hasil|unduh hasil)$/.test(lab(e)) ||
      /download video|unduh video/.test(lab(e)) || /file_download/.test(iconText(e));
    let cands = h.buttons().filter(isDl);
    if (!cands.length) {
      return { ok: false, ready: true, manual: true, step: 'tombol Download video',
        reason: 'tombol Download video Gemini tidak terbaca' };
    }
    // Utamakan tombol Download video di kanan atas; selain itu yang
    // paling dekat ke video hasil terakhir.
    const tr = target.r;
    cands.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      const topRight = r => (r.top < 180 && r.left > window.innerWidth / 2) ? 0 : 1;
      return topRight(ra) - topRight(rb) ||
        Math.abs(ra.top - tr.bottom) - Math.abs(rb.top - tr.bottom);
    });
    if (probeOnly) return { ok: false, ready: true, canDownload: true };
    cands[0].scrollIntoView({ block: 'nearest' });
    cands[0].click();
    return { ok: true, method: 'tombol Download video Gemini' };
  }
  // Flow
  const isDl = e => /^(download|unduh|file_download)( video| hasil| file)?$/.test(lab(e));
  const isMore = e => /^(more|more options|more_vert|menu|opsi lainnya|lainnya|⋮|\.\.\.)$/.test(lab(e)) ||
    /more options|opsi lainnya/.test(lab(e)) || /more_vert/.test(iconText(e));
  const dlBtns = h.buttons().filter(isDl);
  if (!fresh.length && dlBtns.length <= (baseline.dlCount || 0)) {
    return { ok: false, ready: false, reason: 'hasil belum tampil' };
  }
  const target = fresh.slice()
    .sort((a, b) => (b.r.width * b.r.height) - (a.r.width * a.r.height))[0] || null;
  const nearBtns = pred => {
    if (!target) return [];
    let node = target.v;
    for (let i = 0; i < 7 && node; i++) {
      node = node.parentElement;
      if (node) {
        const c = Array.from(node.querySelectorAll('button,a,[role="button"]'))
          .filter(e => h.visible(e) && pred(e));
        if (c.length) return c;
      }
    }
    const tr = target.r;
    return h.buttons().filter(pred).filter(e => {
      const r = e.getBoundingClientRect();
      return Math.abs(r.left - tr.left) < tr.width + 120 &&
        r.top > tr.top - 80 && r.top < tr.bottom + 120;
    });
  };
  const dlNear = nearBtns(isDl);
  if (dlNear.length === 1) {
    if (probeOnly) return { ok: false, ready: true, canDownload: true };
    dlNear[0].click();
    return { ok: true, method: 'tombol unduh hasil' };
  }
  const moreNear = nearBtns(isMore);
  if (!moreNear.length) {
    return { ok: false, ready: true, manual: true, step: 'titik tiga kartu hasil',
      reason: 'tombol titik tiga di kartu video hasil tidak terbaca' };
  }
  if (probeOnly) return { ok: false, ready: true, canDownload: true };
  const r0 = moreNear[0].getBoundingClientRect();
  await wait(600);
  const r1 = moreNear[0].getBoundingClientRect();
  if (Math.abs(r0.left - r1.left) > 4 || Math.abs(r0.top - r1.top) > 4) {
    return { ok: false, ready: true, manual: true, step: 'titik tiga kartu hasil',
      reason: 'tombol titik tiga masih bergerak (kartu belum stabil)' };
  }
  moreNear[0].scrollIntoView({ block: 'nearest' });
  moreNear[0].click();
  const menuItem = pred => Array.from(document.querySelectorAll(
    '[role="menuitem"],[role="option"],button,a,li,[role="button"]'))
    .filter(e => h.visible(e) && pred(lab(e)));
  let dlItem = null;
  for (let i = 0; i < 10 && !dlItem; i++) {
    await wait(400);
    const c = menuItem(t => /^(download|unduh)( video| hasil| file)?$/.test(t) ||
      (/download|unduh/.test(t) && !/720|1080|480/.test(t)));
    if (c.length) dlItem = c[0];
  }
  if (!dlItem) {
    return { ok: false, ready: true, manual: true, step: 'menu Download',
      reason: 'menu titik tiga terbuka tetapi pilihan Download/Unduh tidak terbaca' };
  }
  dlItem.click();
  let q720 = null;
  let anyQuality = false;
  for (let i = 0; i < 10 && !q720; i++) {
    await wait(400);
    const c = menuItem(t => /720\s*p/.test(t));
    if (c.length) q720 = c[0];
    if (menuItem(t => /(480|720|1080)\s*p/.test(t)).length) anyQuality = true;
  }
  if (!q720) {
    if (anyQuality) {
      return { ok: false, ready: true, manual: true, step: 'resolusi 720p',
        reason: 'pilihan resolusi tampil tetapi 720p tidak terbaca' };
    }
    // Tidak ada submenu kualitas: klik Download tadi mungkin langsung
    // mengunduh; proses utama memverifikasi file tersimpan.
    return { ok: true, method: 'titik tiga → Download (tanpa submenu kualitas)' };
  }
  q720.click();
  // Langkah Ukuran asli bila menu itu tampil sesudah 720p. Bila tidak
  // tampil, unduhan 720p mungkin sudah jalan; verifikasi file di
  // proses utama yang menentukan, bukan tebakan di sini.
  let original = null;
  for (let i = 0; i < 6 && !original; i++) {
    await wait(400);
    const c = menuItem(t => /^(ukuran asli|original size|full size|ukuran penuh)/.test(t));
    if (c.length) original = c[0];
  }
  if (original) {
    original.click();
    return { ok: true, method: 'titik tiga → Download → 720p → Ukuran asli' };
  }
  return { ok: true, method: 'titik tiga → Download → 720p' };
}

function scriptFor(fn, arg) {
  const helpers = 'var pageHelpers = ' + pageHelpers.toString() + ';\n';
  return helpers + '(' + fn.toString() + ')(' +
    (arg === undefined ? '' : JSON.stringify(arg)) + ')';
}

module.exports = {
  inspectScript: () => scriptFor(inspectPage),
  pasteScript: prompt => scriptFor(pastePrompt, String(prompt || '')),
  clickGenerateScript: () => scriptFor(clickGenerate),
  pressEnterScript: () => scriptFor(pressEnter),
  clickDownloadScript: index => scriptFor(clickDownload, Number(index) || 0),
  mediaBaselineScript: () => scriptFor(mediaBaseline),
  geminiNewChatScript: () => scriptFor(geminiNewChat),
  downloadResultScript: arg => scriptFor(downloadResult, arg || {})
};
