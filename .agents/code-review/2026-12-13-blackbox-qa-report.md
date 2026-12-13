# Black-Box QA Report — Desktop Billing App (Phase 1)

- **Date:** 2026-12-13
- **Tester / Reviewer:** Antigravity (Independent Security Checker & QA)
- **Test Method:** Built static SvelteKit app (`vite preview` on `http://127.0.0.1:4173/`) + Tauri Rust binary (`cargo build`), inspected live in Chrome DevTools across desktop (`1368×900`) and narrow/mobile (`666×1178`) viewports.

---

## Summary Verdict: **NOT USER-TESTABLE YET (Backend Ready, UI Not Wired)**

The Rust/Tauri backend, SQLite migrations, `sqlx` concurrency safety, and Stitch CSS design tokens all work cleanly — **but the frontend still renders only the placeholder scaffold card (`0` interactive elements)**.

---

## Verified Working
- `cargo build --manifest-path src-tauri/Cargo.toml` succeeds cleanly.
- `vite preview` serves the static build cleanly with zero horizontal overflow on desktop and narrow viewports.
- Live computed Stitch CSS tokens verified:
  - Background `#F4F2FC`, Surface `#FFFFFF`, Border `#C4C5D5`, Card Radius `6px`, Heading font `"Public Sans"`.
  - Fluid `clamp()` typography scales smoothly (`h1`: `24px` desktop → `21.6px` narrow; `p`: `13px` → `12.5px`).

---

## Black-Box Findings (Actionable for Kimi-K3.1 Pro)

### 1. [BLOCKER — Missing UI] Zero interactive UI for Phase 1 Inventory
- **Observed:** `src/routes/+page.svelte` shows only the scaffold status card (`interactiveElements: 0`). A user cannot view, add, search, or adjust inventory.
- **Required Implementation (Phase 1 Inventory UI):**
  - Build the **Desktop App Shell** per Stitch `Desktop Billing App UI/UX` (`56px` fixed top bar, `240px` left sidebar collapsible to `64px` icon rail, `1400px` max-width content container) using existing tokens in `src/app.css` and pre-installed `shadcn-svelte` components in `src/lib/components/ui/`.
  - Build the **Inventory Screen** wired to `src/lib/features/inventory/index.ts` (`listProducts`, `createProduct`, `adjustStock`):
    - **Product table** (`Table`) with SKU, Product Name, Unit, Unit Price, Tax Rate, Reorder Level, Stock on Hand (all numeric/SKU columns using `.tabular-mono` / `Red Hat Mono`), and semantic status chip (`Badge`: `OK` / `Low` / `Out`).
    - **Search / filter bar** (keyboard-accessible, filter by SKU/name + low-stock filter chip).
    - **Add Product dialog** (`Dialog`, `Input`, `Label`, `Button`) with inline validation errors (preserving unsaved inputs on failure).
    - **Adjust Stock dialog** (`Dialog`, receipt `+` / issue `-`, quantity, reason) showing inline errors (e.g., `"Insufficient stock"`) without clearing user input.
    - **Empty state** (one clear sentence + primary `"Add Product"` action) and **loading state** (`Skeleton` cross-fade — zero spinners).
    - **Zero hardcoded magic numbers:** use Tailwind utilities backed by `src/app.css` tokens and `clamp()` / CSS variables only.
    - **Error handling:** consume `Result<T>` from `src/lib/features/inventory/index.ts` (backed by `you-little-brat`); never use raw `try/catch` in Svelte components.

### 2. [LOW — Console Error] `404 Not Found` on `/favicon.ico`
- **Observed:** Console error on every page load: `Failed to load resource: the server responded with a status of 404 (Not Found)` for `/favicon.ico`.
- **Fix:** Add a favicon under `static/favicon.svg` (or `static/favicon.png`) and link it in `src/app.html` via `<link rel="icon" href="%sveltekit.assets%/favicon.svg" />`.

### 3. [LOW — UX Polish] Empty document `<title>`
- **Observed:** `document.title` is `""`.
- **Fix:** Add `<title>Desktop Billing</title>` in `src/app.html` (and per-route `<svelte:head><title>...</title></svelte:head>`).

### 4. [LOW — Offline-First Polish] External Google Fonts dependency
- **Observed:** `src/app.html` loads `Public Sans`, `Manrope`, and `Red Hat Mono` from `https://fonts.googleapis.com`. Offline Windows installs will fall back to system fonts.
- **Fix (Optional now, recommended before Windows MSI release):** Bundle `@fontsource/public-sans`, `@fontsource/manrope`, and `@fontsource/red-hat-mono` locally and remove external Google Fonts links (which also lets us tighten `style-src` / `font-src` in `src-tauri/tauri.conf.json` CSP to `'self'` only).

---

## Re-Test Criteria (Next Black-Box Pass)
Once implemented, Antigravity will re-run live black-box QA verifying:
1. Zero console errors / zero 404s.
2. Add product → appears in table with `0` stock and `Out` status chip.
3. Duplicate SKU (lowercase/uppercase) → inline validation error, input preserved.
4. Stock receipt (`+12`) → updates to `12` (`OK` chip); issue (`-10`) → updates to `2` (`Low` chip); over-deduct (`-5`) → inline `"Insufficient stock"` error, stock stays `2`.
5. Keyboard navigation, responsive layout (desktop `1280×1024` + mobile `390×884`), and zero hardcoded CSS magic numbers.
