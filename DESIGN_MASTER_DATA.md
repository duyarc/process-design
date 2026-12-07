# Master Data — Module Design Document

---

## Header Block

| Field | Value |
|---|---|
| **Module Name** | Master Data |
| **Status** | Active Development |
| **Document Version** | 1.0 |
| **Verified At Commit** | (2026-12-07) — System-wide `Date format` alignment (`DateInput` in `MasterRecordDrawer`, `formatMasterFieldValue` delegating `date` fields to `formatDateBySetting` with `SettingsContext.dateFormat` in `MasterDataHub`), Smart Master List Tab Sort (`sortMasterListsSmart` volume descending + `relation` parent–child pinning + `Partners → Companies` tie-breaker) & last-visited tab memory (`last_master_list_id`), lean 3-table Master Data starter schema (`Companies` 7 fields, `Signatories` 4 fields with `company` relation & `authorization`, `Partners` 8 fields), `MasterRecordDrawer` `initialValues` prefill, Master Data speed optimization (`GET /api/master-data/bootstrap`, `idx_master_records_list_active`, `swr_master_lists`/`swr_master_records`, lazy modals/drawers), `MasterDataHub` PA B Full-Width Single Hero Sheet, `masterDataUtils`, and `createMasterDataModule` verified against source |

### Quick File Index

| File | Role |
|---|---|
| [`src/components/master-data/MasterDataHub.tsx`](src/components/master-data/MasterDataHub.tsx) | Full-width Single Hero Sheet workspace with integrated Top List Strip (`.master-strip-tab`), unified `thead` records table, Trash link, Undo toast |
| [`src/components/master-data/MasterListSchemaModal.tsx`](src/components/master-data/MasterListSchemaModal.tsx) | Modal editor for creating/editing `MasterList` definitions and dynamic `MasterFieldDef[]` |
| [`src/components/master-data/MasterRecordDrawer.tsx`](src/components/master-data/MasterRecordDrawer.tsx) | Slide-over drawer for creating, viewing, and editing `MasterRecord` entries |
| [`src/utils/masterDataUtils.ts`](src/utils/masterDataUtils.ts) | Pure utilities: `slugifyMasterKey`, `getTitleFieldDef`, `extractRecordTitle`, `getVisibleTableFields`, `formatMasterFieldValue`, `validateMasterListSchema`, `validateMasterRecord`, `sortMasterListsSmart` |
| [`server/routes/masterData.cjs`](server/routes/masterData.cjs) | Express router (`createMasterDataModule`), lazy Postgres DDL + seed-once starter data, offline JSON fallback, Trash integration |
| [`src/types.ts`](src/types.ts) | Shared types: `MasterFieldType`, `MasterFieldDef`, `MasterList`, `MasterRecord` (**owning doc** for these types) |

> **Update rule:** Whenever any of the above files is modified in a session, update the "Verified At Commit" field and add an entry to the [Change Log](#7-change-log) at the bottom of this document. Cite symbol names, never line numbers.

---

## 1. Purpose & Scope

### What This Module Does
Master Data is the **shared business directory and entity repository** for reusable legal entities, counterparties, and service definitions across Contracts and Forms.

It lets authorized users:
- Manage dynamic **Master Lists** (`MasterList`) with custom field schemas (`text`, `textarea`, `number`, `currency`, `date`, `phone`, `email`, `select`, and lightweight `relation` references between lists).
- Maintain **Master Records** (`MasterRecord`) via a clean Master-Detail interface with instant search, single-select filtering, duplicate, soft-delete to unified Trash, and 4-second Undo toast.
- Start immediately with 3 lean pre-seeded business lists:
  1. **`Companies` (`companies`)**: Internal legal entities & bank payment accounts (7 fields; seeded with Farmnet Digital Advisory `mr_fda_01`).
  2. **`Signatories` (`signatories`)**: Authorized Party A signatories & powers of attorney linked via `company` (`relation` → `companies`) with `representative`, `position`, and optional `authorization` (4 fields; seeded with `mr_sig_fda_01`).
  3. **`Partners` (`partners`)**: Unified Customers & Suppliers list with `partner_type` (`Customer`, `Supplier`, `Both`), legal details, and Party B signatory fields (8 fields).

### What This Module Does NOT Do
- **Does not manage contract templates or contract documents** — handled by the upcoming Contracts module.
- **Does not manage user accounts or RBAC** — handled by Platform Shell (`AuthContext.tsx`, `UserManagement.tsx`).

---

## 2. User-Facing Features

- **Integrated Top List Strip (`MasterDataHub` — PA B):** Replaces the separate left rail with a compact horizontal `44px` `.master-strip-tab` switcher inside the top of the Single Hero Sheet, showing list names with quiet counts (`· N`), active `⋯` trigger (`Edit`, `Delete`) revealed via `.dashboard-more-trigger`, and a single inline `+` icon trigger for creating a new list.
- **Full-Width Records Sheet (`MasterDataHub`):** Uses right-aligned `DashboardToolbar bare` in standalone mode (`[Trash] | [All Types] [Search] [+]`, or hoists `All Types` and dynamic `onActiveListNameChange` placeholder into `Dashboard`'s unified top bar alongside `.toolbar-create-btn--accent` when `isEmbedded`) over a `minHeight: 340px` full-width `.paper-card` table displaying uppercase `thead` headers, proportional column widths (`getMasterColumnWidth`), `tabular-nums` alignment (`isTabularMasterField`), quiet hover `⋯` triggers (`.dashboard-more-trigger`), and calm `.empty-state-action-link` empty states.
- **Dynamic Schema Editor (`MasterListSchemaModal`):** Reorderable field rows, `onBlur` Vietnamese-safe key slugification (`slugifyMasterKey`), `select` comma-separated options, and `relation` target list picker.
- **Dynamic Record Drawer (`MasterRecordDrawer`):** 2-column form layout using `FormattedNumberInput` for numbers/currencies, `date` inputs, `select` and `relation` dropdowns, full-width `textarea`/title inputs, and optional `initialValues` prefill for contextual inline creation (e.g. pre-linking a new Signatory to the selected Company).

---

## 3. Data Model

Defined in [`src/types.ts`](src/types.ts):
- `MasterFieldType`: `'text' | 'textarea' | 'number' | 'currency' | 'date' | 'phone' | 'email' | 'select' | 'relation'`
- `MasterFieldDef`: `{ id, key, label, type, required?, isTitleField?, showInTable?, options?, targetListCode?, placeholder? }`
- `MasterList`: `{ id, code, name, description?, fields: MasterFieldDef[], sortOrder?, recordCount?, deletedAt?, deletedBy? }`
- `MasterRecord`: `{ id, listId, title, data: Record<string, string>, deletedAt?, deletedBy? }`

Database tables (created lazily by `ensureMasterDataSchema` in `server/routes/masterData.cjs`):
- `master_lists` (PK `id`, UNIQUE `code`, `fields` JSONB, `deleted_at`, `deleted_by`)
- `master_records` (PK `id`, FK `list_id` → `master_lists(id)` `ON DELETE CASCADE`, `data` JSONB, `deleted_at`, `deleted_by`)

---

## 4. API Surface (`/api/master-data`)

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/master-data/bootstrap` | Single-round payload returning active `lists` (with computed `recordCount`) and active `records` |
| `GET` | `/api/master-data/lists` | List active `MasterList` rows with active `recordCount` |
| `POST` | `/api/master-data/lists` | Create a new `MasterList` (409 on duplicate `code`) |
| `PUT` | `/api/master-data/lists/:id` | Update `MasterList` metadata/fields and re-sync record titles |
| `DELETE` | `/api/master-data/lists/:id` | Soft-delete `MasterList` (`deleted_at`, `deleted_by`) |
| `GET` | `/api/master-data/lists/:id/records` | List active records for a given `listId` |
| `GET` | `/api/master-data/records` | List all active records (optional `?listId=` or `?listCode=`) for `relation` resolution |
| `POST` | `/api/master-data/lists/:id/records` | Create a new `MasterRecord` |
| `PUT` | `/api/master-data/records/:id` | Update a `MasterRecord` |
| `DELETE` | `/api/master-data/records/:id` | Soft-delete a `MasterRecord` (`deleted_at`, `deleted_by`) |

---

## 5. Key Invariants

- **Vercel Lazy Schema & Seed-Once Guard:** `ensureMasterDataSchema()` runs lazily on every `/api/master-data/*` and `/api/trash/*` call and checks `SELECT COUNT(*) FROM master_lists` (including soft-deleted rows) so deleting all lists never auto-respawns starter data. Composite index `idx_master_records_list_active` accelerates per-list active record scans.
- **Single-Round Bootstrap, SWR Cache & Zero-Latency Tab Switching:** `MasterDataHub` hydrates immediately from `sessionStorage` (`swr_master_lists`, `swr_master_records`), revalidates via `GET /api/master-data/bootstrap` (falling back to `/lists` + `/records` on `404`), skips `/api/trash/count` when `isEmbedded`, filters `records` client-side from `allRecords` via `useMemo` (`0 ms` list tab switching without redundant `/lists/:id/records` fetches), and lazy-loads `MasterListSchemaModal` and `MasterRecordDrawer` on demand.
- **Stable Field Keying:** `MasterListSchemaModal` uses `field.id` as the React key and computes `slugifyMasterKey` on `onBlur` so Vietnamese IME typing never loses focus.
- **Relation Storage & Smart Tab Ordering:** `relation` fields store the target `MasterRecord.id` inside `data[field.key]` without SQL join tables. `MasterDataHub` orders Top List Strip tabs client-side via `sortMasterListsSmart` (root lists sorted by `recordCount DESC` with `Partners → Companies` tie-breaker, and child `relation` lists pinned immediately after their parent list), and remembers the last active tab in `localStorage` (`last_master_list_id`) when `?list=` is absent.

---

## 6. Known Design Constraints

- **Offline Mode:** When `DATABASE_URL` is absent, persistence uses `data/master_data.json`.
- **RBAC:** Write actions (`+ New`, `Edit`, `Duplicate`, `Delete`, `New list`) require `hasPermission('design_document')` in UI; backend endpoints are open like the rest of `server.cjs`.

---

## 7. Change Log

| Date | Commit | Change |
|---|---|---|
| 2026-12-04 | `CURRENT` | **Initial Master Data Module (Sprint 1):** Added `master_lists` & `master_records` schema, `server/routes/masterData.cjs` router + Trash integration, `MasterDataHub`, `MasterListSchemaModal`, `MasterRecordDrawer`, `masterDataUtils.ts`, and seeded `Companies`, `Partners`, and `Services` starter lists. |
| 2026-12-05 | `CURRENT` | **Embedded Hosting in `Contracts` Tab (`MasterDataHub.tsx`, `Dashboard.tsx`):** Added `isEmbedded`, `externalSearchQuery`, `onClearExternalSearch`, `createRecordTick`, and `onTrashChanged` props to `MasterDataHub` so it mounts cleanly inside `Dashboard`'s `Contracts` tab without duplicate toolbars. |
| 2026-12-05 | `CURRENT` | **URL Query Sync (`MasterDataHub.tsx`):** Mounted `MasterDataHub` at `/contracts/master-data` and synchronized `selectedListId` with `?list=:listId` via `useSearchParams` (`replace: true`) so F5 reload preserves the active list. |
| 2026-12-06 | `CURRENT` | **Hoisted `All Types` Filter, Icon `+` Toolbar & Calm Empty States (`MasterDataHub.tsx`, `Dashboard.tsx`):** Replaced `onSelectedListChange` with `externalSelectFilter`/`onExternalSelectFilterChange`/`onFilterMetaChange` so `All Types` sits inside `DashboardToolbar`'s right query cluster when embedded, converted `+` to a neutral `36×36px` `.toolbar-create-btn` icon, and removed verbose empty-state filler copy in favor of `.empty-state-action-link`. |
| 2026-12-06 | `CURRENT` | **PA B Full-Width Single Hero Sheet & Top List Strip (`MasterDataHub.tsx`, `Dashboard.tsx`, `DashboardToolbar.tsx`, `src/index.css`):** Replaced the 2-column split cards with a single `minHeight: 340px` full-width sheet featuring an integrated `.master-strip-tab` Top List Strip + inline `+` trigger, unified uppercase `thead`, proportional widths (`getMasterColumnWidth`) & `tabular-nums` (`isTabularMasterField`), quiet `.dashboard-more-trigger` actions, upright `.dashboard-toolbar-search` context placeholder (`onActiveListNameChange`), and `.toolbar-create-btn--accent` CTA. |
| 2026-12-06 | `CURRENT` | **Master Data Load Optimization (`server/routes/masterData.cjs`, `MasterDataHub.tsx`):** Added `GET /api/master-data/bootstrap` & `idx_master_records_list_active`, removed redundant second-round `/lists/:id/records` & embedded `/api/trash/count` fetches via `useMemo`-filtered `allRecords`, added `sessionStorage` SWR (`swr_master_lists`, `swr_master_records`), and lazy-loaded `MasterListSchemaModal` & `MasterRecordDrawer`. |
| 2026-12-07 | `CURRENT` | **Lean 3-Table Schema & Relation Prefill (`server/routes/masterData.cjs`, `MasterRecordDrawer.tsx`):** Split Party A signatories out of `Companies` (7 fields) into `Signatories` (4 fields with `company` `relation` → `companies` & optional `authorization`), streamlined `Partners` (8 fields), removed unused `Services` starter seed, and added `initialValues` support on `MasterRecordDrawer`. |
| 2026-12-07 | `CURRENT` | **Smart Volume & Relation-Pinned Tab Sort (`masterDataUtils.ts`, `MasterDataHub.tsx`):** Added cycle-safe `sortMasterListsSmart` sorting root lists by `recordCount DESC` (`Partners → Companies` tie-breaker) while pinning `relation` child lists immediately after their parent, plus `last_master_list_id` `localStorage` memory when no `?list=` query param is set. |
| 2026-12-07 | `CURRENT` | **System-Wide `Date format` Alignment (`masterDataUtils.ts`, `MasterDataHub.tsx`, `MasterRecordDrawer.tsx`):** Replaced `<input type="date">` in `MasterRecordDrawer` with `DateInput` and routed `formatMasterFieldValue` `date` display through `formatDateBySetting` using `SettingsContext.dateFormat`. |
