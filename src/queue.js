'use strict';
// Panel Antrean Otomatis (Desktop v1.0.15): semua prompt ditulis dalam satu
// textarea, dipisah baris --- atau heading Scene. Prompt hanya runtime
// (tidak disimpan ke disk); yang tersimpan hanya state akun/folder/nama
// file berikutnya. Logika murni supaya bisa diuji node --test.
const { sortAccounts, accountCapacity, capacityReason } = require('./accounts');

const MAX_SCENES = 500;
const HEADING_RE = /^\s*(?:#{1,6}\s*)?scene\s+(\d+)\s*:?\s*(.*)$/i;
const SEPARATOR_RE = /^\s*---\s*$/;

// Teks semua prompt -> [{number, prompt}]. Pemisah: baris ---, heading
// "Scene 1", "Scene 1:", "## Scene 1" (teks sesudah heading pada baris
// yang sama ikut jadi awal prompt). Blok kosong dibuang. Nomor scene
// tanpa heading berurutan dari nomor awal; heading menentukan nomornya.
function parsePrompts(text, startNumber) {
  const start = Math.max(1, Math.floor(Number(startNumber)) || 1);
  const blocks = [];
  let current = null;
  let nextNumber = start;
  const flush = () => {
    if (current && current.lines.join('\n').trim()) {
      blocks.push({
        number: current.number,
        prompt: current.lines.join('\n').trim().slice(0, 8000)
      });
      nextNumber = current.number + 1;
    }
    current = null;
  };
  for (const line of String(text == null ? '' : text).split(/\r?\n/)) {
    if (SEPARATOR_RE.test(line)) { flush(); continue; }
    const heading = line.match(HEADING_RE);
    if (heading) {
      flush();
      current = { number: Math.max(1, Number(heading[1])), lines: [] };
      if (heading[2].trim()) current.lines.push(heading[2].trim());
      continue;
    }
    if (!current) current = { number: nextNumber, lines: [] };
    current.lines.push(line);
  }
  flush();
  return blocks.slice(0, MAX_SCENES);
}

// Akun siap antrean: dipilih, kapasitas > 0, dan tabnya sudah dibuka
// (New Project dibuat manual di tab itu sebelum jalan).
function readyAccounts(accounts, openTabIds) {
  const open = new Set(Array.isArray(openTabIds) ? openTabIds : []);
  return sortAccounts(accounts).filter(a =>
    a.queueSelected && accountCapacity(a) > 0 && open.has(a.id));
}
function selectedAccounts(accounts) {
  return sortAccounts(accounts).filter(a => a.queueSelected);
}

// Pratinjau panel: "n prompt • n akun siap • kapasitas n" plus kelebihan
// prompt yang tersisa bila kapasitas tidak cukup.
function previewQueue(text, accounts, openTabIds, startNumber) {
  const prompts = parsePrompts(text, startNumber);
  const ready = readyAccounts(accounts, openTabIds);
  const capacity = ready.reduce((sum, a) => sum + accountCapacity(a), 0);
  const excess = Math.max(0, prompts.length - capacity);
  let label = prompts.length + ' prompt • ' + ready.length +
    ' akun siap • kapasitas ' + capacity;
  if (excess > 0) label += ', ' + excess + ' kelebihan tersisa';
  return { prompts, ready, capacity, excess, label };
}

// Validasi tombol Mulai dengan pesan spesifik per penyebab.
function validateStart(text, accounts, openTabIds, startNumber) {
  const preview = previewQueue(text, accounts, openTabIds, startNumber);
  if (!preview.prompts.length) {
    return { ok: false, preview, reason: 'Belum ada prompt terdeteksi. Isi semua prompt dulu, pisahkan tiap scene dengan baris ---.' };
  }
  const selected = selectedAccounts(accounts);
  if (!selected.length) {
    return { ok: false, preview, reason: 'Belum ada akun yang dipilih. Centang Pilih antrean pada akun yang akan dipakai.' };
  }
  const open = new Set(Array.isArray(openTabIds) ? openTabIds : []);
  const selectedOpen = selected.filter(a => open.has(a.id));
  if (!selectedOpen.length) {
    return { ok: false, preview, reason: 'Tab akun antrean belum dibuka. Buka tab akun yang dipilih dan buat New Project manual dulu.' };
  }
  if (!preview.ready.length) {
    const reason = selectedOpen.map(capacityReason).filter(Boolean)[0] ||
      'Akun yang dipilih tidak punya kapasitas antrean.';
    return { ok: false, preview, reason };
  }
  return { ok: true, preview, reason: '' };
}

module.exports = {
  MAX_SCENES, parsePrompts, readyAccounts, selectedAccounts,
  previewQueue, validateStart
};
