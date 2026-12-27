# Agents.md — Desktop Billing Application

> **Status:** Good To Go.
> **System Design Plan:** [`.agents/plan/Billing Application — System Design Plan.md`](<.agents/plan/Billing%20Application%20%E2%80%94%20System%20Design%20Plan.md>)
> **UI/UX Design Source (Stitch MCP):** Project `Desktop Billing App UI/UX` (`projects/7422742851357599614`) — Design System `Alderbrook Billing — Design System` (`assets/canvas_node_node_1837445429863544968`). *Note: "Alderbrook" / "Alderbrook MedSupply" is Stitch mockup placeholder branding only — never hardcode it; load company name and branding from **Settings → Company Profile**.*

---

## 1. Agent Roles & Model Isolation

| Role                                       | Agent / Model                                                                                 | Responsibility                                                                                                                                 |
| ------------------------------------------ | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| **Implementer**                      | **Kimi-K3 Pro** (`bharatrouter/kimi-k3.1-pro` via BharatRouter in `opencode.jsonc`) | Plans minimal changes, writes TDD tests (Red), implements Rust/Tauri & frontend code (Green), matches Stitch UI/UX specs.                      |
| **Security Checker & Code Reviewer** | **Antigravity (Independent Reviewer Model)**                                            | Performs fresh, isolated code reviews and security audits on every diff and its connected callers. Never self-reviews implementation it wrote. |
| **Human Owner**                      | **Maintainer**                                                                          | Approves `Agents.md`, phase scope, architectural changes, and final merges.                                                                  |

**Mandatory Model Isolation Rule:** The implementing model NEVER approves its own code. Every feature, bug fix, or refactor must pass a fresh cross-model review and security check before being marked done.

---

## 2. Project Scope & Architecture

- **Product:** Single-tenant, offline-first, sync-first **Inventory, Billing, Creditors, Debtors & Ledger** desktop application.
- **Target Platforms:** Cross-platform via **Tauri + Rust** (Windows MSI/NSIS ships first; macOS and Linux builds stay low-cost without a rewrite).
- **Stack:**
  - **Desktop Shell & Backend:** Rust (Tauri + Axum/Actix-web shared core; embedded backend in Tauri for single-machine installs, standalone Rust server for multi-device sync).
  - **Frontend:** SvelteKit + Tailwind CSS implementing the Stitch design system (`@sveltejs/adapter-static` with `ssr = false` for Tauri desktop SPA mode — no `+page.server.ts` SSR routes).
    - Reference [svelte.dev/packages](https://svelte.dev/packages) when selecting Svelte/SvelteKit packages.
  - **Databases:** Local **SQLite** cache (offline-first) + central **Postgres** (source of truth on sync).
    - Use native Rust **`sqlx`** (preferred — SQL-first, compile-time checked, supports both SQLite & Postgres) or **`SeaORM`** behind config-driven `Repository` traits. Do not use non-Rust ORMs (e.g., Room, Realm, Drizzle).
  - **Auth:** JWT + RBAC (`cashier`, `accountant`, `admin`).
- **Core Data & Ledger Architecture:**
  - Unified `Party` table (customer/debtor and supplier/creditor distinguished by a type flag) so creditor/debtor ledger math is symmetric.
  - **Append-only ledger** with double-entry discipline. Nothing is hard-deleted; edits and voids are recorded as new reversal entries.
  - **Offline-safe IDs:** Client-generated UUIDs for every record; server assigns sequential display numbers (e.g., `INV-0042`) only upon sync to prevent collisions.
- **Phased Delivery (Do Not Pull Later Phases Forward Unasked):**
  - **Phase 1 (MVP):** Inventory + Billing Counter, single device, local SQLite, no sync.
  - **Phase 2:** Creditors, Debtors, Payments & Ledger, basic Reports.
  - **Phase 3:** Multi-device sync queue + Postgres server.
  - **Phase 4:** Multi-user RBAC, advanced reports, full offline conflict handling.

---

## 3. UI/UX & Design System Contract (Stitch MCP)

All UI work must strictly match **`Desktop Billing App UI/UX`** (`projects/7422742851357599614`) and the tokens in **`Alderbrook Billing — Design System`** (treating all "Alderbrook" names/sample records as placeholder data only, never hardcoded):

- **Aesthetic:** Corporate / Modern Utilitarian light mode — high-density, keyboard-first, zero decorative chrome, zero spinners.
- **Color Tokens:**
  - Canvas / Background: `#F4F2FC` | Surface (cards/tables): `#FFFFFF` | Surface containers: `#F8F7FC`, `#EEEDF7`, `#E8E7F1`
  - Hairline Borders (`outline-variant`): `1px solid #C4C5D5` (avoid heavy drop shadows)
  - Primary (Cobalt): `#00288E` (`primary-container`: `#1E40AF`, `primary-tint`: `#EFEFFF`)
  - Secondary / Low-stock attention (Burnished Brass): `#9B4500` (`#FFEDE5`)
  - Status (semantic only, never decorative): Success `#15803D`, Warning `#B45309`, Error / Overdue `#BA1A1A`
- **Typography:**
  - Headings: `Public Sans`
  - Body / Labels / Table Cells: `Manrope`
  - Currency, Ledger Balances, SKUs, Invoice IDs, `kbd` shortcuts: `Red Hat Mono` with `tabular-nums`
- **Layout & Spacing:**
  - Fixed `56px` top bar, `240px` left sidebar (collapsible to `64px` icon rail), `24px` page margin, `1400px` max content width, `4px`/`8px` spacing scale, `6px` default radius (`4px` for buttons, inputs, chips, `kbd`).
  - **Billing Counter** hides the sidebar by default into single-column, keyboard-first focus mode (`Ctrl+B`, `F2` scan/search, `F9` save invoice).
  - **Dashboard** leads with three headline numbers: Today's Sales, Low-Stock Count, Overdue Debtor Amount.
  - **Progressive Disclosure:** Keep default billing simple (party, items, total); tuck discounts, split payments, and tax breakdowns behind an "Advanced" toggle. Prefer undo/reversals over blocking confirm dialogs.
- **Motion:** Functional only — `100ms` state changes, `150ms` skeleton cross-fade (no spinners), `180ms` expand/collapse, `200ms` toast entry.
- **CSS & Styling Engineering (Zero Hardcoded Magic Numbers):**
  - Define all colors, spacing, radii, typography scales, layout dimensions, and motion timings as **CSS custom properties (`--*`)** mapped into the **Tailwind theme config** (`@theme` / `tailwind.config.*`). Never scatter hardcoded hex values or arbitrary pixel literals (`text-[17px]`, `p-[13px]`, `w-[342px]`) across Svelte components.
  - Use **modern CSS functions (`clamp()`, `min()`, `max()`, `calc()`)** and fluid units (`rem`, `cqi`, `dvh`) for responsive typography, spacing, and container sizing across desktop (`1280×1024`) and mobile (`390×884`) viewports.
  - Build UI with Tailwind utilities backed by these tokens and Tailwind-compatible Svelte libraries from [svelte.dev/packages](https://svelte.dev/packages).
- **Canonical Stitch Screens:**
  - Desktop (`1280×1024`): Dashboard, Billing Counter, Inventory, Import Inventory (Bill / Excel / PDF), Creditors, Debtors, Reports, Settings, Dashboard — Agent Mode (Tamil & SQL), Agent & Custom Dashboard Builder.
  - Mobile (`390×884`): Mobile layouts for all core screens, Navigation Drawer, Numbers Agent (Mobile), plus Quick Query Agent widget (`380×502`).

---

## 4. Mandatory Engineering Workflow (Ponytail + Goldfish → TDD → Implement → Cross-Model Review)

Follow this exact sequence for every feature, bug fix, or UI change without skipping steps:

1. **Plan with Ponytail + Goldfish First (Before Code or Tests):**
   - **Ponytail:** Scope the smallest complete change that solves the task. Reuse existing helpers/stdlib. Cut speculative abstractions, unused config knobs, and bloat.
   - **Goldfish (UI/UX & Edge-Case Lens):** Audit visual hierarchy, cognitive load, keyboard/focus flow, empty/error states, and real failure modes before writing code.
2. **Confirm the Seam & Write Failing Tests First (TDD Red):**
   - Test through public interfaces (Rust service/command modules, frontend domain/util seams), never private internals.
   - Assert against independent expected values (known specs/literals), never recomputed copies of the implementation.
   - Run tests and verify they fail for the right reason before writing implementation code:
     - Rust: `cargo test`
     - Frontend: unit test runner (`node --test` or configured Vitest/Jest command)
3. **Implement Minimal Code (TDD Green):**
   - Write only the minimal, clean code required to satisfy the plan and turn tests green.
   - Follow coding conventions:
     - Use **reverse-if / early-return guard clauses** instead of deeply nested `if` blocks.
     - Keep files moderate and cohesive (neither over-fragmented nor monolithic).
     - Use crisp, explicit function names that state exactly what they do.
4. **Cross-Model Review & Security Check (Mandatory Gate):**
   - Hand off the diff and connected callers to the **Security Checker & Code Reviewer** (different model, zero prior implementation context).
   - Reviewer audits correctness, financial/ledger invariants, security boundaries, load/memory behavior, test coverage on risky paths, UX friction, and unnecessary code.
   - Fix all Critical/High/Medium findings, re-run full tests + `cargo clippy --all-targets -- -D warnings`, and get fresh reviewer sign-off before concluding.

---

## 5. Security & Financial Integrity Rules (Strictly Enforced)

### 5.1 Secrets & Environment Guard

- **NEVER** read, `cat`, `grep`, inspect, print, or commit `.env`, `.env.*`, `env.yaml`, `env.yml`, or dump process environment values (`printenv`, `env`, `/proc/*/environ`).
- **Key names only:** To check which variable names exist in `.env` without exposing values, run `./scripts/env_guard.sh list-keys` or read `.env.example`.
- **Enforced at harness level:** Blocked by OpenCode permissions in `opencode.jsonc` and `PreToolUse` hooks in `.claude/settings.json` → `scripts/env_guard.sh --hook`.
- Redact secrets (`Bearer`, `sk-`, `gsk_`, `ghp_`, `AIza`, `AKIA`, credentials in URLs, PEM keys) from all logs, error messages, traces, and LLM prompts.
- Local secret/config files written by the app must use owner-only permissions (`0o600` on Unix / restricted ACL on Windows).

### 5.2 Financial & Ledger Invariants

- **No Floating-Point Money:** NEVER use `f32` or `f64` for prices, taxes, totals, or ledger balances. Use integer minor units (`i64`) or `rust_decimal::Decimal` consistently across Rust, SQLite, Postgres, and JSON serialization.
- **Transactional Integrity:** Invoice creation (invoice + lines + `StockMovement` + `LedgerEntry` + sync queue entry) must execute inside a single atomic DB transaction.
- **Immutability & Audit Trail:** Never `DELETE` or destructively `UPDATE` posted invoices, payments, or ledger rows. Model corrections as linked reversal entries with actor `user_id` and timestamp.

### 5.3 Input, Query & Import Boundaries

- **Parameterized SQL Only:** Never interpolate user input into SQL strings. Use bound parameters (`sqlx` / `rusqlite`) everywhere.
- **Quick Query / Numbers Agent (Tamil & SQL) Sandbox:**
  - Generated SQL MUST run on a strictly **read-only** database connection/transaction (`PRAGMA query_only = ON` in SQLite / `READ ONLY` role in Postgres).
  - Allowlist safe queryable views/tables, enforce row limits and query timeouts, reject DDL/DML/multi-statement queries, and filter restricted columns (e.g., cost prices) by the caller's RBAC role.
- **Import Inventory (Bill / Excel / PDF):**
  - Enforce strict file size limits, validate file magic bytes, sanitize extracted text, disable spreadsheet formula execution, and parse in bounded memory.
- **Tauri IPC & Webview Hardening:**
  - Follow least-privilege Tauri v2 capability scoping.
  - Maintain a strict Content Security Policy (CSP); never inject untrusted strings via `dangerouslySetInnerHTML`, `innerHTML`, or `@html`.
  - Enforce RBAC (`cashier`, `accountant`, `admin`) inside Rust backend commands/endpoints — never rely on frontend-only visibility checks.

### 5.4 Automated Security Verification

- Run `cargo clippy --all-targets -- -D warnings` and `cargo test` before every review.
- When HTTP/REST/sync endpoints exist, run **Deep Eye** (`deep-eye -u http://localhost:<PORT> --no-banner --formats json,html`) against the local dev server only (never unauthorized hosts) and resolve Critical/High/Medium findings before shipping.

---

## 6. Knowledge Graph Rule (Graphify)

If `graphify-out/graph.json` is initialized in this repository:

- For codebase or architecture questions, query `graphify query "<question>"`, `graphify path "<A>" "<B>"`, or `graphify explain "<concept>"` before broad raw grepping.
- Use `graphify-out/wiki/index.md` for broad navigation when present.
- After modifying code files, run `graphify update .` (AST-only, zero API cost) to keep the graph current.

---

## 7. Definition of Done

A task is complete only when:

1. Scope matches the approved phase and minimal Ponytail plan.
2. UI matches the Stitch design tokens, layout, and keyboard-first workflows.
3. TDD tests (Rust + frontend) pass with zero skipped assertions and `cargo clippy` is clean.
4. Security & financial invariants (Section 5) are verified with no unresolved Critical/High/Medium issues.
5. Independent cross-model code review & security check has signed off.

---

## 8. Top-Level Architecture Rules

1. **Abstract Only What Is Necessary:** Keep abstractions thin and purposeful (aligned with Ponytail — no speculative frameworks or over-engineering of internal domain logic).
2. **Error Handling (`you-little-brat`):**
   - **Frontend (TypeScript/SvelteKit):** Use the npm package **`you-little-brat`** (author: Padmanabhan, pinned version in `package.json`) instead of raw `try/catch` blocks.
   - **Backend (Rust):** Use idiomatic `Result<T, E>` with `?` and typed domain errors.
3. **Config-Swappable External Boundaries (Mandatory Wrappers):**
   - Every external system boundary — **Database** (`Repository` traits: SQLite / Postgres / future DB), **Backend Transport** (`TauriIpcClient` vs `HttpApiClient`), **Auth Provider**, and **File/Storage** — must sit behind a thin adapter/trait selected via a config file so swapping providers requires config + adapter changes without touching business logic.
4. **Clear Folder Structure with Barrel Exports:**
   - **Frontend (SvelteKit/TS):** Organize by cohesive feature/layer folders with `index.ts` barrel exports (barrels only re-export it's ownshildren; never create circular barrel imports.Never re-export other barrel ).
   - **Backend (Rust):** Organize into clean domain/adapter modules with explicit `pub use` facade re-exports.

---

## 9. Ready-Made Project Map (Do Not Re-Scaffold)

All project configs, dependencies, CSS tokens, DB pool/migrations, and barrel exports are already set up so Kimi-K3 Pro can focus strictly on business logic, UI screens, and TDD tests:

- **Config & Env:** `config/app.config.json` (DB/transport/auth/storage drivers), `.env.example` (template only — never read `.env`).
- **Frontend (`src/`):**
  - `src/app.css` — All Stitch CSS custom properties (`--*`), Tailwind v4 `@theme`, and `clamp()` fluid typography/spacing tokens.
  - `src/lib/config/index.ts` — Typed `appConfig`.
  - `src/lib/errors/index.ts` — `you-little-brat` wrapper (`trySync`, `tryAsync`, `AppError`, `isAppError`).
  - `src/lib/adapters/index.ts` — Config-driven `TransportClient` (`TauriIpcClient` / `HttpApiClient`).
  - `src/lib/domain/index.ts` — Shared TypeScript domain types (`MinorUnits`, `Party`, `Product`, `Invoice`).
  - `src/lib/features/{dashboard,billing,inventory,parties,ledger,reports,settings}/index.ts` — Feature barrels.
  - `src/lib/components/index.ts` — Shared UI components barrel (`shadcn-svelte` + `bits-ui` pre-installed in `src/lib/components/ui/`: `badge`, `button`, `card`, `dialog`, `input`, `label`, `popover`, `select`, `separator`, `skeleton`, `table`, `tabs`, mapped to Stitch tokens in `src/app.css`).
- **Backend (`src-tauri/`):**
  - `src-tauri/migrations/0001_initial_schema.sql` — Initial SQLite schema (integer minor units, append-only ledger & reversal links).
  - `src-tauri/src/config/mod.rs` — Loads `config/app.config.json` + env overrides.
  - `src-tauri/src/db/{mod.rs,sqlite.rs,postgres.rs}` — Config-swappable `DbPool` (`sqlx` SQLite + Postgres) + `connect_sqlite_readonly` (`PRAGMA query_only = ON`).
  - `src-tauri/src/error/mod.rs`, `domain/mod.rs`, `services/mod.rs`, `commands/mod.rs` — Ready for Phase 1+ logic.
- **Verification Commands:** `npm test`, `npm run check`, `npm run build`, `cargo test --manifest-path src-tauri/Cargo.toml`, `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`.

---

## 10. Mandatory Application Updates, GitHub Review/PR Workflow & Release Rules

### 10.1 Mandatory Non-Disruptive Application Updates (While Working)

- **Mandatory Updates:** Every production desktop release MUST ship with in-app automatic update support (`tauri-plugin-updater` + `tauri-plugin-process` + signed `latest.json` on GitHub Releases). Running outdated versions in production is disallowed once a mandatory update is published.
- **Zero-Disruption While Working:** Update checks and downloads MUST run silently in the background while the user continues billing, editing inventory, or importing bills. Active unsaved state (billing cart, held bills, import rows, page filters) MUST be persisted so applying an update never causes data loss. Once downloaded, prompt the user to finish/save their active action and relaunch into the new version.

### 10.2 GitHub Issue, PR & No-Force-Push Review Rule (Strictly Enforced)

Every review finding, bug, or feature request MUST follow this exact GitHub workflow:

1. **Log Review Findings as GitHub Issues:** While reviewing code or testing a build, file every actionable issue on GitHub before/during remediation (`gh issue create --title "..." --body "..."`).
2. **Work on Feature/Fix Branches — Never Commit Directly to `main`:** Create a focused branch per issue/feature (`git checkout -b fix/issue-<N>-short-name`).
3. **Raise a Pull Request Linking the Issue:** Push the branch normally (`git push -u origin <branch>`) and open a PR (`gh pr create --base main --head <branch> --title "..." --body "Closes #<N>..."`).
4. **NEVER Force Push:** `git push --force`, `git push -f`, and `git push --force-with-lease` are **strictly forbidden** on `main` and shared PR branches. Resolve conflicts with a standard merge (`git fetch origin && git merge origin/main`) and push forward-only commits.
5. **Merge Cleanly via PR:** After all tests, `cargo clippy`, and independent cross-model review pass, merge via `gh pr merge <PR> --squash --delete-branch` (or `--merge --delete-branch`).
6. **Verify Latest Commands via Context7 / Official Docs:** When working with GitHub CLI (`gh`), GitHub Actions, or Tauri v2 updater APIs, check Context7 / official docs (`cli.github.com`, `v2.tauri.app`) for current flags and syntax rather than guessing deprecated flags.

### 10.3 Release Documentation Rule (Mandatory Before Tagging)

No release tag (`vX.Y.Z`) may be published without complete, up-to-date documentation:

- **`CHANGELOG.md`:** Document every user-visible feature, fix, linked GitHub issue/PR number, and breaking/migration note under the new version heading.
- **`README.md` & `WINDOWS.md`:** Keep installation, offline prerequisites, mandatory update behavior, and rebuild instructions accurate for the release.
- **`docs/RELEASE.md`:** Maintain the release runbook (signing keys, version bump checklist across `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, and GitHub Release creation).
- **GitHub Release Notes:** Publish structured release notes (from `CHANGELOG.md` / `--notes-file`) attached to the GitHub Release alongside installers and `latest.json`.
