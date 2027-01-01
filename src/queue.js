'use strict';
// Antrean prompt Flow Helper (fitur versi Friday), logika murni tanpa
// Electron supaya bisa diuji. Alur: Salin prompt -> tempel di Flow/Gemini
// -> Generate -> download -> Tandai selesai; job berikutnya ditandai hijau.
const crypto = require('crypto');

const MAX_JOBS = 500;

function newId() {
  return crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex');
}

function cleanText(v, max) {
  return String(v == null ? '' : v).trim().slice(0, max);
}

function createJob(input) {
  const prompt = cleanText(input && input.prompt, 8000);
  if (!prompt) return null;
  return {
    id: newId(),
    title: cleanText(input.title, 120),
    scene: cleanText(input.scene, 60),
    prompt,
    fileName: cleanText(input.fileName, 160),
    done: false,
    doneBy: null,
    autoStatus: null, // menunggu|berjalan|sukses|perlu-bantuan|gagal
    resultPath: null,
    createdAt: new Date().toISOString(),
    doneAt: null
  };
}

// Tambah banyak sekaligus: pisahkan tiap prompt dengan baris "---".
// Judul/scene/nama file yang diisi berlaku untuk semua potongan;
// scene berupa angka naik sendiri (1, 2, 3, ...) supaya urut.
function createJobs(input) {
  const raw = String((input && input.prompt) || '');
  const parts = raw.split(/^\s*---\s*$/m).map(s => s.trim()).filter(Boolean);
  const sceneNum = /^\d+$/.test(cleanText(input && input.scene, 60))
    ? Number(cleanText(input.scene, 60)) : null;
  const jobs = [];
  parts.forEach((prompt, i) => {
    const job = createJob({
      title: input.title,
      scene: sceneNum !== null && parts.length > 1 ? String(sceneNum + i) : input.scene,
      prompt,
      fileName: input.fileName
    });
    if (job) jobs.push(job);
  });
  return jobs;
}

function sanitizeQueue(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || out.length >= MAX_JOBS) continue;
    const id = String(item.id || '').replace(/[^a-zA-Z0-9-]/g, '');
    const prompt = cleanText(item.prompt, 8000);
    if (!id || seen.has(id) || !prompt) continue;
    seen.add(id);
    out.push({
      id,
      title: cleanText(item.title, 120),
      scene: cleanText(item.scene, 60),
      prompt,
      fileName: cleanText(item.fileName, 160),
      done: item.done === true,
      doneBy: typeof item.doneBy === 'string' ? item.doneBy.slice(0, 80) : null,
      autoStatus: ['menunggu','berjalan','sukses','perlu-bantuan','gagal'].includes(item.autoStatus) ? item.autoStatus : null,
      resultPath: typeof item.resultPath === 'string' ? item.resultPath.slice(0, 500) : null,
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
      doneAt: typeof item.doneAt === 'string' ? item.doneAt : null
    });
  }
  return out;
}

// Job berikutnya yang belum selesai (ditandai hijau di UI).
function nextJob(queue) {
  return (Array.isArray(queue) ? queue : []).find(j => !j.done) || null;
}

function markDone(queue, id, accountName) {
  const job = (Array.isArray(queue) ? queue : []).find(j => j.id === id);
  if (!job || job.done) return null;
  job.done = true;
  job.doneBy = accountName || null;
  job.doneAt = new Date().toISOString();
  return job;
}

function reopenJob(queue, id) {
  const job = (Array.isArray(queue) ? queue : []).find(j => j.id === id);
  if (!job || !job.done) return null;
  job.done = false;
  job.doneBy = null;
  job.doneAt = null;
  job.autoStatus = null;
  job.resultPath = null;
  return job;
}

module.exports = { MAX_JOBS, createJob, createJobs, sanitizeQueue, nextJob, markDone, reopenJob };
