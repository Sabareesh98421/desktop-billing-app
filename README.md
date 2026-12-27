# Desktop Billing

Offline-first, cross-platform **Inventory, Billing Counter, Creditors, Debtors & Double-Entry Ledger** desktop and mobile application built with **Tauri v2 (Rust + SQLite)** and **SvelteKit + Tailwind CSS**.

---

## Supported Platforms & Downloads (Separated by CPU Architecture)

Download installers for every platform and CPU architecture from [GitHub Releases](https://github.com/Sabareesh98421/desktop-billing-app/releases/latest).

> **CPU Architecture Note:** `x86_64` (also labeled `x64` on Windows and `amd64` on Debian/Ubuntu) is the standard 64-bit PC architecture for **both Intel AND AMD CPUs** — it is **not** restricted to AMD processors. Separate builds are published for `x86_64` (64-bit Intel/AMD), `x86` / `i686` (32-bit Intel/AMD), `arm64` / `aarch64` (Snapdragon / Apple / Raspberry Pi / ARM64), and `armeabi-v7a` (32-bit ARM Android).

### 1. Windows (`Windows 10` & `Windows 11`)

| CPU Architecture | Target Triple | Release Asset Prefix | Installer Formats | Notes |
| --- | --- | --- | --- | --- |
| **64-bit Intel / AMD (`x86_64` / `x64`)** | `x86_64-pc-windows-msvc` | `windows-x86_64-*` | Setup `.exe` (NSIS), `.msi` | Recommended for most Intel & AMD Windows 10/11 PCs |
| **32-bit Intel / AMD (`x86` / `i686`)** | `i686-pc-windows-msvc` | `windows-x86-*` | Setup `.exe` (NSIS), `.msi` | For legacy 32-bit Windows 10 systems |
| **ARM64 (`aarch64` / Snapdragon)** | `aarch64-pc-windows-msvc` | `windows-arm64-*` | Setup `.exe` (NSIS) | For Windows 11 on ARM laptops |

- **Unsupported:** Windows 7, 8, and 8.1.
- **Runtime:** Includes the Microsoft Edge WebView2 bootstrapper (offline PCs need the Evergreen Standalone Installer once).
- **Data Storage:** `%LOCALAPPDATA%\Desktop Billing Data\data\billing.db`. See [`WINDOWS.md`](WINDOWS.md) for full Windows guidance.

---

### 2. Linux (Categorized by CPU Architecture & Package Manager)

| CPU Architecture | Distribution Family | Package Manager | Release Asset | Install Command |
| --- | --- | --- | --- | --- |
| **64-bit Intel / AMD (`x86_64`)** | Ubuntu 22.04+, Debian 12+, Mint, Pop!_OS | `apt` / `dpkg` | `linux-x86_64-*_amd64.deb` | `sudo apt install ./linux-x86_64-*.deb` |
| **64-bit Intel / AMD (`x86_64`)** | Fedora 39+, RHEL/Rocky/Alma 9+, openSUSE | `dnf` / `zypper` / `rpm` | `linux-x86_64-*.x86_64.rpm` | `sudo dnf install ./linux-x86_64-*.rpm` |
| **64-bit Intel / AMD (`x86_64`)** | Arch, Manjaro, NixOS, Universal Linux | Portable (`AppImage`) | `linux-x86_64-*.AppImage` | `chmod +x linux-x86_64-*.AppImage && ./linux-x86_64-*.AppImage` |
| **ARM64 (`aarch64` / `arm64`)** | Ubuntu ARM64, Debian ARM64, Raspberry Pi OS 64-bit | `apt` / `dpkg` | `linux-arm64-*_arm64.deb` | `sudo apt install ./linux-arm64-*.deb` |
| **ARM64 (`aarch64` / `arm64`)** | Fedora ARM64, RHEL/Alma ARM64, openSUSE ARM64 | `dnf` / `zypper` / `rpm` | `linux-arm64-*.aarch64.rpm` | `sudo dnf install ./linux-arm64-*.rpm` |
| **ARM64 (`aarch64` / `arm64`)** | Universal ARM64 Linux | Portable (`AppImage`) | `linux-arm64-*.AppImage` | `chmod +x linux-arm64-*.AppImage && ./linux-arm64-*.AppImage` |

**Linux Runtime / Build Libraries by Package Manager:**
- **Debian / Ubuntu (`apt`):** `sudo apt install libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf`
- **Fedora / RHEL (`dnf`):** `sudo dnf install webkit2gtk4.1-devel libappindicator-gtk3-devel librsvg2-devel`
- **Arch / Manjaro (`pacman`):** `sudo pacman -S webkit2gtk-4.1 libappindicator-gtk3 librsvg fuse2`

---

### 3. Mobile — Android (Separated by CPU ABI)

| Category | Specification |
| --- | --- |
| **Minimum Android Version** | **Android 7.0 Nougat (API Level 24)** |
| **Recommended / Tested Versions** | **Android 10 (API 29) – Android 15 (API 35)** |
| **Target / Compile SDK** | **Android 14 (API Level 34)** · Build Tools `34.0.0` · NDK `26.3.11579264` |
| **64-bit ARM (`arm64-v8a`)** | `android-arm64-v8a-*.apk` — Modern Android phones & tablets (recommended) |
| **32-bit ARM (`armeabi-v7a`)** | `android-armeabi-v7a-*.apk` — Older 32-bit Android phones |
| **64-bit Intel / AMD (`x86_64`)** | `android-x86_64-*.apk` — Intel/AMD Android tablets & Chromebooks |
| **Installation** | Download the matching ABI `.apk` from GitHub Releases and allow **Install unknown apps** |

---

## Key Features

- **Billing Counter (Keyboard-First):** `F2` scan/search, `F4` hold/resume bills, `F9` save invoice, Intra-State GST (`SGST + CGST`), Inter-State `IGST`, Non-GST, and Whole-Bill GST modes.
- **Printing, Offline PDF & E-Bill Sharing:** Direct **A4 Tax Invoice** and **80mm Thermal POS Receipt** printing, pure offline **PDF 1.4** generation (no cloud service), one-click **Copy E-Bill**, **WhatsApp E-Bill**, and standalone **HTML E-Bill** export.
- **Inventory & Multi-File Bill Import:** Upload one or multiple Excel (`.xlsx`, `.xls`, `.csv`, `.tsv`), digital/scanned **PDF**, or bill photo files (`.png`, `.jpg`, `.webp`, `.bmp`) with coordinate-aware PDF table parsing, automatic data cleanup & SKU deduplication, total-row mathematical verification, and strict magic-byte/size sandboxing.
- **Financial & Audit Integrity:** Strict integer minor-unit (`i64`) money arithmetic (zero floats), atomic `BEGIN IMMEDIATE` transactions, append-only stock movements & double-entry ledger, and reversal credit notes instead of destructive deletes.
- **Mandatory Non-Disruptive Updates:** Silently checks and downloads updates in the background while you continue billing; active carts, held bills, and drafts are auto-persisted across restarts.
- **100% Offline-Ready:** Local SQLite database and bundled offline fonts (`Public Sans`, `Manrope`, `Red Hat Mono`) — works without internet after installation.

---

## Development & Verification

### Prerequisites
- Node.js 22+ and npm
- Rust stable toolchain (`rustup`)
- Platform Tauri v2 prerequisites: see [Tauri Prerequisites](https://v2.tauri.app/start/prerequisites/) (and [`WINDOWS.md`](WINDOWS.md) for Windows builds)

### Run Locally
```bash
npm ci
npm run tauri -- dev
```

### Verification Suite
```bash
npm run check
npm test
npm run build
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

---

## Documentation

- [`CHANGELOG.md`](CHANGELOG.md) — Full version history and release notes
- [`docs/RELEASE.md`](docs/RELEASE.md) — Release runbook, platform matrix, Tauri updater signing setup, and GitHub CLI (`gh`) no-force-push workflow
- [`WINDOWS.md`](WINDOWS.md) — Windows x64/x86/ARM64 installation, updates, storage, and rebuild guide
- [`Agents.md`](Agents.md) — Engineering standards, security invariants, mandatory update policy, and PR review rules

---

## License

**Proprietary Internal-Use License — Authorized for Prasath (No Commercial Resale)**

Copyright © 2026 Padmanabhan. All rights reserved.

- **Permitted:** **Prasath** (and Prasath's authorized staff on Prasath's business devices) is granted a royalty-free license to install, run, update, back up, and use this application for Prasath's own internal business billing, inventory, and accounting operations.
- **Prohibited:** **Selling, reselling, sublicensing, leasing, white-labeling, offering as a paid service, or redistributing** this application (in whole or in part) to any third party is strictly prohibited.

See the full terms in [`LICENSE`](LICENSE).
