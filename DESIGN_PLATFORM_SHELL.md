# Platform Shell — Module Design Document

---

## Header Block

| Field | Value |
|---|---|
| **Module Name** | Platform Shell |
| **Status** | Active Development |
| **Document Version** | 1.2 |
| **Verified At Commit** | (2026-12-11) — Calm `Roles` permission matrix (`UserManagement.tsx`: read-only locked `Admin` column synced with `server.cjs` `DEFAULT_ROLE_PERMISSIONS_MAP.admin`, configurable `delete_users` row defaulting to `Admin`-only and unchecked for `Manager`/`Operator` with `manage_users` prerequisite + `canDeleteUsers` guard, `· N` active user counts, 2-tier action labels, tri-state module toggles with `view_*` prerequisite cascading, and sticky `Discard`/`Save` bar), Multi-criteria 2-layer `DashboardToolbar` (`filterGroups` with `defaultValue`/`label`/`key`, left-opening desktop submenu + narrow drill-down, independent external active chips) and `UserManagement` pre-applied `statusFilter = 'active'` (`[Active ×]` dismissible chip, `All statuses` first unfiltered option, `Show all` / `Show inactive` escape hatch) + `Delete` user (`ConfirmModal` + `DELETE /api/users/:id`); Minimalist `Settings` (`UserManagement.tsx`) redesign (`DashboardToolbar bare` with `[←] \| Users \| Roles \| Demo Links \| General`, `normalizeSearchText` + `filterGroups` + `[+]` `.toolbar-create-btn--accent`, `Users` Silent Normalcy table + hover-reveal `Edit`, calm `Roles` matrix, and Admin `Storage` / `Cleanup` in `General`); Shared `StickyTableAddRow` bottom creation standard; `ProcessEditorRoute`, `SystemTrashView`, `Dashboard`, and `AppLayout` verified against source |

### Quick File Index

| File | Role |
|---|---|
| [`src/App.tsx`](src/App.tsx) | Root provider shell (`GoogleOAuthProvider`, `AuthProvider`, `ToastProvider`, `RouterProvider`) |
| [`src/router.tsx`](src/router.tsx) | Central `createBrowserRouter` (Data Mode) route tree |
| [`src/routes/ProtectedRoute.tsx`](src/routes/ProtectedRoute.tsx) | Auth guard (`/login?redirect=...`) & `RequirePermission` route guard |
| [`src/routes/AppLayout.tsx`](src/routes/AppLayout.tsx) | Platform `.app-header` navbar with `<Link>` navigation & `<Outlet />` |
| [`src/routes/FullscreenLayout.tsx`](src/routes/FullscreenLayout.tsx) | Full-height headerless `<Outlet />` shell for form/submission views |
| [`src/routes/WorkspaceRoutes.tsx`](src/routes/WorkspaceRoutes.tsx) | Thin route wrappers for Dashboard, Editors, Readers, Fillers, Viewers, UserManagement, `NotFoundPage` |
| [`src/routes/PublicRoutes.tsx`](src/routes/PublicRoutes.tsx) | Root `/` redirect (incl. legacy `?page=fill`), `/login`, `/demo/:token` (`DemoAccessRoute`), and `/p/`, `/f/`, `/s/`, `/r/` short links |
| [`src/context/ToastContext.tsx`](src/context/ToastContext.tsx) | Global floating toast provider (`useToast`) |
| [`src/hooks/useUnsavedNavigationGuard.ts`](src/hooks/useUnsavedNavigationGuard.ts) | `useBlocker` + `beforeunload` unsaved-changes guard hook |
| [`src/hooks/useAutoSave.ts`](src/hooks/useAutoSave.ts) | Unified debounced auto-save state machine (`useAutoSave`, `AUTO_SAVE_SKIPPED`) supporting both event (`markDirty`) and snapshot-diff (`snapshot`) editors with race-free serialization and `flushBeforeAction` |
| [`src/components/common/AutoSaveButton.tsx`](src/components/common/AutoSaveButton.tsx) | Shared `32×32px` `[💾↻]` `.header-icon-btn` Auto-Save + manual save trigger (`Ctrl+S` / `Cmd+S`, optional `shortcutEnabled` & `errorMessage`) used across all 5 builders |
| [`src/utils/searchUtils.ts`](src/utils/searchUtils.ts) | Pure diacritic-insensitive text normalization helper (`normalizeSearchText`) shared across all Dashboard tabs, Contract views, Master Data, Submissions, and Trash |
| [`src/utils/routeUtils.ts`](src/utils/routeUtils.ts) | Pure URL helpers (`sanitizeRedirectPath`, `buildLoginUrl`, `buildFormFillPath`, `buildFormEditPath`) |
| [`src/utils/authHeaders.ts`](src/utils/authHeaders.ts) | JWT Authorization helper (`getAuthHeaders`) and global same-origin `/api/*` fetch interceptor (`installAuthFetchInterceptor`) dispatching `auth:session-expired` on invalid/expired JWTs |
| [`src/utils/dateFormatUtils.ts`](src/utils/dateFormatUtils.ts) | Pure workspace date formatting, calendar validation, and progressive masking (`SystemDateFormat`, `formatDateBySetting`, `parseDisplayDateToIso`, `autoMaskDateInput`) |
| [`src/context/SettingsContext.tsx`](src/context/SettingsContext.tsx) | React context (`SettingsProvider`, `useSettings`) syncing workspace `dateFormat` and `standardizeContractFooter` with `/api/settings` and `localStorage` |
| [`src/components/common/DateInput.tsx`](src/components/common/DateInput.tsx) | Shared locale-independent `DateInput` displaying/masking in configured `dateFormat` while storing ISO `YYYY-MM-DD` and exposing a native calendar picker trigger |
| [`src/components/Dashboard.tsx`](src/components/Dashboard.tsx) | Landing page hub using `<Link>` tabs (`Processes`, `Submissions`, `Contracts` / `Master Data`, `Reports`, `Trash`) |
| [`src/components/common/DashboardToolbar.tsx`](src/components/common/DashboardToolbar.tsx) | Shared `36px` toolbar supporting `leading`, calm `utilityActions` (whitespace-separated), right-aligned integrated query bar (`260px` search + single `filter` popover or 2-layer multi-criteria `filterGroups` with external chips), and `actions` slots |
| [`src/components/common/StickyTableAddRow.tsx`](src/components/common/StickyTableAddRow.tsx) | Shared sticky bottom `+ New` creation footer (`ResizeObserver` + viewport `.is-stuck` detection, zero item count) rendered inside `overflow: clip` table cards across all 6 creatable sheets |
| [`src/components/common/SystemTrashView.tsx`](src/components/common/SystemTrashView.tsx) | Unified Single Hero Sheet Recycle Bin (`ENTITY_LABELS` plain text types, monospace `ID`, `SettingsContext.dateFormat`, toolbar-driven `typeFilter`, `Restore` CTA + Admin `⋯` `Delete`, and footer `Empty Trash`) |
| [`src/components/LoginPage.tsx`](src/components/LoginPage.tsx) | Authentication UI (Credentials & Google OAuth) |
| [`src/components/UserManagement.tsx`](src/components/UserManagement.tsx) | Full-width Single Hero Sheet `Settings` workspace (`DashboardToolbar bare`: `[←] \| Users \| Roles \| Demo Links \| General`, `normalizeSearchText` + `Role`/`Status` `filterGroups` defaulting to `Active`, Silent Normalcy `Users` table with `StickyTableAddRow` & Admin-only `Delete` user, calm `Roles` matrix, module-grouped `Demo Links`, and `General` incl. `Date format`, `Standardize Word footer`, and `Storage`/`Cleanup`) |
| [`src/context/AuthContext.tsx`](src/context/AuthContext.tsx) | Auth logic, JWT storage, `auth:session-expired` auto-logout handler, RBAC definitions |

> **Update rule:** Whenever any of the above files is modified in a session, update
> the "Verified At Commit" field and add an entry to the [Change Log](#8-change-log) at the
> bottom of this document. See [`AGENTS.md`](AGENTS.md) for the full maintenance contract.

---

## 1. Purpose & Scope

### What This Module Does
The Platform Shell is the **foundational layer** that glues all other modules (Process Designer, Form Designer, Form Operations) together. It provides:

- **Authentication & Authorization**: Verifies user identity via credentials or Google OAuth, issues and stores JWT tokens, and manages Role-Based Access Control (RBAC).
- **Navigation & Routing**: Uses React Router Data Mode (`createBrowserRouter` + `RouterProvider` in `src/router.tsx`) with `<AppLayout>` (`.app-header`), `<FullscreenLayout>`, and edge-to-edge authoring shells, supporting browser Back/Forward, F5 reload persistence, and `Ctrl+Click` multi-tab `<Link>` navigation.
- **Global Dashboard**: Provides the central hub for users to find processes, forms, and submissions based on their permissions.
- **User Management**: Allows Administrators and Supervisors to create, edit, and disable user accounts.
- **Deep Linking**: Handles specific URL parameters to launch directly into the `FormFiller` module for shared form links.

### What This Module Does NOT Do
- **Does not edit processes or forms**: It delegates to `ProcessEditor.tsx` and `FormBuilder.tsx`.
- **Does not execute workflows**: It routes users to the appropriate tools (e.g., `FormFiller.tsx`).

---

## 2. User-Facing Features

### LoginPage
| Feature | Detail |
|---|---|
| **Editorial Split Layout** | Desktop 2-column `.signin-shell` layout displaying the `Process Design` brand lockup and AB InBev’s 7th principle slogan on the left, paired with a clean 100%-English sign-in card on the right (stacks cleanly on mobile `<= 860px`). |
| **Credentials Flow** | Progressive email-first disclosure (`/api/auth/check-email`) leading to password login (`/api/auth/login`) or self-service registration (`/api/auth/register`) with a single flat primary CTA. |
| **Google OAuth** | Outline rectangular `<GoogleLogin>` (`@react-oauth/google`, English locale) dynamically width-matched via `ResizeObserver`; `<GoogleOAuthProvider>` in `App.tsx` reads `import.meta.env.VITE_GOOGLE_CLIENT_ID` (falling back to the default public Client ID). |
| **Error Handling** | Displays explicit error messages from client validation or the backend on failure. |

### Dashboard
| Feature | Detail |
|---|---|
| **Multi-tab View** | Single 36px unified control bar (`DashboardToolbar bare`) combining symmetrical 2-module left navigation (`Processes \| Contracts` segmented pill + shared `underlineSubTabStyle` sub-tabs: `Forms \| Submissions \| Reports` under `Processes` with `Reports` gated by `design_document`, and `Documents \| Templates \| Master Data` under `Contracts` with design views gated by `design_contracts`) with a calm right utility/query cluster (`[Trash]  [🔍 Search... | ⛛] [+]`), providing contextual `DashboardToolbarFilterConfig` filtering on every tab and consistent `.toolbar-create-btn--accent` creation triggers. |
| **Processes Tab** | Pure data-sheet Master-Detail tree table (`renderProcessTreeTable`) listing processes alongside expandable child forms (plus `Standalone forms` & `Retired` sections) with seamless intra-group subrows, parent/child `Updated` typography hierarchy, static `vX.Y` `renderPreattentiveVersion` dots, unified search auto-expand, `localStorage` collapse persistence, and 1-click form fill. |
| **Submissions Tab** | Embeds `SubmissionManager.tsx` (`hideToolbar={true}`) as a pure Master-Detail data sheet (`Form / Operator` column) driven by hoisted search and a single `width: 'auto'` Status filter in the top control bar. |
| **Reports Tab** | Pure 5-column data sheet (`ID`, `Title`, `Source Form`, `Version`, blank `Actions`), preattentive draft ring, and `⋯` portal action menu. |
| **Guide Tab** | Embeds `BPMNGuide.tsx` (reference documentation for notation). |

### UserManagement
| Feature | Detail |
|---|---|
| **Users** | Displays users with Role badges (`Admin`, `Manager`, `Operator`) and Status, plus Admin/Manager account drawer. |
| **Roles & Permissions** | Calm permission matrix (`Admin` locked read-only `✓` preventing self-lockout; `Manager` & `Operator` editable via `PUT /api/role-permissions`), displaying active user counts (`· N`), 2-tier action labels, tri-state module toggles with `view_*` prerequisites, and a sticky `Discard`/`Save` bar. |
| **Demo Links** | Admin-only extensible per-module demo toggle/URL manager (`Manager` & `Operator` rows bound live to `role_permissions` scoped to the module, with `Copy`, `ConfirmModal`-guarded `Rotate`, and instant kill-switch). |
| **General** | Admin-only 2-row panel in `UserManagement` (`Date format` selector defaulting to `dd/mm/yyyy` + `Standardize Word footer` `role="switch"` toggle defaulting ON) auto-saving via partial-merge `PUT /api/settings`. |

---

## 3. Component Map

```
Platform Shell
│
├── index.tsx / main.tsx    Mounts the React tree with <GoogleOAuthProvider>
│   └── App.tsx             Global state manager (PageId), URL parser
│       │
│       ├── AuthContext     Provides currentUser, roles, permissions, login/logout functions
│       │
│       ├── LoginPage       Displayed if currentUser is null
│       │
│       ├── Dashboard       Landing page (processes, forms, submissions, guide)
│       │
│       ├── UserManagement  User administration interface
│       │
│       └── [Other Modules] ProcessEditor, FormManager, FormFiller, etc.
```

### URL-Based Routing (`src/router.tsx`)
`App.tsx` renders `<RouterProvider router={router} />` inside `<ToastProvider>` and `<AuthProvider>`:
- **Internal Routes (`ProtectedRoute`):**
  - `AppLayout`: `/processes`, `/processes/:processId`, `/submissions` (`?form=`), `/contracts` (`Documents`, requires `view_contracts` or `design_contracts`), `/contracts/templates` (`design_contracts`), `/contracts/master-data` (`?list=`, `design_contracts`), `/reports`, `/trash` (`allowAdminOrDesign` incl. `design_contracts`), `/guide`, `/users`
  - `FullscreenLayout`: `/forms/:formId/edit`, `/forms/:formId/fill` (`?processId=`), `/submissions/:submissionId` (`?form=&mode=edit`), `/submissions/:submissionId/report`
  - Edge-to-edge authoring: `/processes/new`, `/processes/:processId/edit`, `/contracts/new` (`?templateId=`, `create_contract`), `/contracts/records/:recordId` (`?print=1`, `view_contracts`), `/contracts/templates/new` (`design_contracts`), `/contracts/templates/:templateId` (`?v=`, `design_contracts`), `/reports/new` (`?formId=`), `/reports/:reportId/edit` (`?formId=`)
- **Public & Auth Routes:** `/login` (`?redirect=` guarded by `sanitizeRedirectPath`), `/p/:slug`, `/f/:slug`, `/f/:slug/s/:submissionId`, `/f/:slug/r/:submissionId`, `/s/:submissionId`, `/r/:submissionId`, `/` (redirects + legacy `?page=fill`), and `*` (`NotFoundPage`).

---

## 4. Data Model

All auth-related types are defined in [`src/context/AuthContext.tsx`](src/context/AuthContext.tsx).

### `User` (`interface User`)
```typescript
export interface User {
  id: string;
  email?: string;
  username: string;
  password: string; // Plain text representation in UI (hashed in DB)
  full_name: string;
  title: string;
  role_id: RoleId;
  status: 'active' | 'inactive';
}
```

### `Role` & `RoleId`
```typescript
export type RoleId = 'admin' | 'supervisor' | 'operator';
```
Roles define the broad archetype of the user.

### `PermissionKey` (`export type PermissionKey`)
Fine-grained permissions mapped to roles via `RolePermissionsMatrix` (hydrated/persisted in `role_permissions` via `/api/role-permissions`):
- **Document Design**: `'view_document'`, `'design_document'`, `'version_document'`
- **Form Run**: `'fill_form'`, `'view_records'`, `'verify_records'`
- **Contracts**: `'view_contracts'`, `'create_contract'`, `'issue_contract'`, `'design_contracts'`
- **User Management**: `'manage_users'`, `'delete_users'` (defaults to `Admin` only; configurable in `Roles` matrix)

---

## 5. Key Flows

### Flow A: Authentication
```
User enters credentials / clicks Google Login
  └─ AuthContext.login() / loginWithGoogle()
       ├─ POST /api/auth/login OR POST /api/auth/google
       ├─ On Success: Stores JWT in localStorage('jwt_token')
       ├─ Stores user object in localStorage('currentUser')
       └─ Updates AuthContext state -> App.tsx re-renders to Dashboard
```

### Flow B: Deep Link to Form Fill
```
User navigates to `/?page=fill&processId=123&formName=ABC`
  └─ App.tsx useEffect (on mount)
       ├─ Parses URLSearchParams
       ├─ Detects `qPage === 'fill'`
       ├─ Sets selectedProcessId and selectedFormName state
       └─ Sets page = 'fill-form' -> renders FormFiller module directly
```

### Flow C: Manage Users
```
Admin navigates to User Management
  └─ UserManagement.tsx mounts
       ├─ AuthContext fetches GET /api/users
       ├─ Renders list of users
       └─ Admin creates user -> POST /api/users -> Refreshes context
```

---

## 6. Module Interface (Boundary Contracts)

### 6.1 Props Accepted by Main Components

**Dashboard** (`src/components/Dashboard.tsx`)
Receives callbacks from `App.tsx` to handle navigation out of the Dashboard into specific modules (`onSelectProcess`, `onEditProcess`, `onOpenFormManager`, etc.).

**UserManagement** (`src/components/UserManagement.tsx`)
Self-contained component. Relies entirely on `useAuth()` to get the current list of users and permission checks.

### 6.2 API Endpoints Consumed

| Method | Endpoint | Used By | Purpose |
|---|---|---|---|
| `POST` | `/api/auth/login` | AuthContext | Validate credentials, return JWT. Accepts **either** email or username in the same field. |
| `POST` | `/api/auth/check-email` | LoginPage | Email-first step: reports whether an account exists, driving progressive disclosure of the password vs. registration fields. |
| `POST` | `/api/auth/register` | LoginPage | Self-service account registration. |
| `POST` | `/api/auth/google` | AuthContext | Validate Google ID token, return JWT |
| `GET` | `/api/users` | AuthContext | Fetch user list (Admin/Supervisor only) |
| `POST` | `/api/users` | UserManagement | **Upsert.** Creates a user when `id` is absent from the body; updates that user when `id` is present. Password is preserved via `COALESCE` when omitted. |
| `DELETE` | `/api/users/:id` | UserManagement | Delete a user account |
| `GET` | `/api/role-permissions` | AuthContext | Hydrate dynamic `RolePermissionsMatrix` across all 3 roles |
| `PUT` | `/api/role-permissions` | UserManagement | Admin-only persisted save of the `RolePermissionsMatrix` |
| `GET` | `/api/settings` | SettingsContext | Hydrate workspace settings (`dateFormat`, `standardizeContractFooter`) |
| `PUT` | `/api/settings` | UserManagement | Admin-only partial-merge update of workspace `dateFormat` / `standardizeContractFooter` |
| `GET` | `/api/processes` | Dashboard | Fetch processes for listing |
| `GET` | `/api/forms` | Dashboard | Fetch unlinked forms for listing |

> There is **no `PUT /api/users/:id`**. Updates go through the `POST /api/users` upsert
> described above. See [`DESIGN_BACKEND.md`](DESIGN_BACKEND.md) for the full endpoint surface.

---

## 7. Known Design Constraints & Technical Debt

| Issue | Impact | Notes |
|---|---|---|
| **Passwords omitted from `GET /api/users` and hashed server-side** | Minimal exposure | Passwords are stored and verified with salted `scrypt` in `server.cjs`; UI only sends an optional password string on account creation or explicit password reset. |
| **Roles are hardcoded** | Extensibility limit | `RolePermissionsMatrix` is defined statically in `AuthContext.tsx`. Creating new roles requires a code change. |

---

## 8. Change Log

Architectural changes only — schema, contracts, invariants, routing structure. UI polish
lives in `git log`; run `git show <commit>` for the full diff of any entry below.

| Date | Commit | Change |
|---|---|---|
| 2026-12-11 | `CURRENT` | **Calm `Roles` Matrix, Locked `Admin` & Configurable `delete_users` (`UserManagement`, `AuthContext`, `server.cjs`):** Locked `admin` to full `DEFAULT_ROLE_PERMISSIONS_MAP.admin` on both UI (muted borderless `✓`) and `server.cjs`, added `delete_users` (defaulting to `Admin` only, unchecked for `Manager`/`Operator`, configurable via `Roles` matrix with `manage_users` prerequisite and backend `requirePermission(['delete_users'])` + anti-escalation guard), `· N` active user counts, 2-tier labels, tri-state module toggles, and a sticky `Discard`/`Save` bar. |
| 2026-12-11 | `CURRENT` | **Multi-Criteria 2-Layer `DashboardToolbar` & `UserManagement` Inactive Filter + `Delete` (`DashboardToolbar`, `UserManagement`, `index.css`):** Added `filterGroups` (`defaultValue`, `label`, `key`) to `DashboardToolbar` rendering a 2-layer left-opening submenu (in-place drill-down `< 640px`) and independent external chips next to Search while preserving 1-layer `filter` callers; pre-applied `statusFilter = 'active'` on `Users` as a dismissible `[Active ×]` chip (`All statuses` first as unfiltered state, plus `Show all` / `Show inactive` empty-state escape hatch) and added `delete_users`-guarded `Delete` user action in the `Edit User` drawer footer backed by `ConfirmModal` and `DELETE /api/users/:id`. |
| 2026-12-11 | `CURRENT` | **Settings (`UserManagement`) Minimalist Redesign (`UserManagement`, `DashboardToolbar`, `searchUtils`):** Collapsed header, subtitle, floating storage bar, and icon tab strip into one `DashboardToolbar bare` (`[←] \| Users \| Roles \| Demo Links \| General` + search/`roleFilter`/`[+]`), aligned all tabs to Single Hero `.paper-card` framing, applied Silent Normalcy (`· Inactive` inline, dropped `Status` column & `ROLE_COLORS`, hover-reveal `Edit`), moved `Storage`/`Cleanup` into `General`, and pruned legacy chrome. |
| 2026-12-11 | `CURRENT` | **Shared `StickyTableAddRow` Dual-Create Standard (`StickyTableAddRow`, `Dashboard`, `UserManagement`, `index.css`):** Extracted shared sticky bottom `+ New` footer (zero item count, `ResizeObserver` + viewport `.is-stuck` auto-detection, `overflow: clip` table cards) and wired it into `Processes → Forms` (Active), `Reports`, and `Settings → Users` alongside top `[+]` triggers. |
| 2026-12-10 | `CURRENT` | **`SystemTrashView` Hero Sheet & Toolbar Type Filter (`SystemTrashView`, `Dashboard`):** Converted `Trash` to match the unified Single Hero Sheet system (plain `ENTITY_LABELS`, monospace `ID`, `formatDateBySetting`, blank `Actions` header, `Restore` + Admin `⋯` `Delete`, footer item count + ghost `Empty Trash`) and hoisted type filtering into `DashboardToolbar`'s `⛛` popover via `trashTypeFilter`. |
| 2026-12-10 | `CURRENT` | **Symmetrical 2-Module Menu & User Dropdown Cleanup (`Dashboard`, `AppLayout`):** Consolidated top-level Dashboard segmented pill to `Processes \| Contracts` with identical `underlineSubTabStyle` sub-tabs (`Forms \| Submissions \| Reports` under `Processes`, `Documents \| Templates \| Master Data` under `Contracts`), hid `Reports` without `design_document`, removed duplicate `Trash` link from `AppLayout` dropdown, and relabeled `Users` to `Settings`. |
| 2026-12-10 | `CURRENT` | **Universal Dashboard Status & People Role Filters (`Dashboard`, `ContractsTabView`, `MasterDataHub`, `masterDataUtils`):** Extended `DashboardToolbar` filtering to `Processes` (`Active`/`Draft`/`Retired`), `Contracts → Templates` (`Active`/`Draft`), `Reports` (`Active`/`Draft`), and `Master Data → People` (`Company`/`Partner`/`Individual` via `classifyPersonRole`). |
| 2026-12-10 | `CURRENT` | **Unified Integrated Query Bar & Diacritic-Insensitive Search (`DashboardToolbar`, `Dashboard`, `SubmissionManager`, `MasterDataHub`, `ContractsTabView`, `SystemTrashView`, `searchUtils`):** Extracted `normalizeSearchText` into `src/utils/searchUtils.ts` across all Dashboard views, replaced 5 duplicated native `<select>` filters with `DashboardToolbarFilterConfig` portal popover & active clear chip inside `.dashboard-toolbar-query` (`260px`), removed the right-cluster hairline divider and duplicate Trash `Back` CTA, and standardized `.toolbar-create-btn--accent` on all creation-enabled tabs. |
| 2026-12-07 | `CURRENT` | **Workspace `Standardize Word footer` Toggle (`SettingsContext`, `UserManagement`, `server.cjs`):** Extended `workspace_settings` and `SettingsContext` with `standardizeContractFooter` (default `true`, partial-merge `PUT /api/settings`), surfacing a clean second hairline row (`role="switch"`) inside `Administration → General`. |
| 2026-12-08 | `CURRENT` | **Shared Auto-Save & Unified Header `[←] [💾↻]` (`useAutoSave`, `common/AutoSaveButton`, `WorkspaceRoutes`):** Extracted `useAutoSave` + `common/AutoSaveButton` into Platform Shell, migrated all 5 builders (`ContractBuilder`, `ContractFiller`, `FormBuilder`, `ReportBuilder`, `ProcessEditor`), and suppressed toast spam on silent auto-save callbacks in `ProcessEditorRoute` & `ReportBuilderRoute`. |
| 2026-12-08 | `CURRENT` | **Edge-to-Edge Studio Route Parity (`router.tsx`, `WorkspaceRoutes.tsx`, `ProcessEditor`):** Promoted `/processes/new` and `/processes/:processId/edit` out of `AppLayout` into fullscreen authoring routes matching Contracts/Reports and wired `onPreview` navigation. |
| 2026-12-07 | `CURRENT` | **System-Wide Configurable `Date format` (`dateFormatUtils`, `SettingsContext`, `DateInput`, `UserManagement`, `Dashboard`, `ProcessEditor`, `FormBuilder`, `FormFiller`, `ReportBuilder`, `FormReport`, `print/*`, `server.cjs`):** Separated ISO `YYYY-MM-DD` storage from locale-independent UI formatting (`dd/mm/yyyy` default), replaced native browser `<input type="date">` across workspaces with `DateInput`, unified static date displays via `formatDateBySetting`, and added Admin-only 1-line `General` configuration tab backed by `workspace_settings`. |
| 2026-12-08 | `CURRENT` | **Trash Collision Skip, Toast Variants & Concise Trash Confirmations (`ToastContext`, `Dashboard`, `SystemTrashView`):** Extended `ToastProvider` with `'error' \| 'warning' \| 'info'` variants, included `/api/trash/ids` (`trashedFormIds`) in `Dashboard` duplicate ID generation and Reports `Source Form` status indicator, and streamlined `SystemTrashView` `ConfirmModal` copy to canonical `Cancel`/`Delete` actions with 1-sentence impact notices. |
| 2026-12-08 | `CURRENT` | **Process View Fullscreen Studio Route Promotion (`router.tsx`, `PublicRoutes.tsx`):** Moved `/processes/:processId` out of `AppLayout` into fullscreen studio routes alongside `ProcessEditor` and Contracts, and removed the redundant `.app-container` wrapper around `SharedProcessRoute` (`/p/:slug`). |
| 2026-12-08 | `CURRENT` | **Lazy-Load `BPMNGuide` in Shell (`Dashboard.tsx`):** Converted `BPMNGuide` to `React.lazy` + `<Suspense>` so `bpmn-js/lib/Viewer` and its stylesheets stay isolated from the root `index` bundle. |
| 2026-12-08 | `CURRENT` | **Direct `FormBuilderRoute` & Form Prefetch (`WorkspaceRoutes.tsx`, `router.tsx`, `Dashboard.tsx`):** Added standalone `FormBuilderRoute` loading `FormBuilder` directly (prefetching `formCache` + `?fields=form-context` + `PATCH /api/processes/:id/unlink-form`) for `/forms/:formId/edit` without mounting `ProcessEditor`, and added hover prefetch on Dashboard form `Edit` menu trigger. |
| 2026-12-10 | `CURRENT` | **Global Same-Origin API Auth Interceptor & Session Expiry (`authHeaders.ts`, `main.tsx`, `AuthContext.tsx`):** Added `installAuthFetchInterceptor()` attaching `Authorization: Bearer` tokens strictly to same-origin `/api/*` requests (skipping R2/external URLs & public auth routes) and clearing local/demo sessions upon `401` `TOKEN_EXPIRED` / `INVALID_TOKEN` / `ACCOUNT_INACTIVE` (`auth:session-expired`). |
