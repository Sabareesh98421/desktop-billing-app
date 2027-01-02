# Changelog

All notable changes to **Desktop Billing** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [0.4.0] - 2027-01-02

### Added
- **In-App Multi-Tab Workspace Session (#73 / PR #78):**
  - Added browser-style in-app tab bar (`TabBar.svelte`, `tabs.svelte.ts`) with `Ctrl+Click` / middle-click / hover `+` open-in-new-tab, `MAX_TABS = 8` guard, dirty-draft close confirmation, tab-scoped Billing drafts (`active-bill:<tabId>` with automatic legacy draft migration), and `tabId` request cache synchronization so cashiers can add inventory or check ledgers without losing active carts.
- **Client Billing, Branding & Inventory Enhancements (#71 / PR #78):**
  - Added **Shop Phone & Address** to Store Profile (`TaxSettings`, backward-compatible `#[serde(default)]`), Settings UI, global topbar, and all 5 invoice/estimate outputs (HTML print, Live Preview, offline PDF, WhatsApp/plain-text E-Bill, and ESC/POS thermal receipt).
  - Upgraded offline PDF export (`buildInvoicePdfBytes`) to emit true **A5 (`420 × 595 pt`)** PDFs with non-overlapping continued-page headers and wrapped shop addresses alongside compact A5 HTML print density.
  - Placed **Estimation Bill** directly beside **GST (SGST+CGST) | IGST | Non-GST** in one unified Billing header bar.
  - Wired **Purchase Price (`cost_price_minor`) & Selling Price (`unit_price_minor`)** end-to-end across Rust domain/SQLite/validation, Add/Edit Product dialog (with live integer margin), Inventory table, Import commit, and Excel fallback export.
- **Purchase GST Awareness in Inventory Import (#63 / PR #78):**
  - Added additive SQLite migration `0007_purchase_gst_metadata.sql` persisting `unit_cost_minor`, `purchase_tax_rate_bps`, `purchase_tax_minor`, and `tax_inclusive` on `stock_movements`.
  - Upgraded Excel/CSV/PDF/OCR import parsing to sum split `CGST % + SGST %`, remove the silent `18%` default when no GST column exists, support **GST Exclusive / Inclusive** purchase bills with exact integer paise math, show editable `GST %` / `GST ₹` columns + live `totalCheck`, and display Taxable + Input GST + Grand Total in the Import footer.
- **Real Read-Only SQLite Agent, Model-Agnostic Local AI & Grounded Evals (#76 / PR #78):**
  - Removed all Google Gemma hardcoding; switched Rust AI integration to local Ollama HTTP API (`127.0.0.1:11434`) with strict timeouts, auto-discovery of all installed local completion models, and explicit `ollama_stopped` vs `ollama_not_installed` vs `model_missing` diagnostics.
  - Added sandboxed read-only SQLite agent backend (`agent_sql.rs`: `PRAGMA query_only = ON`, RBAC cost-column protection, `RECURSIVE`/`randomblob`/`zeroblob` blocks, 5s timeout, 100-row cap) with real `parties` + `ledger_entries` SQL for dues/credit queries.
  - Replaced tautological self-evals with metric-bound grounded verification and unified Floating Agent + `/agent` chat history.
- **Tab-Aware Request Deduplication, DoS Guards & Cross-Platform Deduplicated Installers (#76 / PR #78):**
  - Added frontend `queryCache` (`cache.svelte.ts`) with cross-tab in-flight read deduplication, mutation mutex, sliding-window rate limits, circuit breaker, and schema-validated debounced `persist.ts`.
  - Added Rust `RequestGuard` (`request_guard.rs`) with per-bucket rate limits, heavy-command concurrency caps, key-size bounds, and RAII idempotency guards.
  - Added canonical Linux installer (`scripts/install-linux.sh`), `.deb`/`.rpm` conflict/replace & post-install deduplication (`linux-dedupe-postinst.sh`), Windows deterministic WiX `upgradeCode` + NSIS `currentUser` pre-install dedupe hook (`windows-dedupe-hooks.nsh`), and full crisp **SVP Brand App Launcher Icons** across Linux, Windows, macOS, and mobile.

### Fixed
- **Whole-Bill GST Default & Settings Persistence (#75 / PR #78):** Defaulted `GstScope` to `WholeBill` across Rust domain, settings service, and frontend `tax.ts`; added inline Save + unsaved indicator on Tax & GST tab; prevented partial `load()` or DB errors from dropping or redirecting saves.
- **Explicit Settled Debtors / Creditors UI (#74 / PR #78):** Distinguished `Settled`, `No Activity`, `Pending Due`, and `Advance / Overpaid` states with a 4th `Settled Accounts` KPI card, green `✓ Settled · ₹0.00` badge, guarded `Advance` button on settled accounts, live balance-after-posting preview in the payment modal, and opening/closing summary bar in Account Statements.
- **Import Upload Buffer Lifecycle & Uncommitted Guard (#72 / PR #78):** `commitImport()` now clears only committed rows/files (retaining failed/review rows with inline errors) and prompts with a Stitch `<Dialog>` before discarding uncommitted items on Clear All / Remove File / Cancel.
- **Architecture, Navigation & UI Polish (#76 / PR #78):** Mounted `<AppShell>` and `<UpdateBanner>` once in `+layout.svelte`, wired live `health_check` topbar status (removing hardcoded `"Synced"` / `"Ledger synced"` badges), fixed Settings **Printer** tab rendering **Alerts** controls, kept sidebar state consistent across all routes including `/billing`, trimmed fonts to Latin-only subsets, and replaced O(N²) reversal scans with O(N) `Set` lookups.

---

## [0.3.1] - 2026-12-27

### Added
- **Creditors, Debtors & Party Ledger Workspaces (#32 / PR #39):**
  - Replaced placeholder `/creditors`, `/debtors`, and `/parties` screens with full SQLite-backed double-entry ledger workspaces.
  - Added atomic `record_payment` (incoming customer receipts & outgoing supplier payouts), `record_supplier_bill` (supplier credit purchase bills), `list_party_balances`, and `list_party_ledger` with printable SVP-branded account statements.
- **Estimation Bill / Quotation Mode (#21 / PR #27):**
  - Added **Tax Invoice | Estimation Bill** toggle on `/billing` generating monotonic `EST-YYYYMM-NNNN` quotations without touching stock or ledger, allowing out-of-stock quoting, offline print/PDF/E-Bill, and one-click **Convert to Invoice**.
- **Monthly Reports (Sales, Purchase & Combined) + Offline Downloads (#24, #30 / PR #31, #38):**
  - Added 3 distinct monthly report options (**Sales Report**, **Purchase Report** excluding invoice reversals, and **Combined Report** with Net Flow & 6-month trend) backed by SQLite `list_all_stock_movements`.
  - Added 100% offline **Download PDF (`.pdf`)**, multi-sheet **Download Excel (`.xlsx`)** (zero-dependency OpenXML writer), and **Download CSV (`.csv`)**.
- **Print Billing & POS Thermal Printer Support (#28 / PR #35):**
  - Added OS printer discovery (`list_system_printers` for Windows PowerShell & Linux CUPS), **A4 / A5 / 80mm / 58mm** paper layouts, genuine **ESC/POS** direct thermal printing (`print_raw_receipt`), auto-print on save (F9), and **Settings → Printer** with one-click Test Print.
- **Configurable Business Name & Official SVP Logo in All Prints (#29 / PR #37):**
  - Elevated Business Name configuration to the top of **Settings → General** (synced live across the top bar and prints) and embedded the official **SVP** brand logo into HTML prints, offline PDFs, estimations, reports, and party statements.
- **Offline SQLite Scaling, Rolling Backups & Neat Excel Fallback (#34 / PR #40):**
  - Tuned SQLite for multi-year offline scaling (`WAL`, `synchronous=NORMAL`, `busy_timeout=5s`, 16 MB page cache, `wal_autocheckpoint=1000`, partial composite indexes in migration `0005`).
  - Added `PRAGMA quick_check` diagnostics, online `VACUUM INTO` rolling backups (7 kept), `PRAGMA optimize`, and a 6/7-sheet **Neat Excel (`.xlsx`) Fallback** workbook + emergency offline billing queue if SQLite ever fails.
- **Always-Visible Topbar Update Button (#43):**
  - Added a persistent **Updates · v0.3.1** check button right in the global top bar alongside silent background mandatory updates, with instant status feedback.
- **GitHub Actions CI, Security Audit & Dependabot (#43):**
  - Added `.github/workflows/ci.yml` (frontend typecheck/test/build, Linux + Windows Rust tests & clippy, manifest version check, and workflow YAML lint on every PR).
  - Added `.github/workflows/security.yml` (Gitleaks secret scanning, npm audit, and RustSec Cargo.lock audit on PRs and weekly schedule) and `.github/dependabot.yml`.

### Fixed
- **Electrical & Plumbing Unit Metric Validation (#25 / PR #26):** Restricted inventory unit metrics to categorized Electrical & Plumbing discipline units (`pcs`, `box`, `mm`, `cm`, `m`, `ft`, `coil`, `roll`, `ltr`, `kg`, etc.), rejecting arbitrary numbers like `20`/`30` in UI, imports, and Rust validation.
- **Instant Search Results & Click Selection (#36 / PR #42):** Preloaded global search index, opened dropdowns immediately on `input`/`click`/`focus` (no longer waiting on focus cycles like `PrtSc`), guarded clicks with `mousedown` preventDefault, added keyboard navigation, and wired `/?q=` inventory filtering.

### Changed
- **CPU-Architecture-Separated Release Assets (#33 / PR #41):** Separated GitHub Release builds and filenames cleanly across **Windows** (`windows-x86_64`, `windows-x86`, `windows-arm64`), **Linux** (`linux-x86_64`, `linux-arm64` on `ubuntu-24.04-arm`), and **Android** (`android-arm64-v8a`, `android-armeabi-v7a`, `android-x86_64`), clarifying that `x86_64`/`amd64`/`x64` supports both Intel and AMD 64-bit CPUs.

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
