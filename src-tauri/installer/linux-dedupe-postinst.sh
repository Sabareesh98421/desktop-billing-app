#!/bin/sh
# Post-install deduplication hook for Linux .deb / .rpm packages.
# Removes legacy/manual user-level duplicate launchers/wrappers while preserving SQLite data.
set -e

cleanup_user_home() {
  home_dir="$1"
  [ -d "$home_dir" ] || return 0
  rm -f \
    "$home_dir/.local/bin/desktop-billing" \
    "$home_dir/.local/bin/desktop-billing-app" \
    "$home_dir/.local/share/applications/desktop-billing.desktop" \
    "$home_dir/.local/share/applications/desktop-billing-app.desktop" \
    "$home_dir/.local/share/applications/com.billing.desktop.desktop" \
    "$home_dir/.local/share/icons/hicolor/scalable/apps/desktop-billing.svg" \
    "$home_dir/.local/share/icons/hicolor/256x256/apps/desktop-billing.png" \
    "$home_dir/.local/share/icons/hicolor/256x256/apps/desktop-billing-app.png" 2>/dev/null || true
  if [ -d "$home_dir/.local/lib/desktop-billing" ]; then
    rm -rf "$home_dir/.local/lib/desktop-billing" 2>/dev/null || true
  fi
}

if [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != "root" ]; then
  target_home="$(getent passwd "$SUDO_USER" 2>/dev/null | cut -d: -f6 || true)"
  [ -n "$target_home" ] && cleanup_user_home "$target_home"
fi

if [ -n "${HOME:-}" ] && [ "$HOME" != "/root" ]; then
  cleanup_user_home "$HOME"
fi

command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database /usr/share/applications 2>/dev/null || true
exit 0
