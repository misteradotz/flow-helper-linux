'use strict';
// Skrip yang dijalankan di dalam halaman Flow/Gemini (webview akun)
// untuk Antrean Otomatis: cari kotak prompt, tempel prompt, klik
// Generate sekali, pantau hasil, dan klik download hanya bila main
// process sudah memastikan kandidatnya jelas (tepat satu yang baru).
// Fungsi-fungsi di bawah berdiri sendiri (diserialkan ke halaman),
// jangan memakai variabel dari modul ini.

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
  function promptField() {
    const fields = Array.from(document.querySelectorAll(
      'textarea, [contenteditable="true"], input[type="text"]')).filter(visible);
    if (!fields.length) return null;
    const scored = fields.map(el => {
      const hint = ((el.getAttribute('placeholder') || '') + ' ' +
        (el.getAttribute('aria-label') || '')).toLowerCase();
      let score = el.getBoundingClientRect().width;
      if (/prompt|describe|jelaskan|tulis|what do you want|ingin/.test(hint)) score += 100000;
      if (el.tagName === 'TEXTAREA') score += 5000;
      return { el, score };
    }).sort((a, b) => b.score - a.score);
    return scored[0].el;
  }
  function buttons() {
    return Array.from(document.querySelectorAll('button, a[href], [role="button"]'))
      .filter(visible);
  }
  function generateButton() {
    const cands = buttons().filter(el => {
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
      const t = label(el).toLowerCase();
      if (/download|unduh|save|simpan/.test(t)) return false;
      return /^(generate|buat|create|run|kirim|send)$/.test(t) ||
        /\bgenerate\b/.test(t) || t === 'arrow_forward' || t === 'send';
    });
    return cands[0] || null;
  }
  function downloadCandidates() {
    return buttons().filter(el => {
      const t = label(el).toLowerCase();
      const href = String(el.getAttribute('href') || '');
      return el.hasAttribute('download') ||
        /\b(download|unduh)\b/.test(t) || t === 'download' || t === 'download_2' ||
        /\.(mp4|webm|mov|png|jpe?g)(\?|$)/i.test(href);
    }).map((el, i) => ({
      key: 'dl:' + i + ':' + label(el).toLowerCase(),
      index: i,
      label: label(el)
    }));
  }
  return { visible, label, promptField, buttons, generateButton, downloadCandidates };
}

function inspectPage() {
  const h = pageHelpers();
  const field = h.promptField();
  const text = String(document.body ? document.body.innerText : '').slice(0, 8000);
  const gen = h.generateButton();
  return {
    url: location.href,
    title: document.title,
    text,
    hasPrompt: !!field,
    promptValue: field ? String(field.value != null ? field.value : field.innerText || '') : '',
    generateReady: !!gen,
    generateLabel: gen ? h.label(gen) : null,
    generating: /generating|membuat video|processing|memproses|please wait|mohon tunggu/i.test(text) ||
      !!document.querySelector('[role="progressbar"]'),
    downloads: h.downloadCandidates(),
    mediaCount: document.querySelectorAll('video, img').length
  };
}

function pastePrompt(prompt) {
  const h = pageHelpers();
  const field = h.promptField();
  if (!field) return { ok: false, reason: 'Kotak prompt tidak ditemukan di halaman.' };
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
  const value = String(field.value != null ? field.value : field.innerText || '');
  return { ok: value.trim() === String(prompt).trim(), value: value.slice(0, 200) };
}

function clickGenerate() {
  const h = pageHelpers();
  const btn = h.generateButton();
  if (!btn) return { ok: false, reason: 'Tombol Generate tidak ditemukan/aktif.' };
  btn.click();
  return { ok: true, label: h.label(btn) };
}

function clickDownload(index) {
  const h = pageHelpers();
  const cands = h.downloadCandidates();
  const target = cands[index];
  if (!target) return { ok: false, reason: 'Kandidat download tidak ada lagi.' };
  const els = h.buttons().filter(el => {
    const t = h.label(el).toLowerCase();
    const href = String(el.getAttribute('href') || '');
    return el.hasAttribute('download') || /\b(download|unduh)\b/.test(t) ||
      t === 'download' || t === 'download_2' ||
      /\.(mp4|webm|mov|png|jpe?g)(\?|$)/i.test(href);
  });
  if (!els[index]) return { ok: false, reason: 'Tombol download tidak ditemukan.' };
  els[index].click();
  return { ok: true, label: target.label };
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
  clickDownloadScript: index => scriptFor(clickDownload, Number(index) || 0)
};
