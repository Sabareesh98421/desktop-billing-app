#!/usr/bin/env bash
# Desktop Billing — Installer Local AI (Ollama) Setup & Hardware Check (Linux / macOS)
# Multitasking-aware: reserves >= 60% of system RAM (minimum 4 GB) for OS & other apps.
set -euo pipefail

CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/desktop-billing"
CONFIG_FILE="$CONFIG_DIR/ai-install.json"
mkdir -p "$CONFIG_DIR"

write_state() {
  local enabled="$1"
  local choice="$2"
  local model="$3"
  printf '{"aiEnabled":%s,"aiInstallChoice":"%s","aiModel":"%s"}\n' "$enabled" "$choice" "$model" > "$CONFIG_FILE"
}

detect_ram_mb() {
  if [[ -r /proc/meminfo ]]; then
    awk '/^MemTotal:/ { printf "%d", $2 / 1024 }' /proc/meminfo
  elif command -v sysctl >/dev/null 2>&1; then
    local bytes
    bytes=$(sysctl -n hw.memsize 2>/dev/null || echo 0)
    echo $(( ${bytes:-0} / 1024 / 1024 ))
  else
    echo 0
  fi
}

detect_free_disk_mb() {
  df -Pm "$HOME" 2>/dev/null | awk 'NR==2 { print $4 }' || echo 0
}

detect_cpu_cores() {
  if command -v nproc >/dev/null 2>&1; then
    nproc
  elif command -v sysctl >/dev/null 2>&1; then
    sysctl -n hw.ncpu 2>/dev/null || echo 1
  else
    echo 1
  fi
}

echo "============================================================"
echo "  Desktop Billing — Optional Local AI Assistant Setup"
echo "============================================================"
echo "Local AI runs privately on your computer via Ollama (no cloud fees)."
echo "You can turn it ON or OFF anytime later in Settings -> General."
echo ""
read -r -p "Do you want Local AI help enabled on this computer? [y/N]: " WANT_AI

case "${WANT_AI:-}" in
  [yY]|[yY][eE][sS]) ;;
  *)
    write_state "false" "disabled" ""
    echo ""
    echo "Local AI is turned OFF. Your billing app will run with minimal RAM."
    echo "Tip: You can enable Local AI anytime in Settings -> General."
    exit 0
    ;;
esac

if ! command -v ollama >/dev/null 2>&1; then
  write_state "false" "enabled" ""
  echo ""
  echo "Ollama is not installed on this computer."
  echo "Please install Ollama first from: https://ollama.com/download"
  echo "  Linux quick install: curl -fsSL https://ollama.com/install.sh | sh"
  echo "After installing Ollama, re-run this script or enable AI in Settings -> General."
  exit 0
fi

TOTAL_RAM_MB=$(detect_ram_mb)
TOTAL_RAM_MB="${TOTAL_RAM_MB:-0}"
FREE_DISK_MB=$(detect_free_disk_mb)
FREE_DISK_MB="${FREE_DISK_MB:-0}"
CPU_CORES=$(detect_cpu_cores)
CPU_CORES="${CPU_CORES:-1}"

SIXTY_PCT=$(( (TOTAL_RAM_MB * 60 + 99) / 100 ))
HEADROOM_MB=$(( SIXTY_PCT > 4096 ? SIXTY_PCT : 4096 ))
SAFE_AI_MB=$(( TOTAL_RAM_MB > HEADROOM_MB ? TOTAL_RAM_MB - HEADROOM_MB : 0 ))

echo ""
echo "Detected System Specs:"
echo "  Total RAM              : ${TOTAL_RAM_MB} MB"
echo "  Reserved for Multitask : ${HEADROOM_MB} MB (>= 60% / min 4 GB)"
echo "  Safe AI RAM Budget     : ${SAFE_AI_MB} MB"
echo "  CPU Cores              : ${CPU_CORES}"
echo "  Free Disk Space        : ${FREE_DISK_MB} MB"
echo ""

MODEL=""
if (( TOTAL_RAM_MB < 6144 || SAFE_AI_MB < 1536 )); then
  echo "Recommendation: Keep Local AI OFF (less than 6 GB RAM detected)."
  echo "Running a local LLM here would slow down multitasking with other apps."
  write_state "false" "disabled" ""
  exit 0
elif (( FREE_DISK_MB < 3072 )); then
  echo "Recommendation: Free at least 3 GB of disk space before downloading a local model."
  write_state "false" "disabled" ""
  exit 0
elif (( SAFE_AI_MB >= 5600 && FREE_DISK_MB >= 8192 )); then
  MODEL="qwen2.5:7b"
  echo "Recommended Model: $MODEL (Standard Multitasking Tier, ~4.8 GB RAM)"
elif (( SAFE_AI_MB >= 3400 && FREE_DISK_MB >= 5120 )); then
  MODEL="qwen2.5:3b"
  echo "Recommended Model: $MODEL (Balanced Multitasking Tier, ~2.2 GB RAM)"
else
  MODEL="qwen2.5:1.5b"
  echo "Recommended Model: $MODEL (Ultra-Light Multitasking Tier, ~1.1 GB RAM)"
fi

echo ""
read -r -p "Download '$MODEL' with Ollama now? [Y/n]: " CONFIRM_PULL
case "${CONFIRM_PULL:-}" in
  [nN]|[nN][oO])
    write_state "false" "disabled" ""
    echo "Skipped model download. You can enable Local AI anytime in Settings -> General."
    exit 0
    ;;
esac

echo "Downloading $MODEL via Ollama..."
if ! ollama pull "$MODEL"; then
  write_state "false" "enabled" ""
  echo "Download failed. Please ensure Ollama is running and retry in Settings -> General."
  exit 1
fi

write_state "true" "enabled" "$MODEL"
echo ""
echo "Local AI is ready with '$MODEL'."
echo "Tip: You can disable Local AI anytime in Settings -> General."
