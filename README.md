# Flow Helper — Linux (Electron)

Antrean prompt Flow/Gemini dengan banyak akun Google dalam satu aplikasi,
untuk Chromebook lewat Linux (Crostini), prinsip kerja sama seperti
Muse Multi Akun Linux. Created by [ClayFit](https://facebook.com/clayfit).

## Fitur

- **Sesi akun terpisah** — tiap akun Google punya sesi login sendiri
  (partition Electron persisten). Klik akun, Flow/Gemini akun itu langsung
  terbuka di dalam aplikasi; akun lain tetap terbuka di latar belakang.
  Login akun kedua tidak menendang akun pertama, tetap login setelah restart.
- **Flow / Gemini** — tombol ▶ Flow dan ✦ Gemini membuka halaman itu untuk
  akun aktif, dengan sesi akun tersebut.
- **Antrean prompt** (tab 📋) — judul/episode, scene, prompt, nama file
  hasil; tambah banyak sekaligus dipisahkan baris `---` (scene angka naik
  sendiri). Job berikutnya ditandai hijau.
- **Alur cepat** — Salin prompt → tempel di Flow/Gemini → Generate →
  download → Tandai selesai. Hitungan generate akun aktif bertambah.
- **Kredit habis** — tandai akun aktif kreditnya habis + tanggal reset,
  lalu ganti akun; Reset hitungan menolkan lagi.
- **Sidebar minimize** — tombol « menciutkan sidebar jadi ikon/avatar saja
  (72px), » melebarkan lagi; pilihan tersimpan.
- **Backup / Restore `.mmabak`** — semua akun + cookie sesi ke satu file
  terenkripsi password (scrypt + AES-256-GCM, skema sama dengan desktop,
  password minimal 8 karakter, tidak disimpan). Restore memasang cookie ke
  partition per akun lalu membuka Flow untuk verifikasi. Server Google bisa
  saja menolak sesi pindahan dan meminta login ulang.
- **Update seperti Scanly** — aplikasi mengecek versi baru di GitHub
  Releases repo `flow-helper-linux` saat dibuka; muncul banner, klik
  **Update**, installer diunduh di dalam aplikasi dengan progress bar,
  lalu **Restart** untuk memasang. Akun, sesi, dan antrean tetap aman,
  tidak perlu install ulang manual.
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
2. **+ Tambah akun Google** untuk akun berikutnya; klik akun untuk pindah.
3. Tab **📋 Antrean prompt**: isi judul/episode, scene, prompt, nama file
   hasil, lalu **Tambah ke antrean** (banyak prompt pisahkan `---`).
4. Job hijau = berikutnya. Klik **Salin prompt**, tempel di Flow/Gemini,
   Generate, download hasilnya, kembali klik **Tandai selesai**.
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

Menguji logika akun/partition, antrean prompt, backup/restore `.mmabak`
(data dummy), sidebar, update, dan installer shortcut.
