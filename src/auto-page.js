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
    return buttons().map((el, index) => {
      const t = label(el).toLowerCase();
      let score = 0;
      let blacklisted = false;
      if (/download|unduh|delete|hapus|cancel|batal|close|tutup|login|sign in|masuk|save|simpan|share|bagikan|settings|pengaturan/.test(t)) blacklisted = true;
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') blacklisted = true;
      if (/^(generate|buat|create)$/.test(t)) score = 110;
      else if (/\bgenerate\b/.test(t)) score = 100;
      else if (/^(arrow_forward|send|kirim)$/.test(t)) score = 95;
      else if (/\b(buat video|create video|run)\b/.test(t)) score = 90;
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
  clickDownloadScript: index => scriptFor(clickDownload, Number(index) || 0)
};
