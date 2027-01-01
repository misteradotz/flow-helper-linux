'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');

function makeFakeApp() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mma-install-'));
  const app = path.join(tmp, 'flow-helper');
  const home = path.join(tmp, 'home');
  fs.mkdirSync(path.join(app, 'src'), { recursive: true });
  fs.mkdirSync(path.join(app, 'build', 'icons'), { recursive: true });
  fs.mkdirSync(path.join(app, 'node_modules', '.bin'), { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'install.sh'), path.join(app, 'install.sh'));
  fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(app, 'package.json'));
  fs.writeFileSync(path.join(app, 'src', 'main.js'), '// stub\n');
  for (const size of [16, 32, 64, 128, 192, 256, 512]) {
    fs.copyFileSync(
      path.join(ROOT, 'build', 'icons', `${size}x${size}.png`),
      path.join(app, 'build', 'icons', `${size}x${size}.png`)
    );
  }
  fs.copyFileSync(path.join(ROOT, 'build', 'icon.png'), path.join(app, 'build', 'icon.png'));
  // Electron stub: cukup mencetak argumen, membuktikan wrapper memanggilnya.
  const electron = path.join(app, 'node_modules', '.bin', 'electron');
  fs.writeFileSync(electron, '#!/usr/bin/env bash\necho "ELECTRON-STUB $@"\n');
  fs.chmodSync(electron, 0o755);
  return { tmp, app, home };
}

function runInstall(app, home) {
  return execFileSync('bash', [path.join(app, 'install.sh')], {
    encoding: 'utf8',
    env: { ...process.env, HOME: home, XDG_DATA_HOME: '' },
  });
}

test('install.sh memasang ikon, .desktop, dan pembuka tanpa memasang Node ulang', () => {
  const script = fs.readFileSync(path.join(ROOT, 'install.sh'), 'utf8');
  assert.ok(!/apt(-get)?\s+install/.test(script.replace(/echo[^\n]*/g, '')),
    'install.sh tidak boleh memasang paket sistem/Node ulang');

  const { app, home } = makeFakeApp();
  // Tanam entri + ikon nama lama (cache ikon lama ChromeOS) di HOME:
  // installer harus menghapusnya supaya entri v2 tampil sebagai baru.
  const oldApps = path.join(home, '.local/share/applications');
  fs.mkdirSync(oldApps, { recursive: true });
  fs.writeFileSync(path.join(oldApps, 'flow-helper.desktop'), '[Desktop Entry]\nName=Flow Helper\nIcon=flow-helper\n');
  for (const size of [16, 32, 64, 128, 192, 256, 512]) {
    const dir = path.join(home, '.local/share/icons/hicolor', `${size}x${size}`, 'apps');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'flow-helper.png'), 'ikon-lama');
  }
  const pixmaps = path.join(home, '.local/share/pixmaps');
  fs.mkdirSync(pixmaps, { recursive: true });
  fs.writeFileSync(path.join(pixmaps, 'flow-helper.png'), 'ikon-lama');

  const out = runInstall(app, home);
  assert.match(out, /tidak dipasang ulang/);
  assert.match(out, /npm install dilewati/);
  assert.match(out, /Sematkan ke rak/);

  for (const size of [16, 32, 64, 128, 192, 256, 512]) {
    const icon = path.join(home, '.local/share/icons/hicolor', `${size}x${size}`, 'apps', 'flow-helper-v2.png');
    assert.ok(fs.existsSync(icon) && fs.statSync(icon).size > 0, `ikon v2 ${size} terpasang`);
    const oldIcon = path.join(home, '.local/share/icons/hicolor', `${size}x${size}`, 'apps', 'flow-helper.png');
    assert.ok(!fs.existsSync(oldIcon), `ikon lama ${size} terhapus`);
  }
  // Ikon 512 terpasang byte-nya sama persis dengan ikon desktop di build/.
  const installed512 = fs.readFileSync(
    path.join(home, '.local/share/icons/hicolor/512x512/apps/flow-helper-v2.png'));
  assert.ok(installed512.equals(fs.readFileSync(path.join(ROOT, 'build/icons/512x512.png'))),
    'ikon v2 512 sama persis dengan build/icons/512x512.png');
  assert.ok(fs.existsSync(path.join(pixmaps, 'flow-helper-v2.png')), 'cadangan pixmaps v2 terpasang');
  assert.ok(!fs.existsSync(path.join(pixmaps, 'flow-helper.png')), 'cadangan pixmaps lama terhapus');
  assert.ok(!fs.existsSync(path.join(oldApps, 'flow-helper.desktop')), 'entri desktop lama terhapus');

  const desktop = fs.readFileSync(
    path.join(home, '.local/share/applications/flow-helper-v2.desktop'), 'utf8');
  assert.match(desktop, /^Name=Flow Helper$/m);
  assert.match(desktop, /^Icon=flow-helper-v2$/m);
  assert.match(desktop, /^Terminal=false$/m);
  assert.ok(desktop.includes(`Exec="${path.join(home, '.local/bin/flow-helper')}"`),
    'Exec menunjuk pembuka di ~/.local/bin');

  const wrapper = path.join(home, '.local/bin/flow-helper');
  assert.ok(fs.statSync(wrapper).mode & 0o111, 'pembuka bisa dieksekusi');
  const run = execFileSync(wrapper, ['--uji'], { encoding: 'utf8', env: { ...process.env, HOME: home } });
  assert.ok(run.includes(`ELECTRON-STUB --no-sandbox ${app} --uji`),
    `wrapper menjalankan Electron dari folder aplikasi: ${run}`);

  // Idempoten: dijalankan lagi tidak error dan hasilnya sama.
  runInstall(app, home);
  assert.ok(fs.existsSync(wrapper));
});
