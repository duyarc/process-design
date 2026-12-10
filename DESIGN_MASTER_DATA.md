# Master Data — Module Design Document

---

## Header Block

| Field | Value |
|---|---|
| **Module Name** | Master Data |
| **Status** | Active Development |
| **Document Version** | 1.0 |
| **Verified At Commit** | (2026-12-10) — Top-toolbar `[+]` Record Creation CTA (`createRecordTick` → `openNewRecordDrawer` / empty `MasterListSchemaModal` fallback) paired with sticky bottom `+ New` row (`MasterDataHub.tsx` & `Dashboard.tsx`); `MasterDataHub` table header parity (`0.78rem` Title Case `thead` aligned with system sheets); `People` organization-derived Role filter (`Company` / `Partner` / `Individual` via `classifyPersonRole` & `MasterFilterMeta` in `masterDataUtils.ts` & `MasterDataHub.tsx`) and unified `DashboardToolbar` query popover; Standardized symmetric 3-field Bank Account block (`bank_account_number`, `bank_name`, `bank_branch` with matching `text` type & VN placeholders), `Organizations.phone` (`type: 'phone'`), and `People.date_of_birth` (`type: 'date'`) across `STARTER_MASTER_LISTS` in `server/routes/masterData.cjs`, live PostgreSQL `master_lists`, and `CONTRACT_FIELD_ALIAS_MAP` in `contractUtils.ts`; Removed record count suffix (`· N`) from `MasterDataHub` Top List Strip tabs (`.master-strip-tab`); **Direction 1 Pure 2-Table Master Data (`Organizations` + `People`)**: consolidated `Companies`/`Partners` into `Organizations` (`org_type: Internal | Customer | Supplier | Both`) and converted `Signatories` into `People` (`organization` optional `relation → organizations`, zero `Internal/External` flag, supporting independent individuals) in `server/routes/masterData.cjs` & `masterDataUtils.ts`, Phone validation (`isValidPhoneNumber`, `sanitizePhoneInput`) in `validateMasterRecord` & `MasterRecordDrawer` (`type="tel"`, `inputMode="tel"`, `onBlur` error feedback), PA 2B `MasterDataHub` Sticky Bottom `+ New` row (`.master-sticky-add-row` / `.master-sticky-add-btn`, `overflow: clip`, `stickyBarStuck` sentinel), quiet `+ List` strip button, and `Search-to-Create` prefill (`openNewRecordDrawer`); System-wide `Date format` alignment, Smart Master List Tab Sort (`sortMasterListsSmart`), `MasterRecordDrawer` `initialValues` prefill, Master Data speed optimization (`GET /api/master-data/bootstrap`, `idx_master_records_list_active`, `swr_master_lists`/`swr_master_records`), and `MasterDataHub` PA B Single Hero Sheet verified against source |

### Quick File Index

| File | Role |
|---|---|
| [`src/components/master-data/MasterDataHub.tsx`](src/components/master-data/MasterDataHub.tsx) | Full-width Single Hero Sheet workspace with integrated Top List Strip (`.master-strip-tab`), unified `thead` records table, Trash link, Undo toast |
| [`src/components/master-data/MasterListSchemaModal.tsx`](src/components/master-data/MasterListSchemaModal.tsx) | Modal editor for creating/editing `MasterList` definitions and dynamic `MasterFieldDef[]` |
| [`src/components/master-data/MasterRecordDrawer.tsx`](src/components/master-data/MasterRecordDrawer.tsx) | Slide-over drawer for creating, viewing, and editing `MasterRecord` entries |
| [`src/utils/masterDataUtils.ts`](src/utils/masterDataUtils.ts) | Pure utilities: `slugifyMasterKey`, `getTitleFieldDef`, `extractRecordTitle`, `getVisibleTableFields`, `formatMasterFieldValue`, `validateMasterListSchema`, `validateMasterRecord`, `sortMasterListsSmart`, `classifyPersonRole`, `MasterFilterMeta`, `PersonRoleFilterValue` |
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
- Start immediately with 2 normalized relational business lists (deriving internal vs external roles strictly from `Organizations.org_type` without redundant flags on `People`):
  1. **`Organizations` (`organizations`)**: Internal legal entities (`org_type: 'Internal'`) and external counterparties (`Customer`, `Supplier`, `Both`), 10 fields (`company_name`, `org_type`, `tax_code`, `issued_by`, `issued_date`, `address`, `phone`, `bank_account_number`, `bank_name`, `bank_branch`; seeded with Farmnet Digital Advisory `mr_fda_01`).
  2. **`People` (`people`)**: Individuals, authorized signatories, and organization contacts (15 fields including `full_name`, optional `organization` `relation` → `organizations`, `position`, `phone`, `email`, `date_of_birth`, `id_number`, `id_issued_date`, `id_issued_by`, `tax_code`, `address`, `bank_account_number`, `bank_name`, `bank_branch`, `authorization`; seeded with `mr_sig_fda_01`). Leaving `organization` blank represents an independent individual counterparty.

### What This Module Does NOT Do
- **Does not manage contract templates or contract documents** — handled by the upcoming Contracts module.
- **Does not manage user accounts or RBAC** — handled by Platform Shell (`AuthContext.tsx`, `UserManagement.tsx`).

---

## 2. User-Facing Features

- **Integrated Top List Strip (`MasterDataHub` — PA B):** Replaces the separate left rail with a compact horizontal `44px` `.master-strip-tab` switcher inside the top of the Single Hero Sheet, showing clean list names without count badges, active `⋯` trigger (`Edit`, `Delete`) revealed via `.dashboard-more-trigger`, and a quiet text-labeled `+ List` trigger for creating a new list.
- **Full-Width Records Sheet & Sticky Bottom `+ New` Row (`MasterDataHub` — PA 2B):** Pairs the unified Top Toolbar `[+]` record creation button (`createRecordTick` → `openNewRecordDrawer`, falling back to `MasterListSchemaModal` if no list exists) with a `minHeight: 340px`, `overflow: clip` `.paper-card` table displaying standard Title Case `0.78rem` `thead` headers, proportional column widths (`getMasterColumnWidth`), `tabular-nums` alignment (`isTabularMasterField`), quiet hover `⋯` triggers (`.dashboard-more-trigger`), a static `+ New` sticky bottom footer row (`.master-sticky-add-row`, pinned to viewport bottom with `is-stuck` shadow when long), and `Search-to-Create` empty states (`+ Add "<query>"` prefilling `MasterRecordDrawer` via `openNewRecordDrawer`).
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
- **Relation Storage & Smart Tab Ordering:** `relation` fields store the target `MasterRecord.id` inside `data[field.key]` without SQL join tables. `MasterDataHub` orders Top List Strip tabs client-side via `sortMasterListsSmart` (root lists sorted by `recordCount DESC` with `Organizations → People` tie-breaker, and child `relation` lists pinned immediately after their parent list), and remembers the last active tab in `localStorage` (`last_master_list_id`) when `?list=` is absent.

---

## 6. Known Design Constraints

- **Offline Mode:** When `DATABASE_URL` is absent, persistence uses `data/master_data.json`.
- **RBAC:** Write actions (`+ New`, `Edit`, `Duplicate`, `Delete`, `New list`) require `hasPermission('design_document')` in UI; backend endpoints are open like the rest of `server.cjs`.

---

## 7. Change Log

| Date | Commit | Change |
|---|---|---|
| 2026-12-05 | `CURRENT` | **Embedded Hosting in `Contracts` Tab (`MasterDataHub.tsx`, `Dashboard.tsx`):** Added `isEmbedded`, `externalSearchQuery`, `onClearExternalSearch`, `createRecordTick`, and `onTrashChanged` props to `MasterDataHub` so it mounts cleanly inside `Dashboard`'s `Contracts` tab without duplicate toolbars. |
| 2026-12-05 | `CURRENT` | **URL Query Sync (`MasterDataHub.tsx`):** Mounted `MasterDataHub` at `/contracts/master-data` and synchronized `selectedListId` with `?list=:listId` via `useSearchParams` (`replace: true`) so F5 reload preserves the active list. |
| 2026-12-06 | `CURRENT` | **Hoisted `All Types` Filter, Icon `+` Toolbar & Calm Empty States (`MasterDataHub.tsx`, `Dashboard.tsx`):** Replaced `onSelectedListChange` with `externalSelectFilter`/`onExternalSelectFilterChange`/`onFilterMetaChange` so `All Types` sits inside `DashboardToolbar`'s right query cluster when embedded, converted `+` to a neutral `36×36px` `.toolbar-create-btn` icon, and removed verbose empty-state filler copy in favor of `.empty-state-action-link`. |
| 2026-12-06 | `CURRENT` | **PA B Full-Width Single Hero Sheet & Top List Strip (`MasterDataHub.tsx`, `Dashboard.tsx`, `DashboardToolbar.tsx`, `src/index.css`):** Replaced the 2-column split cards with a single `minHeight: 340px` full-width sheet featuring an integrated `.master-strip-tab` Top List Strip + inline `+` trigger, unified uppercase `thead`, proportional widths (`getMasterColumnWidth`) & `tabular-nums` (`isTabularMasterField`), quiet `.dashboard-more-trigger` actions, upright `.dashboard-toolbar-search` context placeholder (`onActiveListNameChange`), and `.toolbar-create-btn--accent` CTA. |
| 2026-12-06 | `CURRENT` | **Master Data Load Optimization (`server/routes/masterData.cjs`, `MasterDataHub.tsx`):** Added `GET /api/master-data/bootstrap` & `idx_master_records_list_active`, removed redundant second-round `/lists/:id/records` & embedded `/api/trash/count` fetches via `useMemo`-filtered `allRecords`, added `sessionStorage` SWR (`swr_master_lists`, `swr_master_records`), and lazy-loaded `MasterListSchemaModal` & `MasterRecordDrawer`. |
| 2026-12-07 | `CURRENT` | **Lean 3-Table Schema & Relation Prefill (`server/routes/masterData.cjs`, `MasterRecordDrawer.tsx`):** Split Party A signatories out of `Companies` (7 fields) into `Signatories` (4 fields with `company` `relation` → `companies` & optional `authorization`), streamlined `Partners` (8 fields), removed unused `Services` starter seed, and added `initialValues` support on `MasterRecordDrawer`. |
| 2026-12-07 | `CURRENT` | **Smart Volume & Relation-Pinned Tab Sort (`masterDataUtils.ts`, `MasterDataHub.tsx`):** Added cycle-safe `sortMasterListsSmart` sorting root lists by `recordCount DESC` (`Partners → Companies` tie-breaker) while pinning `relation` child lists immediately after their parent, plus `last_master_list_id` `localStorage` memory when no `?list=` query param is set. |
| 2026-12-07 | `CURRENT` | **System-Wide `Date format` Alignment (`masterDataUtils.ts`, `MasterDataHub.tsx`, `MasterRecordDrawer.tsx`):** Replaced `<input type="date">` in `MasterRecordDrawer` with `DateInput` and routed `formatMasterFieldValue` `date` display through `formatDateBySetting` using `SettingsContext.dateFormat`. |
| 2026-12-09 | `CURRENT` | **PA 2B Sticky Bottom `+ New`, `+ List` & `Search-to-Create` (`MasterDataHub.tsx`, `Dashboard.tsx`, `src/index.css`):** Removed Top Toolbar `[+]` & `createRecordTick` plumbing for Master Data, relabeled the strip trigger `+ List`, added `.master-sticky-add-row` (`overflow: clip`, static `+ New`, `is-stuck` sentinel), and prefilled `MasterRecordDrawer` from `+ Add "<query>"` on unmatched searches. |
| 2026-12-09 | `CURRENT` | **Phone Input Sanitization & Flexible Validation (`masterDataUtils.ts`, `MasterRecordDrawer.tsx`):** Hardened `phone` fields with `type="tel"`/`inputMode="tel"`/`autoComplete="tel"`, `sanitizePhoneInput` (preserving leading zeros, `+`, and separators while blocking letters), `onBlur` inline feedback, and ITU-T E.164 flexible `isValidPhoneNumber` (7–15 digits) check inside `validateMasterRecord`. |
| 2026-12-09 | `CURRENT` | **Pure 2-Table Master Data Consolidation (`server/routes/masterData.cjs`, `masterDataUtils.ts`):** Consolidated `Companies` & `Partners` into `Organizations` (`org_type: Internal | Customer | Supplier | Both`, removing `representative`/`position` duplication) and merged `Signatories` into `People` (with optional `organization` `relation → organizations` supporting both org-linked signatories/contacts and independent individuals); updated `getCoreListPriority` (`organizations → people`). |
| 2026-12-09 | `CURRENT` | **`Organizations` & `People` Schema & Bank Block Standardization (`server/routes/masterData.cjs`, `contractUtils.ts`):** Added `Organizations.phone` (`type: 'phone'`) and `People.date_of_birth` (`type: 'date'`), standardized a symmetric 3-field bank account block (`bank_account_number`, `bank_name`, `bank_branch` with matching `text` type and VN example placeholders; normalizing Account Holder to `company_name`/`full_name`) across both `Organizations` (10 fields) and `People` (15 fields) in starter seeds & live PostgreSQL `master_lists`, and aligned bilingual Smart Suggest aliases in `CONTRACT_FIELD_ALIAS_MAP`. |
| 2026-12-10 | `CURRENT` | **`People` Relation-Derived Role Filter (`masterDataUtils.ts`, `MasterDataHub.tsx`, `Dashboard.tsx`):** Added `classifyPersonRole` & `MasterFilterMeta` to classify `People` records into `Company` (internal org), `Partner` (external org), or `Individual` (unlinked), exposing `All people` inside the unified toolbar filter popover alongside `Organizations`'s `All types`. |
| 2026-12-10 | `CURRENT` | **Records Table Header Parity (`MasterDataHub.tsx`):** Standardized `thead` typography to `0.78rem` Title Case (`var(--text-secondary)`) matching all other system data sheets. |
| 2026-12-10 | `CURRENT` | **Top-Toolbar `[+]` Record Creation Restore (`MasterDataHub.tsx`, `Dashboard.tsx`):** Restored `.toolbar-create-btn--accent` `[+]` in the Master Data toolbar wired via `createRecordTick` to open `MasterRecordDrawer` for the active list (preserving the sticky bottom `+ New` footer). |
