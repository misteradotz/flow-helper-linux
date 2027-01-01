#!/usr/bin/env bash
# Installer shortcut Flow Helper untuk Chromebook (Linux/Crostini).
# Jalankan dari folder aplikasi ini:  bash install.sh
#
# Yang dipasang hanya ikon + file .desktop + perintah pembuka, supaya
# Flow Helper muncul di Launcher folder Linux dan bisa disematkan
# ke rak. Node.js TIDAK dipasang ulang; script ini hanya memakai Node
# dan kebutuhan aplikasi (node_modules) yang sudah ada. Bila kebutuhan
# aplikasi belum ada, barulah "npm install" dijalankan sekali.
set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")" && pwd)"
BIN_DIR="$HOME/.local/bin"
DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}"
DESKTOP_DIR="$DATA_DIR/applications"
ICON_BASE="$DATA_DIR/icons/hicolor"

if [ ! -f "$APP_DIR/package.json" ] || [ ! -f "$APP_DIR/src/main.js" ]; then
  echo "Folder ini bukan folder aplikasi Flow Helper: $APP_DIR" >&2
  echo "Jalankan install.sh dari dalam folder flow-helper." >&2
  exit 1
fi

# Node.js tidak dipasang ulang. Bila belum ada sama sekali, beri tahu caranya.
if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "Node.js belum terpasang di Linux ini." >&2
  echo "Pasang sekali saja dengan:" >&2
  echo "  sudo apt update && sudo apt install -y nodejs npm" >&2
  echo "Lalu jalankan lagi:  bash install.sh" >&2
  exit 1
fi
echo "Node.js yang sudah ada dipakai: $(node --version) (tidak dipasang ulang)."

# Kebutuhan aplikasi (Electron) hanya dipasang bila belum ada.
if [ -x "$APP_DIR/node_modules/.bin/electron" ]; then
  echo "Kebutuhan aplikasi sudah ada, npm install dilewati."
else
  echo "=== Memasang kebutuhan aplikasi (npm install) ==="
  (cd "$APP_DIR" && npm install --no-audit --no-fund)
fi

mkdir -p "$BIN_DIR" "$DESKTOP_DIR"

# Ikon semua ukuran yang tersedia, nama tema "flow-helper-v2".
# Nama baru (v2) supaya cache ikon lama ChromeOS lepas: ikon desktop
# baru terdaftar sebagai entri baru, bukan menimpa ikon lama yang
# sudah di-cache per nama file .desktop.
echo "=== Memasang ikon ==="
for size in 16 32 64 128 192 256 512; do
  src="$APP_DIR/build/icons/${size}x${size}.png"
  if [ -f "$src" ]; then
    mkdir -p "$ICON_BASE/${size}x${size}/apps"
    cp "$src" "$ICON_BASE/${size}x${size}/apps/flow-helper-v2.png"
  fi
  # Hapus ikon nama lama supaya entri lama tidak tampil lagi.
  rm -f "$ICON_BASE/${size}x${size}/apps/flow-helper.png"
done
# Cadangan ikon besar bila folder build/icons tidak lengkap.
if [ ! -f "$ICON_BASE/512x512/apps/flow-helper-v2.png" ] && [ -f "$APP_DIR/build/icon.png" ]; then
  mkdir -p "$ICON_BASE/512x512/apps"
  cp "$APP_DIR/build/icon.png" "$ICON_BASE/512x512/apps/flow-helper-v2.png"
fi
# Salinan cadangan di pixmaps, dan hapus cadangan nama lama.
mkdir -p "$DATA_DIR/pixmaps"
if [ -f "$APP_DIR/build/icon.png" ]; then
  cp "$APP_DIR/build/icon.png" "$DATA_DIR/pixmaps/flow-helper-v2.png"
fi
rm -f "$DATA_DIR/pixmaps/flow-helper.png"
# Hapus entri desktop lama; entri v2 dibuat di bawah.
rm -f "$DESKTOP_DIR/flow-helper.desktop"

# Perintah pembuka: menjalankan Electron dari folder aplikasi ini.
# --no-sandbox diperlukan Electron di Linux Chromebook (Crostini) agar
# aplikasi bisa dibuka langsung dari ikon, bukan hanya dari Terminal.
APP_DIR_SQ=$(printf "%s" "$APP_DIR" | sed "s/'/'\\\\''/g")
cat > "$BIN_DIR/flow-helper" <<EOF
#!/usr/bin/env bash
APP_DIR='$APP_DIR_SQ'
cd "\$APP_DIR" || exit 1
exec "\$APP_DIR/node_modules/.bin/electron" --no-sandbox "\$APP_DIR" "\$@"
EOF
chmod +x "$BIN_DIR/flow-helper"

# File .desktop agar muncul di Launcher folder Linux Chromebook.
EXEC_DQ=$(printf "%s" "$BIN_DIR/flow-helper" | sed 's/\\/\\\\/g; s/"/\\"/g; s/\$/\\$/g; s/`/\\`/g')
cat > "$DESKTOP_DIR/flow-helper-v2.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Flow Helper
Comment=Banyak akun Google dalam satu aplikasi, sesi tiap akun terpisah
Exec="$EXEC_DQ"
Icon=flow-helper-v2
Terminal=false
Categories=Utility;Network;
Keywords=flow;gemini;prompt;akun;
StartupNotify=true
StartupWMClass=Flow Helper
EOF
chmod +x "$DESKTOP_DIR/flow-helper-v2.desktop"

# Segarkan cache menu/ikon bila alatnya ada; kegagalan di sini tidak fatal.
command -v update-desktop-database >/dev/null 2>&1 && \
  update-desktop-database "$DESKTOP_DIR" >/dev/null 2>&1 || true
command -v gtk-update-icon-cache >/dev/null 2>&1 && \
  gtk-update-icon-cache -f -t "$ICON_BASE" >/dev/null 2>&1 || true

echo
echo "=== Selesai ==="
echo "Flow Helper sekarang bisa dibuka langsung:"
echo "  Launcher > folder Linux > Flow Helper"
echo "Klik kanan ikonnya > Sematkan ke rak, supaya ada di rak Chromebook."
echo "Bisa juga dari Terminal Linux:  flow-helper"
echo "  (bila perintah tidak ditemukan, pakai: ~/.local/bin/flow-helper)"
echo
echo "Catatan: jangan pindah/hapus folder aplikasi ini ($APP_DIR),"
echo "karena shortcut menunjuk ke folder itu. Bila folder dipindah,"
echo "jalankan lagi bash install.sh dari folder barunya."
echo "Bila ikon belum muncul di Launcher, tunggu sebentar atau"
echo "matikan lalu nyalakan lagi Linux, kemudian cek folder Linux."
