# Code Review & QA — Phase 1 Inventory UI & App Shell

- **Date:** 2026-12-13
- **Implementer:** Kimi-K3.1 Pro
- **Reviewer:** Antigravity (Independent Security Checker, Code Reviewer & QA)
- **Files Reviewed:**
  - `src/app.html`, `static/favicon.svg`
  - `src/lib/components/app-shell.svelte`
  - `src/lib/features/inventory/presentation.ts`, `src/lib/features/inventory/index.ts`
  - `src/routes/+page.svelte`
  - `tests/inventory-ui.test.ts`
- **Verification Run:**
  - `npm run check` (`svelte-check`): **0 errors, 0 warnings**
  - `npm test` (`vitest`): **16/16 passed** (`tests/setup.test.ts` 5, `tests/inventory.test.ts` 3, `tests/inventory-ui.test.ts` 8)
  - `npm run build` (`vite build` + `@sveltejs/adapter-static`): **passed** (`build/index.html` includes `<title>Desktop Billing</title>` and `<link rel="icon" href="/favicon.svg" />`)
  - `cargo test --manifest-path src-tauri/Cargo.toml`: **10/10 passed** (3 unit + 7 integration)
  - Static security & CSS hygiene scan: **0** raw `try/catch`, **0** `@html`/`innerHTML` XSS sinks, **0** hardcoded hex colors or `[Npx]` arbitrary literals in reviewed UI files.
  - Deep Eye HTTP scan: **N/A** (static Tauri SPA; no HTTP API endpoints).

---

## Overall Verdict: **CONDITIONAL PASS (Fix Navigation Architecture before adding Billing Counter)**

Strong UI implementation overall:
- **Zero floating-point money:** `parseDecimalToScaledInteger` and `formatMinorUnits` use exact integer/string arithmetic.
- **Goldfish UX:** Loading skeleton (zero spinners), empty state with primary CTA, no-match filter reset, inline field-level errors preserving unsaved inputs, `aria-invalid`/`aria-describedby`/`aria-live`, desktop table + mobile card layout, and `/` search shortcut all cleanly implemented.
- **Stitch tokens & `shadcn-svelte`:** Consistent use of `src/app.css` tokens (`bg-surface`, `border-outline-variant`, `rounded-card`, `tabular-mono`, `p-gutter-*`) and `shadcn-svelte` primitives (`Button`, `Input`, `Label`, `Badge`, `Dialog`, `Table`, `Skeleton`).
- **Resolved from previous Black-Box QA:** `/favicon.svg` and `<title>` are now in place.

---

## Findings (Ranked by Severity)

### 1. [MEDIUM — Navigation & Layout Architecture] `AppShell` is coupled to Inventory inside `+page.svelte`
- **Where:** `src/lib/components/app-shell.svelte:20-27, 73-75`, `src/routes/+page.svelte:204`
- **Problem:**
  1. `<AppShell>` is rendered inside `src/routes/+page.svelte` instead of `src/routes/+layout.svelte`, and hardcodes `"Inventory"` / `"Catalog and stock control"` in the top bar plus `aria-current="page"` on `href="/"`. Adding the Billing Counter (or any next route) will duplicate the shell or show the wrong header and active link.
  2. Sidebar navigation collapses `"Creditors"` and `"Debtors"` into `"Parties"` and uses `"Billing counter"` (sentence case) instead of Stitch's Title Case desktop sidebar (`Dashboard`, `Billing Counter`, `Inventory`, `Creditors`, `Debtors`, `Reports`, `Settings`).
- **Fix:**
  - Move `<AppShell>` to `src/routes/+layout.svelte` (with a prop or route-derived title/subtitle and active path from `$app/state` `page.url.pathname`), and keep Billing Counter focus-mode support (`hideSidebar` option) ready for the next Phase 1 slice.
  - Align sidebar items to Stitch Title Case (`Dashboard`, `Billing Counter`, `Inventory`, `Creditors`, `Debtors`, `Reports`, `Settings`).

### 2. [LOW-MEDIUM — Ponytail / Maintainability] `src/routes/+page.svelte` is 493 lines
- **Where:** `src/routes/+page.svelte:1-493`
- **Problem:** Toolbar, desktop table, mobile cards, Add Product dialog, and Adjust Stock dialog all live in a single 493-line route file.
- **Fix:** Extract `AddProductDialog.svelte` and `AdjustStockDialog.svelte` into `src/lib/features/inventory/` (re-exported from `src/lib/features/inventory/index.ts`) so `+page.svelte` stays concise (~200 lines) and focused.

### 3. [LOW — Locale Consistency] `toLocaleUpperCase()` vs Rust `to_ascii_uppercase()`
- **Where:** `src/lib/features/inventory/presentation.ts:72`
- **Problem:** `draft.sku.trim().toLocaleUpperCase()` can diverge from Rust's `to_ascii_uppercase()` under non-ASCII locales (e.g., Turkish `i` → `İ`).
- **Fix:** Normalize ASCII letters consistently (`.toUpperCase()` or ASCII uppercase helper matching Rust).

### 4. [LOW — Goldfish Keyboard Edge Case] `/` shortcut guard misses `<select>` and `contenteditable`
- **Where:** `src/routes/+page.svelte:166-173`
- **Problem:** `handleSearchShortcut` skips `HTMLInputElement` and `HTMLTextAreaElement`, but not `HTMLSelectElement` or `contenteditable` elements.
- **Fix:** Add `|| target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable)`.

### 5. [LOW — Barrel Hygiene] `AppShell` not exported from `src/lib/components/index.ts`
- **Where:** `src/lib/components/index.ts`, `src/routes/+page.svelte:9`
- **Problem:** `AppShell` is imported by direct file path instead of through the `$lib/components` barrel (`Agents.md` §8.4).
- **Fix:** Export `AppShell` from `src/lib/components/index.ts`.

---

## Live Black-Box Note
- Note: Chrome DevTools MCP's default profile was locked by an earlier Chromium instance during this pass, so live visual click-through was blocked; HTML/favicon/CSS/build verification was run directly against `build/` artifacts (`build/index.html` + `build/favicon.svg`) and all 26 automated tests (`16` Vitest + `10` Cargo) passed. Once the navigation fix lands, we will run an interactive Tauri desktop / browser click-through covering end-to-end product creation and stock adjustment.
