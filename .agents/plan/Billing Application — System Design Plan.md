# Billing Application — System Design Plan

*Inventory • Billing • Creditors • Debtors — cross-platform, sync-first*

## Scope

This is a single-tenant app — one business per install, not multi-tenant from day one. Windows ships first; staying on Tauri/Rust keeps macOS and Linux builds a later, low-cost addition rather than a rewrite. It's hybrid: fully usable offline, syncing to the central database whenever a connection is available.

## 1. Core Modules

- **Inventory** — items, stock levels, stock movements, low-stock alerts
- **Billing / Invoicing** — sales invoices, purchase bills, tax handling
- **Creditors** — suppliers you owe (accounts payable)
- **Debtors** — customers who owe you (accounts receivable)
- **Payments & Ledger** — every money movement, tied to a party and an invoice
- **Reports & Dashboard** — sales, stock, outstanding dues, at a glance
- **Users & Roles** — cashier, accountant, admin
- **Settings** — tax rates, company profile, invoice numbering

## 2. Core Entities

| Entity | Purpose | Key fields |
| --- | --- | --- |
| Party | Unifies customer & supplier (type flag) | name, type, contact, opening balance |
| Product | Inventory item | SKU, name, unit, tax rate, reorder level |
| StockMovement | Every stock change | product, qty, direction, reason, ref (invoice/bill id) |
| Invoice | Sale to a customer | party, lines, tax, total, status |
| PurchaseBill | Purchase from a supplier | party, lines, tax, total, status |
| Payment | Money in/out against a party | party, amount, direction, method, linked invoice/bill |
| LedgerEntry | Running balance per party | party, debit, credit, running balance |
| User | App user | name, role, permissions |

Treating customers and suppliers as one `Party` table (with a type flag) keeps creditor/debtor logic symmetric — same ledger engine, just opposite sign.

## 3. Architecture

**Shape:** thin client (web/desktop/mobile) ↔ sync layer ↔ central Postgres, with a local SQLite cache on each client for offline use.

**Why an append-only ledger fits here:** billing events (new invoice, new payment, stock movement) are almost always *additive*, not edits to shared state. That makes sync much easier — two devices creating invoices offline rarely conflict, because they're both just adding new rows. Keep:

- Client-generated UUIDs for every record (so offline creation never collides)
- A separate, server-assigned sequential **display number** (e.g. "INV-0042") given only once the record syncs — this avoids duplicate invoice numbers across offline devices
- Edits/deletes modeled as new reversal entries, not destructive updates (gives you an audit trail for free)

**Sync approach options, roughly in order of effort:**

1. Simple: local cache + a sync queue of pending operations, pushed to the server when online, server is the source of truth
2. Offline-first with conflict resolution: tools like ElectricSQL, PowerSync, or a CRDT library (Yjs/Automerge) for true multi-device offline editing
3. Fully custom event-sourcing: every change is an event in an append-only log; current state is a projection — most robust for a ledger-heavy app, but more work upfront

Given billing's additive nature, **option 1 or 2** is enough for most of this; you don't need full CRDTs unless you expect frequent simultaneous edits to the *same* record.

**Windows packaging:** since this ships as a Windows install, the Rust backend can run inside the same Tauri shell — no separate server process needed for a single-machine setup. Package it as an MSI/NSIS installer via Tauri's bundler; add a standalone Rust server (same codebase) only once multiple Windows machines need to sync against a shared Postgres instance.

## 4. Suggested Tech Stack

| Layer | Choice | Why |
| --- | --- | --- |
| Frontend | React or Svelte + Tailwind | Fast to build, matches your UI/UX background |
| Desktop wrapper | Tauri (not Electron) | Lightweight, Rust-based, bundles cleanly into a Windows installer (MSI/NSIS) — pairs directly with a Rust backend |
| Backend | Rust (Axum or Actix-web) | One language (Rust) across backend and desktop; pairs directly with the Tauri shell for a single Windows installer |
| Database | Postgres (server) + SQLite (client cache) | Postgres for integrity/reporting, SQLite for offline speed |
| Sync | ElectricSQL / PowerSync, or a custom queue-based sync | See architecture section above |
| Auth | JWT + RBAC | Standard, easy to extend to more roles later |

## 5. Key Workflows

- **Create sale invoice** → deduct stock (StockMovement) → create debtor LedgerEntry → queue for sync
- **Record a payment** → update party's running balance → link to the invoice/bill it settles
- **Low stock** → background check against reorder level → dashboard alert
- **Two devices invoice offline at once** → both get local UUIDs + temporary numbers → on sync, server assigns final sequential numbers in arrival order → no collision

## 6. UX Principles — advanced yet simple

- **Progressive disclosure:** default invoice screen is bare-bones (party, items, total); discounts, split payments, tax breakdowns sit behind an "Advanced" toggle
- **Keyboard-first entry** for the billing counter — a cashier shouldn't need a mouse
- **One dashboard, three numbers:** today's sales, low-stock count, overdue debtor amount — everything else is a click away
- **Undo over confirm dialogs** where safe (e.g. an invoice edit creates a reversible reversal entry rather than blocking with a popup)

## 7. Non-functional Requirements

- Must work offline and sync later without data loss
- Ledger must always balance (double-entry discipline, even if the UI hides it)
- Full audit trail — nothing is hard-deleted
- Role-based permissions (a cashier shouldn't see cost prices or edit past invoices)

## 8. Phased Roadmap

| Phase | Scope |
| --- | --- |
| 1 — MVP | Inventory + billing, single device, no sync |
| 2 | Add creditors/debtors + basic reports |
| 3 | Multi-device sync |
| 4 | Multi-user roles, advanced reports, full offline conflict handling |
