#!/usr/bin/env bash
# Canonical, idempotent Linux installer for Desktop Billing.
# Always removes legacy/duplicate installations before installing one canonical binary & launcher.
# User SQLite databases (data/billing.db and ~/.local/share/desktop-billing/billing.db) are NEVER deleted.
set -euo pipefail

APP_ID="desktop-billing-app"
APP_NAME="Desktop Billing"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
RELEASE_BIN="${1:-$REPO_ROOT/src-tauri/target/release/$APP_ID}"
ICON_128_SRC="$REPO_ROOT/src-tauri/icons/128x128.png"
ICON_256_SRC="$REPO_ROOT/src-tauri/icons/128x128@2x.png"
ICON_512_SRC="$REPO_ROOT/src-tauri/icons/icon.png"
ICON_SVG_SRC="$REPO_ROOT/src-tauri/icons/app-icon.svg"

BIN_DIR="${HOME}/.local/bin"
LIB_DIR="${HOME}/.local/lib"
APP_DIR="${HOME}/.local/share/applications"
ICON_128_DIR="${HOME}/.local/share/icons/hicolor/128x128/apps"
ICON_256_DIR="${HOME}/.local/share/icons/hicolor/256x256/apps"
ICON_512_DIR="${HOME}/.local/share/icons/hicolor/512x512/apps"
SVG_ICON_DIR="${HOME}/.local/share/icons/hicolor/scalable/apps"

if [[ ! -x "$RELEASE_BIN" ]]; then
  echo "Release binary not found at: $RELEASE_BIN" >&2
  echo "Build it first with: npx tauri build --no-bundle -- --offline --locked" >&2
  exit 1
fi

# 1. Stop any running instance cleanly
pkill -x "$APP_ID" 2>/dev/null || true
pkill -x "desktop-billing" 2>/dev/null || true

# 2. Remove ALL legacy / duplicate binaries, wrappers, libs, launchers, and icons
rm -f \
  "$BIN_DIR/desktop-billing" \
  "$BIN_DIR/desktop-billing-app" \
  "$APP_DIR/desktop-billing.desktop" \
  "$APP_DIR/desktop-billing-app.desktop" \
  "$APP_DIR/com.billing.desktop.desktop" \
  "$SVG_ICON_DIR/desktop-billing.svg" \
  "$SVG_ICON_DIR/desktop-billing-app.svg" \
  "$ICON_128_DIR/desktop-billing.png" \
  "$ICON_128_DIR/desktop-billing-app.png" \
  "$ICON_256_DIR/desktop-billing.png" \
  "$ICON_256_DIR/desktop-billing-app.png" \
  "$ICON_512_DIR/desktop-billing.png" \
  "$ICON_512_DIR/desktop-billing-app.png"

if [[ -d "$LIB_DIR/desktop-billing" ]]; then
  rm -rf "$LIB_DIR/desktop-billing"
fi

# 3. Install ONE canonical binary, crisp multi-size brand icons, and ONE desktop launcher
mkdir -p "$BIN_DIR" "$APP_DIR" "$ICON_128_DIR" "$ICON_256_DIR" "$ICON_512_DIR" "$SVG_ICON_DIR"
install -m 0755 "$RELEASE_BIN" "$BIN_DIR/$APP_ID"

[[ -f "$ICON_128_SRC" ]] && install -m 0644 "$ICON_128_SRC" "$ICON_128_DIR/$APP_ID.png"
[[ -f "$ICON_256_SRC" ]] && install -m 0644 "$ICON_256_SRC" "$ICON_256_DIR/$APP_ID.png"
[[ -f "$ICON_512_SRC" ]] && install -m 0644 "$ICON_512_SRC" "$ICON_512_DIR/$APP_ID.png"
[[ -f "$ICON_SVG_SRC" ]] && install -m 0644 "$ICON_SVG_SRC" "$SVG_ICON_DIR/$APP_ID.svg"

cat <<EOF > "$APP_DIR/$APP_ID.desktop"
[Desktop Entry]
Type=Application
Name=$APP_NAME
Comment=Offline-first Inventory, Billing Counter, Creditors, Debtors & Double-Entry Ledger
Exec=$BIN_DIR/$APP_ID
Path=$REPO_ROOT
Icon=$ICON_256_DIR/$APP_ID.png
Terminal=false
Categories=Office;Finance;
StartupWMClass=$APP_ID
EOF
chmod 0644 "$APP_DIR/$APP_ID.desktop"

# 4. Refresh desktop menu & icon caches
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APP_DIR" 2>/dev/null || true
command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -f -t "${HOME}/.local/share/icons/hicolor" 2>/dev/null || true

echo "Clean single installation complete:"
echo "  Binary:   $BIN_DIR/$APP_ID"
echo "  Launcher: $APP_DIR/$APP_ID.desktop"
echo "  Icons:    $ICON_256_DIR/$APP_ID.png (+ 128, 512, scalable SVG)"
