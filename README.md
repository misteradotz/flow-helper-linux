# Flow Helper — Linux (Electron)

Antrean prompt Flow/Gemini dengan banyak akun Google dalam satu aplikasi,
untuk Chromebook lewat Linux (Crostini). Fitur disamakan dengan Flow Helper Desktop terbaru
(snapshot source 2 Januari 2027; versi Linux tetap 1.0.15),
dengan tampilan toolbar ringkas tanpa scroll yang nyaman di Chromebook. Created by [ClayFit](https://facebook.com/clayfit).

## Fitur

- **Satu toolbar ringkas tanpa scroll** — label pendek Akun, Berikutnya,
  Flow/Gemini, Otomatis, Reset, Folder, Backup, Restore, Bantuan, dan
  **Update** selalu terlihat (nama penuh di tooltip, tidak disembunyikan
  tab menu). Jendela sempit (≤1080px) tombol jadi ikon saja.
- **Sidebar akun 280px** — kartu akun urut Pro Flow, Pro Gemini, lalu
  Free (abjad angka). Tiap kartu: nama, mode • Pro/Free, email (terbaca
  otomatis dari sesi login Flow/Gemini tiap akun, termasuk akun yang
  tabnya belum dibuka),
  terpakai/batas, centang Kredit habis, centang Pilih antrean, Edit,
  Hapus. Minimize jadi rail avatar 60px dengan tombol ◀/▶ atau
  Ctrl/Cmd+B (satu-satunya shortcut); pilihan tersimpan.
- **Tab per akun + multi-tab Gemini** — urutan tab dipulihkan
  (`openTabs`/`activeTabId`), webview tab lain tetap hidup tersembunyi,
  × menutup tab saja (profil dan sesi tetap tersimpan). Akun Gemini
  bisa dibuka lebih dari 1 tab lewat tombol **+ Tab** (akun sama, sesi
  sama, nomor urut di tab). Tab terakhir dan tab yang sedang dipakai
  antrean tidak bisa ditutup. Tiap akun punya partition sesi persisten
  sendiri (`persist:flow-<id>`, folder data lama dipertahankan), jadi
  login akun kedua tidak menendang akun pertama.
- **Dialog akun** — nama, mode Flow/Gemini, email profil (boleh kosong,
  terisi otomatis setelah login), batas generate per akun
  (0 = tanpa batas), **batas scene antrean per akun** (default Gemini 5,
  Flow 2, bisa diatur 1–99), Akun Pro, tanggal & jam reset kredit.
  Edit punya centang Reset hitungan terpakai ke 0 dan Aktifkan lagi
  untuk akun nonaktif. Hapus hanya menghapus kartu dari daftar.
- **Panel Antrean Otomatis** — semua prompt dalam satu textarea, dipisah
  baris `---`, heading `Scene 1` / `Scene 2:` / `## Scene 3`, atau baris
  kosong; awalan nama file `scene-`, nomor scene awal, akun yang
  dipakai, folder hasil, pratinjau prompt terdeteksi/akun antrean
  siap/kapasitas scene, progres, daftar scene dengan **📋 Salin prompt**
  per scene. Buat New Project manual dulu di tab tiap akun. Akun
  menyelesaikan jatah scene-nya dulu sebelum pindah akun, jeda
  antar-generate **3 detik**, scene lanjut setelah file terverifikasi
  tersimpan. Gemini: tiap scene chat baru terpisah.
- **Otomatisasi aman** — periksa halaman siap maks 10 detik; login,
  captcha, kredit habis, atau prompt tidak terbaca berhenti dengan
  alasan persis. Kotak prompt/tombol Generate dinilai skor dengan
  blacklist dan ambang 90, ambigu ditolak, Generate diklik sekali
  (fallback Enter sekali), terpakai naik setelah Generate terverifikasi.
  Tunggu hasil maks 10 menit (cek 3 detik). Unduh otomatis sekali:
  Flow lewat titik tiga kartu hasil → Download → 720p → Ukuran asli,
  Gemini lewat tombol Download video; langkah tidak terbaca berhenti
  aman menyebut langkahnya dan menunggu unduh manual. Kartu aktivitas
  tidak biasa: antrean berhenti total tanpa retry — pilihan Refresh
  tab akun ini, Coba lagi scene ini, Skip akun ini, atau centang akun
  cadangan di tengah antrean (kapasitas dihitung ulang, lanjut dari
  scene gagal). Hasil diganti nama `scene-n` (ekstensi asli, maks 120,
  suffix `-2`/`-3`) dan diverifikasi ada di folder hasil.
- **Bar status** — akun aktif, nama file berikutnya (ekstensi otomatis),
  status unduhan/antrean, progres, ▶ Otomatis, ⏸ Pause/▶ Lanjut,
  ■ Stop, 📂 Buka folder.
- **Backup / Restore `.mmabak`** — semua akun (termasuk mode, email,
  batas, batas scene, Pro, status antrean) + cookie sesi ke satu file terenkripsi
  password (scrypt + AES-256-GCM, minimal 8 karakter, tidak disimpan),
  nama bawaan `flow-helper-session-backup-YYYY-MM-DD.mmabak`. Restore
  menerima `.mmabak`/`.mbackup`, akun id sama diperbarui dan webview-nya
  dimuat ulang. File ini seperti kunci akun.
- **Update cukup klik** — klik **⟳ Update** di toolbar kanan;
  bila ada update, tampil ukurannya dan tombol **Pasang update**. Terpasang dari folder
  di Chromebook: patch kecil whitelist file aplikasi dari branch `main`
  repo `flow-helper-linux` diunduh, ukuran/hash/versi diverifikasi,
  dipasang dengan rollback bila gagal, lalu dialog **Update terpasang** →
  Restart sekarang/Nanti. Terpasang sebagai AppImage/.deb: update lewat
  GitHub Releases. Akun, sesi, dan data tidak hilang. Tanpa notifikasi
  atau suara OS.

## Pasang di Chromebook (sekali install, seperti Scanly)

Syarat: Linux (Crostini) aktif dan Node.js sudah terpasang sekali
(`sudo apt update && sudo apt install -y nodejs npm` bila belum).

```bash
cd ~/flow-helper-linux
bash install.sh
```

Lalu buka **Launcher → folder Linux → Flow Helper**, klik kanan →
**Sematkan ke rak**. Sesudah itu aplikasi dibuka langsung dari ikon/rak
tanpa Terminal dan tanpa install Node lagi. Folder aplikasi jangan
dipindah/dihapus karena shortcut menunjuk ke sana; bila dipindah,
jalankan lagi `bash install.sh` dari folder barunya. Bila ikon belum
muncul, tunggu sebentar atau matikan-nyalakan Linux.

Jalankan manual dari folder sumber juga bisa: `npm install` lalu `npm start`.

## Cara pakai

1. Buka aplikasi, **Akun 1** (Flow) langsung tampil. Login Google.
2. Toolbar **＋ Tambah akun** untuk akun berikutnya; klik kartu/tab
   untuk pindah, × pada tab untuk menutup tabnya saja.
3. Di tab tiap akun buat **New Project** manual dan atur mode, model,
   aspect, duration. Centang **Pilih antrean** pada akun yang dipakai.
4. **▶ Generate otomatis**: tulis semua prompt dipisah `---`, atur
   awalan nama file, nomor scene awal, dan folder hasil, lalu **▶ Mulai**.
5. Pantau progres di panel/bar status. Pause menjeda, Stop berhenti
   aman, tutup panel tidak menghentikan antrean. Bila diminta unduh
   manual, download hasil yang benar dari tab akun itu.
6. Kredit habis: centang **Kredit habis** di kartu (atau terdeteksi
   otomatis). **↺ Reset / Aktifkan Semua** mengaktifkan semua lagi.
7. Toolbar **💾 Backup Sesi** berkala; **↩ Restore .mmabak** untuk
   memulihkan akun + sesi.

## Build installer Linux (AppImage + deb)

Tag `v*` di GitHub menjalankan workflow `.github/workflows/build-linux.yml`:
uji logika, bangun AppImage + deb, terbitkan ke GitHub Releases — rilis
itulah yang dicek auto-update. Lokal: `npm run dist:linux`.

## Uji

```bash
npm test
```

Menguji akun/urutan/kapasitas/reset, parser + pratinjau antrean,
otomatisasi (skor, probe download, nama scene, jeda), tab, layout
sidebar/panel, backup/restore `.mmabak` (data dummy), sesi persisten,
update, installer shortcut, dan toolbar/dialog/bounds webview, dan klik tombol utama renderer.


## Cara update

Normalnya cukup dari aplikasi:

1. Klik **⟳ Update** di toolbar kanan atas.
2. Bila muncul **Pasang update**, klik tombol itu dan tunggu
   progress selesai.
3. Klik **Restart sekarang**. Akun dan sesi login tidak hilang.

Bila versi lama tombolnya tidak bisa diklik sama sekali, ambil perbaikan
sekali lewat Terminal, sesudah itu update berikutnya cukup klik tombol:

```bash
cd ~/flow-helper-linux
git pull
bash install.sh
```

Bila folder itu bukan repo git (`fatal: not a git repository`), clone
ulang ke folder yang sama setelah memindahkan folder lama:

```bash
cd ~
mv ~/flow-helper-linux ~/flow-helper-linux-lama
git clone https://github.com/misteradotz/flow-helper-linux.git ~/flow-helper-linux
cd ~/flow-helper-linux
bash install.sh
```
