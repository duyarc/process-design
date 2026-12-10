# Backend & Persistence — Module Design Document

---

## Header Block

| Field | Value |
|---|---|
| **Module Name** | Backend & Persistence |
| **Status** | Active Development |
| **Document Version** | 1.3 |
| **Verified At Commit** | (2026-12-10) — Multi-Type Work Step Document Hooks & Endpoints (`server.cjs` `GET /api/reports?fields=list` SWR projection, `GET /api/trash/ids` `contractTemplates`, `GET /api/processes/resolve/*identifier` Report/Contract bundle, `stripProcessStepDocIds`/`cleanupDeletedProcessStepDocuments`/`renameProcessStepContractTemplates`, plus `contracts.cjs` `onContractTemplatesRenamed`/`onContractTemplatesDeleted`/`getTrashedTemplateIds`/`getPublicTemplatesMetadata`), Smart Offsite Backup & Restore (`.github/workflows/smart-backup.yml`), API & Auth Security Hardening (`verifyAuthToken`, `scrypt` password hashing, `requirePermission`, SSFR/key guards), plus `GET /api/forms/*formId` (`?excludeHistory=1`), `POST /api/forms`, `GET /api/processes/:id?fields=form-context`, and `PATCH /api/processes/:id/unlink-form` verified against source |

### Quick File Index

| File | Role |
|---|---|
| [`server.cjs`](server.cjs) | The core Express app, legacy schema init, auth, storage, processes/forms/submissions/reports, and trash router |
| [`server/routes/masterData.cjs`](server/routes/masterData.cjs) | Modular router (`createMasterDataModule`), `master_lists` & `master_records` lazy schema/seed, and Master Data trash helpers |
| [`server/routes/contracts.cjs`](server/routes/contracts.cjs) | Modular router (`createContractsModule`), `contract_templates` & `document_sequences` lazy schema, R2 `.docx` presign + local binary fallback & proxy download, and Contracts trash helpers |
| [`api/index.js`](api/index.js) | Vercel serverless entry point; re-exports the Express app from `server.cjs` |
| [`vite.config.ts`](vite.config.ts) | Dev proxy (`/api` → `http://127.0.0.1:3001`) & Rolldown `codeSplitting` vendor groups (`vendor-react`, `vendor-tiptap`, `vendor-pdf`; BPMN left ungrouped so `Modeler` splits lazily from `Viewer`) |
| [`scripts/backupCrypto.cjs`](scripts/backupCrypto.cjs) | Zero-dependency `AES-256-GCM` + `scrypt` (`PBK1`) file encryption/decryption CLI & library for offsite DB backup snapshots |
| [`scripts/restore-backup.cjs`](scripts/restore-backup.cjs) | Cross-platform backup archive integrity verifier (`--verify`), SQL decryptor (`--decrypt`), and `psql` restore CLI (`--restore-db`, auto-switching port `6543 → 5432`) |
| [`.github/workflows/smart-backup.yml`](.github/workflows/smart-backup.yml) | Daily GitHub Actions offsite backup: Supabase `pg_dump` with SHA-256 Content-Hash Gate (0-byte skip when unchanged, R2 + 30d GitHub Artifacts dual-destination) & R2 differential `--backup-dir` sync |

> **Update rule:** Whenever `server.cjs` is modified, update the "Verified At Commit" field
> and add an entry to the [Change Log](#8-change-log) at the bottom of this document.

---

## 1. Purpose & Scope

### What This Module Does
`server.cjs` is a single-file Express application that serves as the **only** backend for
the platform. It provides:

- **Schema management**: creates all five tables on boot via `INITIALIZE_SCHEMA_QUERY`, plus idempotent `ALTER TABLE` migrations in `initDatabase()`.
- **REST API**: 30 endpoints covering processes, forms, submissions, users, auth, and storage.
- **Authentication**: credential and Google OAuth login, issuing JWTs.
- **Object storage**: presigned Cloudflare R2 upload/download URLs, quota enforcement, orphaned-logo cleanup.
- **Static hosting**: serves the built `dist/` bundle with SPA fallback routing.

### What This Module Does NOT Do
- **No pagination or server-side filtering** — list endpoints return whole tables.
- **No file proxying for standard uploads** — clients `PUT` directly to R2 using presigned URLs (only Contracts `.docx` templates use server-side proxy `/api/contracts/templates/upload-docx` when R2 is configured).
- **Authentication & Demo Firewall:** `verifyAuthToken`, `requireAuth`, `requireAdmin`, and `requirePermission` protect all internal read/write/delete endpoints (`users`, `trash`, `processes`, `forms`, `reports`, `submissions`, `storage`, `settings`, `role-permissions`, `master-data`, `contracts`), while `enforceDemoAccessFirewall` strictly verifies `is_demo` JWTs and isolates demo sessions to their module's API prefixes.

---

## 2. Runtime Topology

```
Browser
  │
  ├─ dev:  Vite (5173) ──proxy /api──> Express (3001)
  └─ prod: Vercel ──> api/index.js ──> module.exports = app  (server.cjs)
                                          │
                                          ├─ Postgres (Supabase) via `pg` Pool
                                          └─ Cloudflare R2 via @aws-sdk/client-s3
```

`PORT` defaults to `3001`. When `require.main === module`, the server calls
`initDatabase()` then `listen()`. Under Vercel it exports the app instead and skips
`initDatabase()` (guarded by `process.env.VERCEL`).

### Environment Variables

| Variable | Purpose | Fallback behaviour if absent |
|---|---|---|
| `DATABASE_URL` | Postgres connection string (automatically rewritten from port 5432 to 6543 for Supabase pooler transaction mode) | `dbPool` stays `null`; **offline CSV mode** activates |
| `JWT_SECRET` | JWT signing key | Falls back to a **hardcoded literal** in source — see Technical Debt |
| `GOOGLE_CLIENT_ID` | Google OAuth audience for ID token verification | Google login fails |
| R2 credentials | Bucket access | `r2Client` stays `null`; upload endpoints disabled |
| `RESET_DB` | Triggers `seedFreshData()` on boot | No reseed |
| `VERCEL` | Detected to skip `initDatabase()` | Assumes local |

### Offline CSV Mode
Every persistence path is dual-implemented: `if (dbPool) { …SQL… } else { …CSV/JSON… }`.
The offline path uses `readProcessesFromCSV()` / `writeProcessesToCSV()` against
`data/processes.csv`, and `readFormsOffline()` / `writeFormsOffline()` for forms. This
doubles the surface area of every write endpoint and is a frequent source of drift
between the two branches.

---

## 3. Database Schema

Defined in `INITIALIZE_SCHEMA_QUERY`. Column names in `processes` are quoted camelCase;
all other tables use snake_case.

### `processes`
`id` (PK, TEXT) · `title` · `description` · `version` · `"lastUpdated"` ·
`roles` JSONB · `steps` JSONB · `"formFields"` JSONB · `"sopSignoffs"` JSONB ·
`"workflowFormsData"` JSONB · `"parentProcessId"` · `status`

Version families are modelled by `parentProcessId` pointing at the root process id.

### `forms`
**Composite primary key `(form_id, version)`** — one row per form *version*, not per form.

`form_id` · `form_name` · `status` (default `DRAFT`) · `version` (default `v0.1`) ·
`effective_date` DATE · `form_title` · `layout_blocks` JSONB · `revision_history` JSONB ·
`pdf_name` · `pdf_key` · `pdf_size` · `created_at` · `updated_at`

### `process_forms`
Junction table linking a process to the form versions it uses.

`id` SERIAL PK · `process_id` → `processes(id)` ON DELETE CASCADE · `form_name` ·
`form_id` · `form_version` (default `v0.1`) · timestamps ·
`UNIQUE (process_id, form_name)`

Indexed on `form_name` and `form_id`. Maintained exclusively by `syncProcessForms()`,
which deletes rows whose `form_name` is absent from the incoming `workflowFormsData`
and upserts the rest.

### `submissions`
`id` (PK, TEXT) · `process_id` → `processes(id)` ON DELETE CASCADE · `form_id` ·
`form_version` · `operator_id` · `submitted_at` · `status` · `form_data` JSONB ·
`media_urls` JSONB · `supervisor_signoff` JSONB

Indexed on `process_id` and `form_id` — though no endpoint currently filters by them.

### `users`
`id` (PK, TEXT) · `email` UNIQUE NOT NULL · `username` UNIQUE · `password` ·
`full_name` NOT NULL · `title` · `role_id` (default `operator`) · `status` (default
`active`) · `created_at`

### Row Level Security
All five tables run `ENABLE ROW LEVEL SECURITY`, but **no `CREATE POLICY` statement
exists anywhere in the codebase**. The server connects with a privileged Supabase
credential that bypasses RLS, so this currently provides no protection — it only means
any future least-privilege client would be denied everything by default.

---

## 4. Storage Architecture (Cloudflare R2)

### Key Naming

| Kind | Key format |
|---|---|
| Logo | `uploads/logo_{sanitizedLogoName}.{ext}` |
| PDF / evidence | `uploads/{processId}/{sanitizedFormName}_{Date.now()}_{sanitizedFileName}` |

Logo keys are deterministic from the logo name, so re-uploading the same name overwrites.

### Limits
- Per-file cap: **50 MB** (`MAX_FILE_SIZE`).
- Total quota: **2 GB** (`STORAGE_QUOTA_LIMIT`, described in source as 1/5 of R2's free tier). Checked in `presign-upload` via `getTotalStorageUsage()`, which lists the bucket and sums sizes.
- Presigned upload URLs expire after **300 seconds**.

### ⚠️ Invariant: `forms.layout_blocks` is the authority for logo usage

Logo R2 keys live in **`forms.layout_blocks`**. They are *not* reliably present in
`processes."workflowFormsData"`, because process records store only
`{ formId, formTitle, version, status }` per form — never `layoutBlocks`.

`isLogoKeyUsed()` must therefore query the `forms` table:

```sql
SELECT COUNT(*) FROM forms WHERE layout_blocks::text LIKE '%' || $1 || '%'
```

**Why this matters:** an earlier implementation scanned `workflowFormsData` (via
`getLogoKeysFromForms()`), so it always returned `false`. Since
`deleteLogoFromR2IfUnused()` deletes any key it believes is unused, **every logo was
deleted from R2 on the next process save**. Fixed in `5bea009`.

Two consequences for anyone touching this area:
1. `getLogoKeysFromForms()` still exists and still reads `workflowFormsData`. It is the buggy shape. Do not reintroduce it as the basis for a usage check.
2. `handleLogoUpload()` in [FormBuilder.tsx](src/components/FormBuilder.tsx) persists the key to `forms.layout_blocks` immediately after upload via `saveFormToBackend({ layoutBlocksOverride })`, bypassing React state batching, so the row exists before any cleanup can run. Preserve that ordering.

---

## 5. Authentication & Authorization

### Token Issuance & Secret Enforcement
Three endpoints sign JWTs with payload `{ id, email, role_id }` and `expiresIn: '90d'`:
`/api/auth/login`, `/api/auth/google`, `/api/auth/register` (plus `2h` scoped tokens on `/api/auth/demo-session`).
- `JWT_SECRET` is required in production (`VERCEL` or `NODE_ENV === 'production'`): server startup throws immediately if unset, with zero hardcoded fallback secret anywhere in source. In local development without `JWT_SECRET`, an ephemeral 256-bit secret is generated at boot.

### Email-First Login Flow & `scrypt` Password Hashing
`POST /api/auth/check-email` reports whether an email exists, letting the UI decide
between a password prompt and self-service registration. `POST /api/auth/login` accepts
either identifier (`WHERE LOWER(email) = $1 OR LOWER(username) = $1`) and verifies against salted `scrypt` hashes (`hashPassword` / `verifyPassword`, `scrypt$<salt>$<hash>` via `crypto.timingSafeEqual`).
- **Transparent Legacy Migration:** `migrateLegacyPlaintextPasswords()` upgrades any pre-existing plaintext rows at `initDatabase()`, and `POST /api/auth/login` automatically upgrades matched legacy plaintext rows on sign-in. Inactive accounts are rejected with `403`.

### Verification Middlewares & Route Isolation
- `verifyAuthToken(req)` runs strict `jwt.verify(token, JWT_SECRET)` (honoring `exp` with zero `ignoreExpiration` bypass) and surfaces typed codes (`MISSING_TOKEN`, `TOKEN_EXPIRED`, `INVALID_TOKEN`).
- `requireAuth` protects internal list/detail/trash/storage read endpoints.
- `requirePermission([...])` validates the persisted `role_permissions` matrix (and `enforceDemoAccessFirewall` module scopes for demo tokens).
- `requireAdmin` verifies `verifyAuthToken`, rejects demo tokens, and runs `verifyLiveAdmin()` against `users` (`status === 'active' && role_id === 'admin'`) before allowing destructive or admin configuration routes (`DELETE /api/users/:id`, `DELETE /api/trash/permanent`, `DELETE /api/trash/empty`, `DELETE /api/submissions/:id`, `POST /api/storage/cleanup-orphaned`, `PUT /api/role-permissions`, `PUT /api/settings`, `/api/admin/demo-links*`).
- `POST /api/users` enforces an anti-escalation check against caller live role so `Manager` accounts can only create/update `Operator` accounts.
- Public anonymous sharing remains explicitly scoped via `is_public = true` (`isFormPublic()`, `/api/processes/resolve/*`, `/api/forms/resolve/*`, `PUT /api/submissions/:id` requiring timing-safe `accessToken` + `supervisor_signoff === null`).

---

## 6. API Surface

All non-public endpoints enforce JWT verification (`requireAuth`, `requirePermission`, or `requireAdmin`) per Section 5.

### Auth
| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/api/auth/check-email` | Report whether an email is registered (drives email-first UI) |
| `POST` | `/api/auth/login` | Credential login; accepts email *or* username |
| `POST` | `/api/auth/register` | Self-service registration |
| `POST` | `/api/auth/google` | Verify a Google ID token and issue a JWT |
| `POST` | `/api/auth/demo-session` | Exchange enabled module/role secret link token for a scoped 2h `is_demo` JWT |
| `GET` | `/api/admin/demo-links` | List module demo link settings (`Admin` only, non-demo) |
| `PUT` | `/api/admin/demo-links` | Toggle `enabled` (`Admin` only; disabling increments `epoch` to invalidate active JWTs) |
| `POST` | `/api/admin/demo-links/rotate` | Regenerate secret URL token & increment `epoch` (`Admin` only) |

### Users
| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/users` | List all users |
| `POST` | `/api/users` | **Upsert** — updates when `id` is present in the body, inserts otherwise. There is no `PUT` route |
| `DELETE` | `/api/users/:id` | Delete a user |

### Processes
| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/processes` | List all processes (no filtering) |
| `GET` | `/api/processes/:id` | Fetch single process with merged `workflowFormsData` and lightweight sibling `versions[]` |
| `POST` | `/api/processes` | Upsert a process; calls `syncProcessForms()` |
| `DELETE` | `/api/processes/:id` | Delete a process version |
| `POST` | `/api/processes/:id/new-version` | Clone a version into a new Draft |
| `GET` | `/api/processes/check-id` | Validate process-ID uniqueness before save |

### Forms
| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/forms` | List all form records |
| `GET` | `/api/forms/*formId` | Fetch one form; optional `?version=` selects a specific version row |
| `GET` | `/api/forms/*formId/history` | Merged revision timeline across versions |
| `POST` | `/api/forms` | Upsert a form version row |
| `DELETE` | `/api/forms/*formId` | Delete a version (`?version=`) |
| `POST` | `/api/forms/:formId/activate` | Set a specific `(form_id, version)` row to `ACTIVE` |
| `POST` | `/api/forms/:formId/archive` | Set a version to `ARCHIVED` |

> Note the route shape: read/delete use the wildcard `*formId` because form ids contain
> slashes (e.g. `3S-QC/F1.1`); the lifecycle routes use plain `:formId`.

### Submissions
| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/submissions` | Return **all** submissions; clients filter locally |
| `POST` | `/api/submissions` | Save a completed submission |
| `PUT` | `/api/submissions/:id` | Update/overwrite an existing submission record |
| `POST` | `/api/submissions/:id/signoff` | Attach supervisor sign-off (no permission check) |
| `DELETE` | `/api/submissions/:id` | Delete a submission record (Admin only) |

### Storage
| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/api/storage/presign-upload` | Issue a presigned `PUT` URL; enforces 50 MB and 2 GB limits |
| `POST` | `/api/storage/confirm-upload` | Record the R2 key and metadata in the DB |
| `GET` | `/api/storage/download-url` | Presigned download URL for a key |
| `GET` | `/api/storage/download-inline` | Proxy an object inline as a base64 data URL (used to avoid cross-origin issues when printing logos) |
| `DELETE` | `/api/storage/delete-file` | Delete a PDF attachment from R2 and the DB |
| `GET` | `/api/storage/logos` | List logo objects with usage metadata |
| `DELETE` | `/api/storage/logos` | Delete an unused logo |
| `GET` | `/api/storage/quota-status` | Current usage, limit, and percentage |

### System / Settings & Keep-Alive
| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/settings` | Fetch workspace general settings (`dateFormat`, `standardizeContractFooter`, backed by `workspace_settings` / `data/workspace_settings.json`) |
| `PUT` | `/api/settings` | Admin-only persisted partial-merge update of workspace `dateFormat` and/or `standardizeContractFooter` (`boolean`, default `true`) |
| `GET` | `/api/cron-ping` | Ping endpoint to execute a database query and keep the database active |

### Master Data (`/api/master-data` via `server/routes/masterData.cjs`)
Full CRUD + soft-delete + Trash helpers for `master_lists` and `master_records` (see [`DESIGN_MASTER_DATA.md`](DESIGN_MASTER_DATA.md) for endpoint contracts and table schema).

### Contracts (`/api/contracts` via `server/routes/contracts.cjs`)
Template CRUD, publish/new-version/duplicate, optional R2 `.docx` presign, atomic `document_sequences`, and Trash helpers (see [`DESIGN_CONTRACTS.md`](DESIGN_CONTRACTS.md)).

---

## 7. Known Design Constraints & Technical Debt

| Issue | Impact | Notes |
|---|---|---|
| **RLS enabled with zero policies** | Defense-in-depth limit | Server connects as privileged credential; Postgres RLS offers no restriction on compromised DB URL |
| **Single-file core (`server.cjs`)** | Hard to navigate | Schema, helpers, and legacy handlers remain co-located outside `server/routes/` |
| **Every endpoint dual-implemented (DB + CSV)** | Doubles edit surface; branches drift | The `if (dbPool) … else …` pattern appears in every write path |
| **List endpoints return whole tables** | Scales poorly | `/api/submissions` and `/api/processes` have no pagination or filter, despite indexes existing |
| **`getLogoKeysFromForms()` reads the wrong source** | Landmine | Retained in source but reads `workflowFormsData`, which never contains `layoutBlocks`. See Section 4 |
| **Logo keys derived from logo name** | Silent overwrite | Two forms using the same logo name share one R2 object |
| **Evidence keys not scoped to submission id** | Orphan detection is hard | Keyed by `processId`/`formName` only |
| **Schema migrations are inline `ALTER TABLE`** | No migration history or rollback | `initDatabase()` runs idempotent DDL on every boot |

---

## 8. Change Log

Architectural changes only — schema, endpoints, invariants. UI polish lives in
`git log`; run `git show <sha>` for the full diff of any entry below.

| Date | Commit | Change |
|---|---|---|
| 2026-11-05 | CURRENT | **Process & Form Sharing Endpoints & Schema Migration (`server.cjs`):** (1) Added `is_public BOOLEAN DEFAULT false` to `processes` table and `public_permission TEXT DEFAULT 'fill'` to `forms` table in schema initialization and idempotent `ALTER TABLE` migrations. (2) Added public `GET /api/processes/resolve/*identifier` endpoint resolving processes by ID or slug, guarding private processes with 403 (with Bearer auth pass-through for logged-in staff), and bundling attached forms metadata. (3) Added protected `PATCH /api/processes/:id/share` endpoint bulk-updating process public state and attached forms `is_public` and `public_permission`. (4) Updated `GET /api/forms/resolve/*identifier` to reflect authoritative DB `is_public` and `public_permission`. |
| 2026-11-26 | CURRENT | **System-Wide Soft Delete & Recycle Bin (`server.cjs`):** (1) Added `deleted_at` and `deleted_by` columns across `processes`, `forms`, `submissions`, and `report_templates` with Vercel-safe lazy migration `ensureTrashColumns()` + CSV/JSON offline parity. (2) Upgraded all 4 `DELETE` endpoints to soft-delete by default (supporting `?permanent=true`), filtering active read/resolve routes with `deleted_at IS NULL` while keeping `isLogoKeyUsed()`, `orphaned-media` GC, `generateDailySequentialSubmissionId()`, and historical submission joins inclusive so trashed media and records remain protected. (3) Added `fetchGroupedTrashData()`, `purgeSubmissionMediaFromR2()`, `GET /api/trash`, `GET /api/trash/count`, `POST /api/trash/restore`, `DELETE /api/trash/permanent`, and `DELETE /api/trash/empty`. |
| 2026-12-04 | CURRENT | **Master Data Router & Tables (`server/routes/masterData.cjs`, `server.cjs`):** Extracted `createMasterDataModule()` with lazy `ensureMasterDataSchema()` (`master_lists`, `master_records` + seed-once starter data + `data/master_data.json` fallback), mounted `/api/master-data`, and integrated `master_list` / `master_record` into `/api/trash/*`. |
| 2026-12-04 | CURRENT | **Contracts Router & Tables (`server/routes/contracts.cjs`, `server.cjs`):** Extracted `createContractsModule()` with lazy `ensureContractsSchema()` (`contract_templates`, `document_sequences` + `data/contracts.json` fallback), mounted `/api/contracts`, and integrated `contract_template` into `/api/trash/*`. |
| 2026-12-05 | CURRENT | **Original `.docx` Binary Storage & Proxy (`server/routes/contracts.cjs`, `server.cjs`):** Passed `GetObjectCommand` into `createContractsModule()` and added `POST /api/contracts/templates/upload-docx` (`data/contract-docx/` local fallback) plus `GET /api/contracts/templates/docx-file` (CORS-free binary download stream from R2 or local disk) to support Direction 2 in-place `.docx` patching. |
| 2026-12-06 | CURRENT | **Persisted `role_permissions` & Scoped Demo Links Firewall (`server.cjs`):** Added `role_permissions` & `demo_access_settings` tables (`data/role_permissions.json`, `data/demo_settings.json` offline fallback), `requirePermission` DB matrix enforcement (including `issue_contract` in default `operator` permissions), `POST /api/auth/demo-session`, Admin `/api/admin/demo-links*`, and `enforceDemoAccessFirewall` validating live `(enabled, epoch, exp)` + module API prefix isolation on every request. |
| 2026-12-06 | CURRENT | **R2 Proxy Priority for Contract `.docx` & GC Protection (`server/routes/contracts.cjs`, `server.cjs`):** Upgraded `POST /api/contracts/templates/upload-docx` to upload directly to Cloudflare R2 (`uploads/contracts/...`) whenever `r2Client` is configured (falling back to `data/contract-docx/` only when offline/unconfigured, and returning HTTP 503 under `process.env.VERCEL`); fixed `findOrphanedMedia` to read `pdf_key` from `forms` (instead of deleted `process_forms.pdf_key`) and collect `contract_templates.source_docx_key` plus `contract_records.snapshot` R2 keys. |
| 2026-12-06 | CURRENT | **Vite/Rolldown Vendor Chunk Splitting (`vite.config.ts`):** Added `build.rolldownOptions.output.codeSplitting` separating `vendor-react`, `vendor-tiptap`, `vendor-bpmn`, and `vendor-pdf` into dedicated cacheable chunks. |
| 2026-12-07 | CURRENT | **Workspace Settings API & Standardized Footer Flag (`server.cjs`):** Added lazy `ensureWorkspaceSettingsSchema()` (`workspace_settings` JSONB table with RLS + `data/workspace_settings.json` offline fallback) and partial-merge `GET`/`PUT /api/settings` (`Admin`-guarded) persisting `dateFormat` and `standardizeContractFooter` (default `true`). |
| 2026-12-08 | CURRENT | **Trash ID Collision Guards, Idempotent Delete & Permanent Cascade (`server.cjs`):** Added `GET /api/trash/ids`, `cleanupDeletedFormReferences()` / `cleanupOrphanedFormIdsIfGone()` / `cleanupOrphanedFormIdsOffline()` invoked on permanent form deletion and Trash empty, pre-rename `409 IN_TRASH` checks in `POST /api/forms` and `POST /api/reports`, `inTrash` alignment on `GET /api/processes/check-id` & `POST /api/processes`, `alreadyTrashed` 200 idempotency in `DELETE /api/forms/*formId`, and `trashedFormIds` in `GET /api/processes/resolve/:identifier`. |
| 2026-12-08 | CURRENT | **Process Detail Sibling `versions[]` & Vite BPMN Split (`server.cjs`, `vite.config.ts`):** Added parallel `versions[]` family summary query (`id, title, version, status, lastUpdated, parentProcessId, sopSignoffs`) in `GET /api/processes/:id` (PostgreSQL `dbPool` + CSV fallback) to eliminate full-list waterfall in `ProcessEditor`; removed monolithic `vendor-bpmn` group in `vite.config.ts` so `Modeler` chunks split lazily from `Viewer`. |
| 2026-12-08 | CURRENT | **Slim Form Editor Endpoints & Process Unlink API (`server.cjs`):** Added `?excludeHistory=1` + exact-PK fast-path + legacy `revision_history` `?version=` fallback to `GET /api/forms/*formId`, `?fields=meta` (omitting `layoutBlocks`) to `GET /api/forms/*formId/history`, automatic `layoutBlocks` preservation on `POST /api/forms` when incoming `revisionHistory` is meta-only, `?fields=form-context` single-query mode to `GET /api/processes/:id`, and `PATCH /api/processes/:id/unlink-form` (DB + CSV). |
| 2026-12-10 | CURRENT | **API & Auth Security Hardening (`server.cjs`):** Removed hardcoded `JWT_SECRET` fallback & `ignoreExpiration: true`, added `scrypt` `hashPassword`/`verifyPassword` + `migrateLegacyPlaintextPasswords()`, added `requireAuth`/`requireAdmin`/`requirePermission` across all internal routes (`users` with anti-escalation & self-delete guards, `trash`, `processes`, `forms`, `reports`, `submissions` with `accessToken` check, `storage` with `isValidStorageKey` & `uploads/contracts/` auth), restricted `/api/utils/unshorten-map` to Google Maps hosts (SSRF fix), and removed `/api/debug/submission-process`. |
| 2026-12-10 | CURRENT | **Smart Offsite Backup & Restore (`.github/workflows/smart-backup.yml`, `scripts/backupCrypto.cjs`, `scripts/restore-backup.cjs`):** Added scheduled/manual backup workflow with Supabase `pg_dump` Content-Hash Gate (`SHA-256` skip when unchanged), `AES-256-GCM` encryption (`PBK1`), dual R2 Backup Bucket + 30-day GitHub Artifacts DB storage, R2 differential `--backup-dir` archive sync, and cross-platform `--verify`/`--decrypt`/`--restore-db` CLI. |
| 2026-12-10 | CURRENT | **Multi-Type Process Document APIs & Lifecycle Cascades (`server.cjs`, `server/routes/contracts.cjs`):** Added `?fields=list` projection + SWR `Cache-Control` to `GET /api/reports`, added `contractTemplates` to `GET /api/trash/ids`, bundled linked `allReports`/`allContractTemplates`/`trashedReportIds`/`trashedContractTemplateIds` in `GET /api/processes/resolve/*identifier`, wired `report` permanent trash deletion into `cleanupDeletedProcessStepDocuments`, and hooked `onContractTemplatesRenamed`/`onContractTemplatesDeleted` into `server/routes/contracts.cjs` to cascade prefix renames & permanent deletes across PostgreSQL/CSV process steps. |
