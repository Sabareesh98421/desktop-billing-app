# Code Review — Phase 1 Inventory (Backend + Transport Contract)

- **Date:** 2026-12-13
- **Implementer:** Kimi-K3 Pro
- **Reviewer:** Antigravity (Independent Security Checker & Code Reviewer)
- **Scope Reviewed:**
  - `src-tauri/src/domain/mod.rs`
  - `src-tauri/src/db/mod.rs`, `src-tauri/src/db/inventory.rs`
  - `src-tauri/src/services/mod.rs`, `src-tauri/src/services/inventory.rs`
  - `src-tauri/src/commands/mod.rs`, `src-tauri/src/lib.rs`
  - `src-tauri/tests/inventory.rs`
  - `src/lib/domain/types.ts`, `src/lib/domain/index.ts`
  - `src/lib/features/inventory/index.ts`
  - `tests/inventory.test.ts`
- **Verification Run:**
  - `npm run check` (`svelte-check`): **0 errors, 0 warnings**
  - `npm test` (`vitest`): **8/8 passed** (`tests/setup.test.ts` + `tests/inventory.test.ts`)
  - `cargo test --manifest-path src-tauri/Cargo.toml`: **8/8 passed** (3 unit + 5 integration)
  - Deep Eye HTTP scan: **N/A** (Tauri IPC only; no HTTP server endpoints exposed yet)

---

## Overall Verdict: **CONDITIONAL PASS (Fix 2 Medium items before merging)**

Kimi-K3 Pro followed the **Ponytail + TDD** workflow well: small, focused vertical slice, zero bloat, clean early-return guard clauses, integer `i64` minor units (no floats), 100% parameterized `sqlx` queries, append-only `stock_movements` (no mutable stock column), and solid test coverage.

Fix the two **Medium** issues below (concurrency race on stock deductions + SKU/input bounds), and consider the **Low** polish items before moving on to the Inventory UI or Billing Counter.

---

## Findings (Ranked by Severity)

### 1. [MEDIUM — Concurrency & Financial Invariant] SQLite `DEFERRED` transaction TOCTOU race in `insert_stock_movement`
- **Where:** `src-tauri/src/db/inventory.rs:59-96`
- **Problem:** `pool.begin().await?` starts a `BEGIN DEFERRED` transaction in SQLite. Because `config/app.config.json` sets `maxConnections: 5`, two concurrent stock deductions on the same product can both read `current_stock = 8`, both pass `if new_stock < 0`, and commit sequentially — allowing stock to go negative (or failing with `SQLITE_BUSY` during lock upgrade).
- **Fix:** Start the transaction with `BEGIN IMMEDIATE` (e.g., `pool.begin_with("BEGIN IMMEDIATE").await?`) so SQLite acquires the write lock *before* reading `current_stock`. Add a concurrent test or verify serialized writes.

### 2. [MEDIUM — Domain Integrity & Input Bounds] Case-sensitive duplicate SKUs and unbounded inputs
- **Where:** `src-tauri/src/services/inventory.rs:8-15, 64-90`
- **Problem:**
  1. `sku` is only trimmed, not case-normalized. SQLite's `UNIQUE` constraint uses `BINARY` collation by default, so `"SKU-001"` and `"sku-001"` are treated as two different products — a common billing-counter bug when mixing barcode scans and manual typing.
  2. `tax_rate_bps` has no upper bound (e.g., `999_999` = 9,999.99% tax is accepted).
  3. `sku`, `name`, `unit`, and `reason` have no max length check over the IPC boundary.
- **Fix:** Normalize `sku` (e.g., `input.sku.trim().to_ascii_uppercase()`), enforce `tax_rate_bps <= 10_000` (100%), and add clean max-length guards (e.g., SKU ≤ 64, name ≤ 200, unit ≤ 32, reason ≤ 500). Add a test asserting `"sku-001"` collides with `"SKU-001"`.

### 3. [LOW — Architecture / Error Semantics] `phase_one_sqlite()` returns `AppError::Validation` for driver mismatch
- **Where:** `src-tauri/src/db/inventory.rs:113-120`
- **Problem:** Returning `AppError::Validation("Inventory requires SQLite during Phase 1")` classifies a backend config error as user input validation (and exposes an internal phase message to end users).
- **Fix:** Return `AppError::Config(...)` so it is classified and sanitized properly at the IPC boundary (`CONFIG_ERROR`).

### 4. [LOW — Ponytail / Atomicity] Extra post-commit query in `insert_stock_movement` + untrimmed `product_id`
- **Where:** `src-tauri/src/db/inventory.rs:96-100`, `src-tauri/src/services/inventory.rs:35-53`
- **Problem:** `select_product(product_id)` runs *after* `transaction.commit()`, adding an extra DB round-trip and potentially reading a different stock balance if another movement committed in between. Also `product_id.trim().is_empty()` is not checked early in `adjust_stock`.
- **Fix:** Fetch the product row inside the same `BEGIN IMMEDIATE` transaction (replacing the `SELECT 1` existence check) and return it with `stock_on_hand: new_stock` right after commit. Guard empty `product_id` up front in `services/inventory.rs`.

### 5. [LOW — Tauri ↔ HTTP Transport Symmetry] `adjust_stock` uses positional args instead of a single `input` struct
- **Where:** `src-tauri/src/commands/mod.rs:36-44`, `src/lib/features/inventory/index.ts:16-21`
- **Problem:** `create_product` takes `input: NewProduct`, whereas `adjust_stock` takes 3 separate positional arguments (`product_id`, `quantity_delta`, `reason`). While Tauri v2 maps camelCase JS keys to snake_case Rust args, switching `transport.driver` to `"http"` later is cleaner when every command accepts a single `#[serde(rename_all = "camelCase")]` request struct.
- **Fix (Optional now, recommended before Phase 3):** Wrap `adjust_stock` in a `StockAdjustment` struct matching `src/lib/domain/types.ts`.

---

## Goldfish Lens (UI/UX Readiness Checklist for Next Step)

This slice covers backend + transport contract only (no Svelte screens added yet). When Kimi builds the Inventory screen next, verify:
- **Stitch tokens & `clamp()` only** — zero hardcoded hex codes or arbitrary pixel literals.
- **Status chips** (`OK` / `Low` / `Out`) derived cleanly from `stockOnHand` vs `reorderLevel` (note: check whether `stockOnHand <= reorderLevel` or `< reorderLevel` is the exact threshold and test both `0` and boundary values).
- **`Red Hat Mono` (`tabular-nums`)** for SKU, price, reorder level, and stock-on-hand columns.
- **Inline validation errors** preserving unsaved form inputs, and **zero spinners** (use `Skeleton` cross-fade).
- **Keyboard-first flow** for searching/filtering and quick stock adjustment.

---

## Ponytail Check (Bloat & Cleanliness)
- **Pass:** No dead code, no unnecessary dependencies, no speculative abstractions, no duplicated logic, and zero secrets touched.

---

## Re-Review Sign-Off — **APPROVED / PASS** (2026-12-13)

- **Finding #1 (Medium — SQLite TOCTOU race):** **Resolved.** `insert_stock_movement` now uses `pool.begin_with("BEGIN IMMEDIATE").await?`, verified by the new 8-way multi-threaded concurrency test (`concurrent_stock_deductions_are_serialized_without_lock_errors` — 1 success, 7 `Insufficient stock`, 0 SQLite lock errors, final stock `0`).
- **Finding #2 (Medium — Case-insensitive SKU & input bounds):** **Resolved.** `sku` is normalized with `to_ascii_uppercase()`, checked case-insensitively (`COLLATE NOCASE`), and bounded (`SKU ≤ 64`, `name ≤ 200`, `unit ≤ 32`, `reason ≤ 500`, `tax_rate_bps ≤ 10_000`), all verified by new tests.
- **Verification:** `svelte-check` (0 errors, 0 warnings), `vitest` (8/8 passed), `cargo test` (10/10 passed — 3 unit + 7 integration). Deep Eye HTTP scan: N/A (Tauri IPC only).
- **Non-blocking Low notes (for later cleanup):** Findings #3–#5 remain optional polish; also note `file_database()` in `src-tauri/tests/inventory.rs` could be affected if `DATABASE_URL` is exported in the test shell environment.

**Status:** Ready to commit and move on to the next Phase 1 slice (Inventory UI or Billing Counter).
