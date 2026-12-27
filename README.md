# Desktop Billing

Offline-first, cross-platform **Inventory, Billing Counter, Creditors, Debtors & Double-Entry Ledger** desktop application built with **Tauri v2 (Rust + SQLite)** and **SvelteKit + Tailwind CSS**.

---

## Key Features

- **Billing Counter (Keyboard-First):** `F2` scan/search, `F4` hold/resume bills, `F9` save invoice, Intra-State GST (`SGST + CGST`), Inter-State `IGST`, Non-GST, and Whole-Bill GST modes.
- **Printing, Offline PDF & E-Bill Sharing:** Direct **A4 Tax Invoice** and **80mm Thermal POS Receipt** printing, pure offline **PDF 1.4** generation (no cloud service), one-click **Copy E-Bill**, **WhatsApp E-Bill**, and standalone **HTML E-Bill** export.
- **Inventory & Multi-File Bill Import:** Upload one or multiple Excel (`.xlsx`, `.xls`, `.csv`, `.tsv`), digital/scanned **PDF**, or bill photo files (`.png`, `.jpg`, `.webp`, `.bmp`) with coordinate-aware PDF table parsing, automatic data cleanup & SKU deduplication, total-row mathematical verification, and strict magic-byte/size sandboxing.
- **Financial & Audit Integrity:** Strict integer minor-unit (`i64`) money arithmetic (zero floats), atomic `BEGIN IMMEDIATE` transactions, append-only stock movements & double-entry ledger, and reversal credit notes instead of destructive deletes.
- **Mandatory Non-Disruptive Updates:** Silently checks and downloads updates in the background while you continue billing; active carts, held bills, and drafts are auto-persisted across restarts.
- **100% Offline-Ready:** Local SQLite database and bundled offline fonts (`Public Sans`, `Manrope`, `Red Hat Mono`) — works without internet after installation.

---

## Getting Started (Development)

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
- [`docs/RELEASE.md`](docs/RELEASE.md) — Release runbook, Tauri updater signing setup, and GitHub CLI (`gh`) no-force-push workflow
- [`WINDOWS.md`](WINDOWS.md) — Windows x64/x86/ARM64 installation, updates, storage, and rebuild guide
- [`Agents.md`](Agents.md) — Engineering standards, security invariants, mandatory update policy, and PR review rules
