# Flow Helper — Linux (Electron)

Antrean prompt Flow/Gemini dengan banyak akun Google dalam satu aplikasi,
untuk Chromebook lewat Linux (Crostini). Tampilan dan fitur disamakan
dengan Flow Helper Desktop v1.0.15. Created by [ClayFit](https://facebook.com/clayfit).

## Fitur

- **Tab per akun/profil** — tiap akun yang dibuka jadi satu tab di bar tab
  (× menutup tab saja; akun dan sesi tetap tersimpan), dengan webview
  partition Electron persisten sendiri. Login akun kedua tidak menendang
  akun pertama, tetap login setelah restart/update; folder data dipaku
  dan cookie sesi dibuat persisten supaya tidak reset.
- **Ribbon Akun / Sesi / Bantuan** — tambah/nama/hapus akun + Flow/Gemini,
  backup/restore/kredit, beranda/muat ulang/browser/update.
- **Panel Antrean Otomatis (modal)** — tombol 🤖 di ribbon. Aplikasi
  membuka tab tiap akun, menempel prompt, mengklik Generate sekali,
  menunggu hasil, lalu download otomatis sekali hanya bila tombol hasil
  jelas (tepat satu yang baru); hasil disimpan ke folder hasil pilihan
  dengan nama scene. Maks 2 sukses per akun per jalan, jeda 10 detik
  antar job. Kredit habis terdeteksi → pindah akun; login/captcha/
  download tidak jelas → berhenti minta bantuan (Pause/Stop/Reset
  tersedia, log tampil di panel).
- **Flow / Gemini** — tombol ▶ Flow dan ✦ Gemini membuka halaman itu untuk
  akun aktif, dengan sesi akun tersebut.
- **Antrean prompt** (di panel Antrean Otomatis) — judul/episode, scene, prompt, nama file
  hasil; tambah banyak sekaligus dipisahkan baris `---` (scene angka naik
  sendiri). Job berikutnya ditandai hijau.
- **Alur cepat** — Salin prompt → tempel di Flow/Gemini → Generate →
  download → Tandai selesai. Hitungan generate akun aktif bertambah.
- **Kredit habis** — tandai akun aktif kreditnya habis + tanggal reset,
  lalu ganti akun; Reset hitungan menolkan lagi.
- **Sidebar 270px minimize** — tombol « menciutkan sidebar 270px jadi
  ikon/avatar saja (72px), » melebarkan lagi; pilihan tersimpan.
- **Backup / Restore `.mmabak`** — semua akun + cookie sesi ke satu file
  terenkripsi password (scrypt + AES-256-GCM, skema sama dengan desktop,
  password minimal 8 karakter, tidak disimpan). Restore memasang cookie ke
  partition per akun lalu membuka Flow untuk verifikasi. Server Google bisa
  saja menolak sesi pindahan dan meminta login ulang.
- **Update seperti Scanly, cukup klik tombol** — terpasang dari folder
  di Chromebook: aplikasi mengecek commit terbaru branch `main` repo
  `flow-helper-linux` saat dibuka (perubahan kode terdeteksi walau
  nomor versi sama, tanpa menunggu rilis). Muncul banner, klik
  **Update Sekarang**: file terbaru diunduh langsung dari GitHub dengan
  progress bar, dipasang sendiri termasuk menyegarkan ikon/shortcut,
  lalu klik **Restart Sekarang**. Tanpa `git pull` / `install.sh`
  manual. Akun, sesi, dan antrean tetap aman. Terpasang sebagai paket
  AppImage/.deb: update lewat GitHub Releases seperti sebelumnya.
- Tambah / ganti nama / hapus akun (hapus ikut menghapus data login akun
  itu dari perangkat). Tidak menyimpan password; nama akun, antrean, dan
  pengaturan tersimpan lokal di folder data aplikasi.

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

1. Buka aplikasi, akun pertama ("Akun 1") langsung tampil membuka Flow.
   Login Google seperti biasa.
2. **＋ Tambah** di ribbon Akun untuk akun berikutnya; klik akun/tab
   untuk pindah, × pada tab untuk menutup tabnya saja.
3. **🤖 Antrean Otomatis**: pilih folder hasil, isi judul/episode, scene,
   prompt, nama file hasil, lalu **Tambah ke antrean** (banyak prompt
   pisahkan `---`), kemudian **▶ Mulai**. Pantau log; bila panel meminta
   bantuan (login/captcha/download tidak jelas), klik **Lihat halaman**,
   tangani di tab akun itu, buka panel lagi lalu Lanjut/Tandai selesai.
4. Alur manual tetap bisa: job hijau = berikutnya, klik **Salin prompt**,
   tempel di Flow/Gemini, Generate, download, klik **Tandai selesai**.
5. Kredit habis: klik **⛔ Kredit habis**, isi tanggal reset, ganti akun.
6. **⤓ Backup** menyimpan semua akun + sesi ke `.mmabak`;
   **⤒ Restore** memulihkannya (akun id sama ditimpa, akun lain aman).

## Build installer Linux (AppImage + deb)

Tag `v*` di GitHub menjalankan workflow `.github/workflows/build-linux.yml`:
uji logika, bangun AppImage + deb, terbitkan ke GitHub Releases — rilis
itulah yang dicek auto-update. Lokal: `npm run dist:linux`.

## Uji

```bash
npm test
```

Menguji logika akun/partition, tab, antrean prompt + antrean otomatis
(maks 2/akun, jeda 10 detik, deteksi kredit/login/captcha, download
jelas, nama scene), backup/restore `.mmabak` (data dummy), sesi
persisten, sidebar/layout, update, dan installer shortcut.

