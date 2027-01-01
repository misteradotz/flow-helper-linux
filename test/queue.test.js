'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createJob, createJobs, sanitizeQueue, nextJob, markDone, reopenJob } = require('../src/queue');

test('tambah satu prompt dengan judul/scene/nama file', () => {
  const jobs = createJobs({ title: 'Episode 1', scene: '1', prompt: 'kucing terbang', fileName: 'ep1.mp4' });
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].title, 'Episode 1');
  assert.equal(jobs[0].scene, '1');
  assert.equal(jobs[0].fileName, 'ep1.mp4');
  assert.equal(jobs[0].done, false);
});

test('tambah banyak sekaligus dipisah ---, scene angka naik sendiri', () => {
  const jobs = createJobs({ title: 'Ep', scene: '3', prompt: 'satu\n---\ndua\n---\n\ntiga' });
  assert.deepEqual(jobs.map(j => j.prompt), ['satu', 'dua', 'tiga']);
  assert.deepEqual(jobs.map(j => j.scene), ['3', '4', '5']);
});

test('prompt kosong tidak jadi job', () => {
  assert.equal(createJob({ prompt: '   ' }), null);
  assert.deepEqual(createJobs({ prompt: '---\n---' }), []);
});

test('job berikutnya = belum selesai pertama; tandai selesai + buka lagi', () => {
  const q = createJobs({ prompt: 'a\n---\nb' });
  assert.equal(nextJob(q).prompt, 'a');
  const done = markDone(q, q[0].id, 'Akun 1');
  assert.equal(done.doneBy, 'Akun 1');
  assert.ok(done.doneAt);
  assert.equal(nextJob(q).prompt, 'b');
  assert.equal(markDone(q, q[0].id, 'Akun 1'), null); // sudah selesai
  reopenJob(q, q[0].id);
  assert.equal(nextJob(q).prompt, 'a');
});

test('sanitizeQueue membuang data rusak dan id ganda', () => {
  const good = createJob({ prompt: 'ok' });
  const q = sanitizeQueue([good, good, { id: 'x' }, null, 'rusak']);
  assert.equal(q.length, 1);
  assert.equal(q[0].prompt, 'ok');
  assert.deepEqual(sanitizeQueue('bukan array'), []);
});
