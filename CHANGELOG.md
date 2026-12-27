# Changelog

All notable changes to **Desktop Billing** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [0.3.0] - 2026-12-27

### Added
- **Mandatory Non-Disruptive In-App Updates (#19):**
  - Integrated Tauri v2 `tauri-plugin-updater` (desktop) and `tauri-plugin-process` with least-privilege capabilities (`updater:default`, `process:default`).
  - Automatic background update checks on launch and every 30 minutes while users continue billing or managing inventory without losing unsaved drafts.
  - Non-blocking top `UpdateBanner` with live background download progress, automatic GitHub Releases fallback, and **Install & Relaunch** prompt once ready.
  - Added **Application Updates** panel under **Settings → General** showing version, mandatory policy status, manual check, and release notes link.
- **Invoice Printing, Offline PDF Export & E-Bill Sharing (#13 / PR #15):**
  - Added **A4 GST Tax Invoice** and **80mm Thermal POS Receipt** printing via an isolated print frame (prints only the bill, zero app chrome).
  - Added pure offline **PDF 1.4** invoice generator (`buildInvoicePdfBytes`) for instant `.pdf` download with zero external dependencies.
  - Added **E-Bill sharing**: copy formatted E-Bill text, open **WhatsApp E-Bill** with Indian phone normalization, and save standalone HTML E-Bill files.
  - Available immediately on invoice save and for every invoice/credit note in **Recent Invoices**.
- **Multi-File Import & Data Cleanup UI (#10, #11, #5 / PR #16, #17):**
  - Multi-file upload support (`multiple` file picker, multi-file drag-and-drop, and clipboard paste).
  - Per-file Remove (`X`) button, **Clear All** button, and automatic clearing of uploaded files + persisted import state after commit.
  - One-click **Clean & Dedupe Data** action (`cleanupImportRows`) normalizing SKUs, units, categories, stripping junk rows, and merging duplicate SKUs.
  - Strict magic-byte & 10 MB size-limit file validation (`detectValidatedImportKind`).
- **Release & Engineering Governance Docs (#14):**
  - Codified mandatory non-disruptive updates, GitHub Issue → PR → Merge **without force push** review workflow, and release documentation standards in `Agents.md`, `README.md`, `CHANGELOG.md`, and `docs/RELEASE.md`.

### Fixed
- **Excel Purchase Bill Data Cleanup (#10 / PR #16):** Fixed column role ambiguity (`HSN` vs `SKU`, `Gross Amount` / `Discount Amt` / `Taxable Value` vs `Line Total`, `Tax Amt` vs `Tax %`), added `Discount %` recognition, extracted structured multi-column preamble metadata (`Supplier:`, `Invoice No:`, `Invoice Date:`), and deterministically computed integer minor-unit line totals when spreadsheet formula cells have empty cached `<v>` values without executing formulas.
- **PDF Invoice Import Support (#12 / PR #16):** Added coordinate-aware multi-column PDF table reconstruction supporting wrapped multi-line product descriptions, combined `Qty + Unit` cells (e.g. `50 PCS`, wrapped `40 REAMS`), two-column supplier/invoice headers, embedded category extraction, Grand Total verification, and resilient PDF.js worker loading.
- **Offline-First Fonts (#4 / PR #18):** Bundled `@fontsource/public-sans`, `@fontsource/manrope`, and `@fontsource/red-hat-mono` locally; removed external Google Fonts `<link>` tags from `src/app.html` and tightened Tauri CSP `style-src` / `font-src` to `'self'`.
- **Rust Inventory Backend Polish (#3 / PR #18):** Returned `AppError::Config` in `phase_one_sqlite()`, fetched the updated product inside the `BEGIN IMMEDIATE` transaction in `insert_stock_movement()`, wrapped the `adjust_stock` Tauri IPC payload in `StockAdjustment`, added early blank `product_id` validation, and isolated test file DBs from `DATABASE_URL`.
- **Inventory UI & Navigation (#1, #2 / PR #18):** Extracted `AddProductDialog.svelte` and `AdjustStockDialog.svelte`, switched SKU normalization to ASCII uppercase matching Rust, guarded `HTMLSelectElement` and `contenteditable` in search shortcuts, exported `AppShell` from `src/lib/components/index.ts`, and added `resolveRouteMeta` / `isNavItemActive`.

### Changed
- Updated `.github/workflows/release.yml` to extract release notes directly from `CHANGELOG.md`, build signed Tauri updater artifacts when `TAURI_SIGNING_PRIVATE_KEY` is configured, publish `latest.json`, build native Linux `.rpm` alongside `.deb` and `.AppImage`, and exclude stray `.deb` build internals (`control.tar.gz`, `data.tar.gz`).
- Updated [`LICENSE`](LICENSE) to grant **Prasath** authorized internal business use while strictly prohibiting selling, reselling, sublicensing, or redistributing the application.
- Categorized all supported platforms across [`README.md`](README.md) and [`docs/RELEASE.md`](docs/RELEASE.md): **Windows** (`x64`/`x86`/`ARM64`), **Linux by package manager** (`apt`/`.deb`, `dnf`/`zypper`/`.rpm`, universal `.AppImage`), and **Mobile Android** (minimum **Android 7.0 Nougat / API 24**, target **Android 14 / API 34**, `arm64-v8a` `.apk`).

---

## [0.2.0] - 2026-12-25

### Added
- Global Windows compatibility with static VC runtime, per-machine MSI + NSIS EXE installers (`x64`, `x86`, `ARM64`), and `%LOCALAPPDATA%\Desktop Billing Data` storage.
- Offline PDF, multi-sheet Excel (`.xlsx`/`.xls`), and local image OCR inventory import foundations.
- Optional multitasking-safe local AI brief (`gemma3:1b/2b/4b` / Ollama) with 5-check ground-truth evaluation.
- Shallow-delete (`deleted_at`), universal hard-delete triggers, Superadmin RBAC, Whole-Bill GST audit fixes, and automatic UI state persistence across all pages.

---

## [0.1.0] - 2026-12-13

### Added
- Initial offline-first Tauri v2 + SvelteKit + SQLite desktop billing MVP: Inventory catalog, stock movements, Billing Counter (GST / IGST / Non-GST, held bills, append-only reversals), Creditors/Debtors ledger, Reports, Settings, and Mobile+OTP Safe-Mode auth.
