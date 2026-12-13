# Final Architecture Plan: Chat Persistence, SSE Streaming, Solid SQL Verification & Native Android Core

> **Status:** Final Architecture for User Approval — **Implementation NOT started**  
> **Scope:** Dedicated `chat.db` (Keyset Pagination + FTS5 Search), Resilient SSE Streaming + Port Fallback, Honest Tiered SQL Data-Accuracy Verification, Preserved Ponytail + Goldenfish Audit Record, and Shared Rust Core for **True Native Android (Kotlin + Jetpack Compose, Zero WebView)**.

---

## 1. Chat Persistence Architecture (Evaluation & Recommendation)

### Storage Options Trade-Off Matrix

| Option | Consistency & Reliability | Scalability | Pagination & Search | SSE Streaming Fit | Cost & Ops | Future Extension |
|---|---|---|---|---|---|---|
| **A. Same `billing.db` (SQLite)** | High (ACID), **but** chat streaming shares WAL & lock contention with live Billing Counter `BEGIN IMMEDIATE` saves and bloats financial backups. | Good locally; mixes ephemeral chat logs with immutable financial audit trails. | Excellent (indexes + FTS5). | Risk of `SQLITE_BUSY` competing with invoice saves. | $0, zero ops. | Medium (harder to separate chat retention from financial retention). |
| **B. Dedicated `chat.db` (Local SQLite + WAL + FTS5)** *(Recommended)* | **Highest isolation:** ACID WAL transactions completely isolated from `billing.db` — chat crashes or purges never touch financial records. | Scales to 100k+ messages locally (< 50 MB); reuses `sqlx` already in Rust. | **Best local:** Keyset cursor pagination + **FTS5** (`unicode61 remove_diacritics 0`) + `LIKE` fallback for Tamil substrings & hyphenated SKUs. | **Ideal:** Zero lock contention with `billing.db` during SSE streaming. | **$0**, zero daemon, single file in `app_data_dir()`. | **High:** Clean `src-tauri/src/db/chat.rs` module; sync adapter can be added later without UI changes. |
| **C. Append-Only JSONL / Flat Files** | Weak (partial writes on crash; no ACID updates). | Poor beyond a few thousand messages. | Poor (linear scan). | Hard to transition `streaming` → `completed`/`aborted`. | $0, zero ops. | Low. |
| **D. Remote PostgreSQL / Cloud DB** | High online, **fails offline** (breaks offline-first retail requirement). | Highest multi-branch scale. | Excellent (`tsvector` + keyset). | Stalls offline. | Monthly hosting + internet required. | Wrong primary store for offline-first desktop/mobile. |

### Recommended Choice: **Option B — Dedicated Local SQLite (`<app_data_dir>/chat.db`, WAL Mode + FTS5)**

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS chat_sessions (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    language TEXT NOT NULL DEFAULT 'en',
    pinned INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY NOT NULL,
    session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    status TEXT NOT NULL CHECK (status IN ('streaming', 'completed', 'error', 'aborted')),
    prompt_text TEXT NOT NULL DEFAULT '',
    summary_text TEXT NOT NULL DEFAULT '',
    sql_text TEXT NOT NULL DEFAULT '',
    metrics_json TEXT NOT NULL DEFAULT '[]',
    source_rows_json TEXT NOT NULL DEFAULT '[]',   -- Initial 50 preview rows (full set paged live via sql_text)
    eval_json TEXT NOT NULL DEFAULT '{}',          -- Tiered verification report (data-verified | structurally-checked | failed)
    model_used TEXT NOT NULL DEFAULT 'offline',
    created_at TEXT NOT NULL,
    UNIQUE(session_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_chat_sessions_list
    ON chat_sessions(pinned DESC, updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_chat_messages_cursor
    ON chat_messages(session_id, seq DESC);

CREATE VIRTUAL TABLE IF NOT EXISTS chat_messages_fts USING fts5(
    prompt_text,
    summary_text,
    sql_text,
    content='chat_messages',
    content_rowid='rowid',
    tokenize='unicode61 remove_diacritics 0'
);

CREATE TRIGGER IF NOT EXISTS chat_messages_ai AFTER INSERT ON chat_messages BEGIN
    INSERT INTO chat_messages_fts(rowid, prompt_text, summary_text, sql_text)
    VALUES (new.rowid, new.prompt_text, new.summary_text, new.sql_text);
END;

CREATE TRIGGER IF NOT EXISTS chat_messages_ad AFTER DELETE ON chat_messages BEGIN
    INSERT INTO chat_messages_fts(chat_messages_fts, rowid, prompt_text, summary_text, sql_text)
    VALUES ('delete', old.rowid, old.prompt_text, old.summary_text, old.sql_text);
END;

CREATE TRIGGER IF NOT EXISTS chat_messages_au
AFTER UPDATE OF prompt_text, summary_text, sql_text ON chat_messages BEGIN
    INSERT INTO chat_messages_fts(chat_messages_fts, rowid, prompt_text, summary_text, sql_text)
    VALUES ('delete', old.rowid, old.prompt_text, old.summary_text, old.sql_text);
    INSERT INTO chat_messages_fts(rowid, prompt_text, summary_text, sql_text)
    VALUES (new.rowid, new.prompt_text, new.summary_text, new.sql_text);
END;
```

- **Chat Pagination:** Keyset cursor on `(pinned DESC, updated_at DESC, id DESC)` for sessions (20/page) and `seq < before_seq` for messages (25/page).
- **Chat Search:** Quoted FTS5 prefix search (`"term"*`) paginated by `m.rowid DESC` + automatic parameterized `LIKE '%q%'` fallback for `< 3`-char queries, Tamil substrings, hyphenated SKUs (`PVC-1IN`), and `chat_sessions.title`.

---

## 2. SSE Streaming, Recovery & Port Management

### Port Management (Collision-Safe Strategy)
1. **Primary Bind:** Attempt `TcpListener::bind("127.0.0.1:8787")` first.
2. **Reserved Range Fallback:** On `AddrInUse`, probe `127.0.0.1:8788` through `127.0.0.1:8797` sequentially (10 deterministic fallback ports).
3. **Explicit CSP Allowlist:** `src-tauri/tauri.conf.json` `connect-src` explicitly lists `http://127.0.0.1:8787` … `http://127.0.0.1:8797` (avoiding `127.0.0.1:*` wildcard bugs in WKWebView/WebKitGTK), with strict origin-checked CORS in `axum`.
4. **Ultimate Safety Net:** If all 11 ports (`8787..=8797`) are occupied, seamlessly route streaming through Tauri v2 `tauri::ipc::Channel` with identical event payloads so streaming **never** fails to start.
5. **Discovery & Auth:** `get_agent_stream_config` IPC returns `{ mode: "sse" | "channel", baseUrl, token }` (256-bit per-launch `X-Agent-Token`). Frontend consumes SSE via `fetch()` + `ReadableStream` + `AbortController` (never `EventSource` or `?token=` URLs), and `axum` enforces `auth::ensure_authenticated(&billing_db)`.

### SSE Recovery & Zero Stuck `streaming` Messages
1. **User Cancel / Client Disconnect:**
   - Frontend calls `AbortController.abort()` (or closes window/navigates away).
   - `axum` stream holds a `Drop` guard wired to a `tokio_util::sync::CancellationToken`: dropping the HTTP response immediately cancels the in-flight Ollama/SQL future and atomically transitions the `chat_messages` row to `status = 'aborted'`, preserving any already-verified SQL/rows + a **Retry** action.
2. **App Crash / Force Kill / Power Loss:**
   - On every startup (`db::chat::recover_interrupted_messages()`), Rust executes an atomic sweep before serving any UI:
     ```sql
     UPDATE chat_messages
     SET status = 'aborted',
         summary_text = CASE
             WHEN summary_text = '' THEN 'Generation interrupted before completion.'
             ELSE summary_text
         END
     WHERE status = 'streaming';
     ```
   - Guarantees **zero permanently stuck `streaming` rows**.
3. **Heartbeat & Hard Deadlines:**
   - Emits `: keep-alive\n\n` every `15s`; enforces hard deadlines (`60s` LLM generation, `3s` SQLite execution). On timeout, commits `status = 'error'` with a sanitized retryable error.

### Typed SSE Event Sequence (`POST /api/agent/sessions/:id/ask`)
1. `event: stage` — `{"stage": "generating_sql" | "verifying_sql" | "executing" | "summarizing"}`
2. `event: sql` — `{"sql": "<prettified SELECT>"}`
3. `event: rows` — `{"columns": [...], "rows": [...], "formattedRows": [...], "pageSize": 50, "offset": 0, "hasMore": true, "truncatedAtCap": false}`
4. `event: eval` — `{"tier": "data-verified" | "structurally-checked" | "failed", "passedCount": N, "totalCount": M, "checks": [...]}`
5. `event: delta` — validated summary text (checked by Gate 4 **before** emitting so hallucinated numbers never flash on screen)
6. `event: done` — `{"messageId": "...", "status": "completed"}`

---

## 3. SQL Result Pagination vs. Full-Dataset Aggregations

- **Full-Dataset Aggregations & KPIs (NEVER truncated):**
  - Any aggregate query (`SUM`, `COUNT`, `AVG`, `GROUP BY`, KPI cards, dashboard widgets) executes over **100% of matching rows** in SQLite. `LIMIT` is never applied before aggregation.
- **Incremental Pagination for Large Tabular Result Sets:**
  - Row-listing queries (detail tables, invoice lists, stock movements, Source Rows receipts) are paginated incrementally via a dedicated IPC command `fetch_query_page(messageId, offset, pageSize)`:
    - Rust re-validates the stored `sql_text` through Gates 1–2 and executes:
      ```sql
      SELECT * FROM (<validated_select_without_trailing_semicolon>) AS _paged
      LIMIT ?1 OFFSET ?2
      ```
    - Fetches `pageSize + 1` (default `50 + 1`) to compute exact `hasMore: boolean` without an extra `COUNT(*)` scan.
    - Hard safety cap of `5,000` total browsable rows per ad-hoc query (`truncatedAtCap: true` banner if reached), while keeping `chat_messages.source_rows_json` compact (first `50` rows persisted; pages 2+ loaded incrementally on click).

---

## 4. Solid SQL Prompt & Honest Tiered Verification

### Model-Agnostic System Prompt (Pass 1 SQL-Only JSON)
- **Pass 1:** Outputs strictly `{"intent": "query" | "out_of_scope", "sql": "SELECT ..."}` (high validity on `qwen2.5:1.5b/3b/7b` and any user-selected Ollama model).
- **Schema + Cardinality + Anti-Fan-Out + Reversal Rules:**
  - Pre-aggregate each `1:N` child (`stock_movements`, `invoice_lines`, `payments`, `ledger_entries`) in its own CTE before joining to `products` / `parties`.
  - Never `SUM(invoices.grand_total_minor)` when joined to `invoice_lines` or `payments`.
  - `invoices`: active = `status = 'posted' AND reversal_of_id IS NULL AND id NOT IN (SELECT reversal_of_id FROM invoices WHERE reversal_of_id IS NOT NULL)`; use `COALESCE(display_number, id)`.
  - `payments`: `CHECK (amount_minor > 0)` → reversals are positive → must exclude BOTH `reversal_of_id IS NOT NULL` and reversed originals.
  - `invoice_lines`: no `status` column; `line_total_minor` is tax-inclusive (`gst.total_minor`) → always join active `invoices`.
  - `stock_movements`: signed deltas → `COALESCE(SUM(quantity_delta), 0)` over **all** rows (do NOT exclude `reversal_of_id`).
  - `parties` + `ledger_entries`: `FROM parties p LEFT JOIN ledger_entries le ON le.party_id = p.id GROUP BY p.id`, balance = `p.opening_balance_minor + COALESCE(SUM(le.debit_minor - le.credit_minor), 0)`.

### Honest 3-Tier Verification Classification (Never Over-Claim Accuracy)

| Tier | UI Badge | Criteria Required | Dashboard Pinning |
|---|---|---|---|
| **`data-verified`** | Green: **Data Verified** | Passed Gates 1, 2, 4, 5 **AND** Gate 3 independently cross-checked the numeric output against canonical Rust ledger/inventory totals (`db::billing` / `db::inventory`) or golden invariant math. | Allowed directly. |
| **`structurally-checked`** | Blue/Amber: **SQL Checked · Review Rows** | Ad-hoc/custom query passed Gate 1 (read-only sandbox + execution timeout), Gate 2 (AST table/RBAC allowlist + anti-fan-out + reversal rules), and Gate 4 (normalized numeric grounding), **but has no independent ground-truth oracle** for its custom filter/grouping. | Allowed with explicit *"Custom SQL — verify Source Rows"* label. |
| **`failed`** | Red: **Verification Failed** | Failed read-only, table/RBAC allowlist, fan-out lint, timeout, or numeric grounding check. | **Blocked.** |

### 8-Trap Golden Ground-Truth Eval Suite (`src-tauri/tests/sql_accuracy_eval.rs`)
Runs candidate SQL from Qwen / any Ollama model against a seeded SQLite fixture and asserts **exact row-set & numeric equality** against independently computed Rust ground truth across:
1. Cartesian fan-out (`products` × 4 `stock_movements` × 3 `invoice_lines`).
2. Invoice header × line multiplication (3-line invoice `SUM(grand_total_minor)`).
3. Reversed invoice count (`INV-2` `'posted'` + `REV-2` `'reversed'`).
4. Positive payment reversal (`CHECK amount_minor > 0` 2× double-count trap).
5. Stock reversal filter error (filtering `reversal_of_id IS NULL` on `stock_movements`).
6. Tax-inclusive `invoice_lines.line_total_minor` vs `quantity * unit_price_minor`.
7. Zero-movement `NULL` product (`INNER JOIN` drop).
8. Duplicate party names (`GROUP BY parties.id`), `NULL` `display_number`, and integer `/ 100` truncation.

---

## 5. Preserved Ponytail + Goldenfish Independent Audit Record

### Goldenfish Findings (Data Accuracy, Edge Cases & Security)
- **[CRITICAL-1] CSP & CORS Block on `127.0.0.1:0` + `EventSource` Auth Header:** Fixed by binding `127.0.0.1:8787..8797` with explicit CSP allowlist, origin-checked CORS, and `fetch()` + `ReadableStream`.
- **[CRITICAL-2] Missing FTS5 Triggers & Tamil/SKU Query Traps:** Fixed by adding `AFTER INSERT/UPDATE/DELETE` triggers, `tokenize='unicode61 remove_diacritics 0'`, quoted prefix sanitization, and parameterized `LIKE` fallback.
- **[CRITICAL-3] Missing Table Allowlist, RBAC & Auth Session Check:** Fixed by `sqlparser` AST allowlist (blocking `users`, `otp_challenges`, `auth_sessions`, `app_settings`, `sync_queue`, `sqlite_*`), masking/blocking `cost_price_minor` for `cashier` / Safe Mode, and requiring `auth::ensure_authenticated(&billing_db)`.
- **[CRITICAL-4] Real Schema Reversal Mismatches (`payments`, `invoice_lines`, `invoices`, `display_number`):** Fixed all 4 rules and Trap 3 (`status = 'reversed'`) to match `0001_initial_schema.sql` & `db/billing.rs`.
- **[HIGH-1..4] & [MEDIUM-1]:** Fixed SQLite execution timeout (`progress_handler`/interrupt vs `busy_timeout`), normalized Gate 4 pre-emit verification, simplified Pass-1 JSON to `{"intent", "sql"}`, added `(pinned DESC, updated_at DESC, id DESC)` index, and resolved `chat.db` via `app_data_dir()`.

### Ponytail Findings (Simplicity & YAGNI)
- Keep chat CRUD, pagination, search, pin, and delete as `#[tauri::command]` handlers — do NOT duplicate REST endpoints in `axum`.
- Cut in-memory `Last-Event-ID` stream registry (local queries finish in `<50ms`; startup recovery + `AbortController` handle disconnects/crashes cleanly).
- Cut premature `ChatRepository` async trait — use concrete `src-tauri/src/db/chat.rs` on `SqlitePool`.
- Keep LLM prose optional; always render verified SQLite metrics & Source Rows deterministically first.

### Audit Disagreement & Resolution
- **Disagreement:** Ponytail preferred pure `tauri::ipc::Channel` over adding `axum` (zero ports/CORS/CSP complexity), while the user explicitly requires **SSE** (and Goldenfish identified CSP/CORS/port-collision risks with HTTP SSE).
- **Resolution:** Run **one minimal `axum` SSE route** (`POST /api/agent/sessions/:id/ask`) with `8787..8797` port fallback + `tauri::ipc::Channel` safety net, while keeping all chat CRUD/pagination/search in `#[tauri::command]`.

---

## 6. True Native Android Architecture (Zero WebView)

Tauri Mobile (`tauri android`) wraps SvelteKit inside Android `WebView` — which does **not** meet the requirement for a **true native Android application**.

### Recommended Cross-Platform Workspace Split (Shared Rust Core + Native Android UI)
```
Billing/
├── crates/billing-core/        # Pure Rust shared core (zero Tauri UI dependency):
│                               #   • SQLite billing.db & chat.db (sqlx + migrations)
│                               #   • GST engine, Auth/OTP, Parallel Hold Bills
│                               #   • Solid SQL Prompt + 5-Gate Verifier + Golden Eval
│                               #   • UniFFI bindings (uniffi) → auto-generated Kotlin API
├── src-tauri/                  # Windows & Linux Desktop shell (Tauri 2 + SvelteKit + axum SSE)
│                               #   depends on `billing-core`
└── android-native/             # True Native Android App (Kotlin + Jetpack Compose + Material 3)
                                #   • Zero WebView
                                #   • Links `libbilling_core.so` (arm64-v8a / armeabi-v7a via cargo-ndk)
                                #   • Native Kotlin Flow streaming directly from `billing-core`
                                #   • Native CameraX barcode scanning & Android Push Notifications
```

- **Key Benefit:** 100% of financial math (`i64` paise), append-only SQLite invariants, Auth/Safe-Mode, and SQL/Eval logic live in **one audited Rust crate (`billing-core`)** — Desktop (Windows/Linux) and Native Android (Jetpack Compose) can never drift on GST, stock, or ledger numbers.
- **Phased Execution Order (once approved):**
  - **Phase A:** Chat Persistence (`chat.db` + FTS5 + pagination/search) + Resilient SSE (`8787..8797` + crash/abort recovery) + Incremental SQL Result Pagination + Solid SQL Prompt + 3-Tier Verification + 8-Trap Golden Eval Suite.
  - **Phase B:** Extract `crates/billing-core` with UniFFI bindings and scaffold the native **Kotlin + Jetpack Compose** Android app (`android-native/`) + update `.github/workflows/release.yml` to build native Android APK alongside Windows & Linux desktop installers.
