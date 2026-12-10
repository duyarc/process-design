# Report Builder — Module Design Document

---

## Header Block

| Field | Value |
|---|---|
| **Module Name** | Report Builder |
| **Status** | Implemented & Verified |
| **Document Version** | 5.16 |
| **Verified At Commit** | (2026-12-10) — Process Step Report Linking (`/api/reports?fields=list` projection + SWR cache, permanent-delete cleanup from `ProcessStep.reportIds`, and `ProcessReader`/`ProcessEditor` `Open` → `/submissions?form=:linkedFormId` & `Edit` → `ReportBuilder` integration), plus `ReportBuilder` Edge-to-Edge Studio layout parity (`52px` Header, shared `FormVersionsPopover`, `.lifecycle-stepper-tray`, `INSERT` sub-bar, `272px` `Fields` drawer & `300px` `Report Settings` Inspector), trashed source-form guard, unified `useAutoSave`, URL routes, and `FormReport` verified against source |

### Quick File Index

| File | Role |
|---|---|
| [`src/components/ReportBuilder.tsx`](src/components/ReportBuilder.tsx) | 3-panel authoring tool for configuring report templates |
| [`src/components/report/FieldScoringInspector.tsx`](src/components/report/FieldScoringInspector.tsx) | Dedicated sub-component for field-level dual scoring rules & weights |
| [`src/components/report/RadarChartBlock.tsx`](src/components/report/RadarChartBlock.tsx) | Minimalist borderless 1-column Radar Chart renderer inside `INFO_GRID` cells |
| [`src/components/report/BarChartBlock.tsx`](src/components/report/BarChartBlock.tsx) | Minimalist borderless Bar Chart renderer with live commentary inside `INFO_GRID` cells |
| [`src/components/report/RadarChartInspector.tsx`](src/components/report/RadarChartInspector.tsx) | Right Sidebar Inspector for Radar Chart (Option B/D Summary Drop-Slot, strict `38px|48px|18px` alignment, two-way weight sync) |
| [`src/components/report/BarChartInspector.tsx`](src/components/report/BarChartInspector.tsx) | Right Sidebar Inspector for Bar Chart (Option B/D Summary Drop-Slot, two-way weight sync, and `NHẬN XÉT` commentary range editor) |
| [`src/components/common/SmartNumberInput.tsx`](src/components/common/SmartNumberInput.tsx) | Streamlined spinless numeric input with instant auto-select on focus, local draft backspace editing, and keyboard arrow stepping |
| [`src/components/report/FormReferenceCanvas.tsx`](src/components/report/FormReferenceCanvas.tsx) | Dedicated sub-component for rendering source form WYSIWYG A4 sheet |
| [`src/components/FormReport.tsx`](src/components/FormReport.tsx) | Interactive report viewer for single submission records |
| [`src/components/print/PrintReport.tsx`](src/components/print/PrintReport.tsx) | Dedicated A4/PDF print renderer complying with DESIGN_UI_UX.md |
| [`src/components/print/PrintScoring.tsx`](src/components/print/PrintScoring.tsx) | Dedicated minimalist A4/PDF print renderer for `tab Form` Scoring Blueprint matching `PrintBlankForm` |
| [`src/components/print/printShared.tsx`](src/components/print/printShared.tsx) | Shared print hooks and components (`usePrintLogo`, `PrintDocumentStyles`, `PrintTitleBlock`, `PrintSectionHeader`, `PrintPageFooter`) |
| [`src/utils/tableFieldExtractor.ts`](src/utils/tableFieldExtractor.ts) | Core extraction engine converting TABLE/Likert/Matrix into FormFieldISO |
| [`src/utils/reportScoring.ts`](src/utils/reportScoring.ts) | Pure calculation utility for multi-level hierarchical scoring, weights & `buildFormScoringBlueprintMap` |
| [`src/utils/reportChartUtils.ts`](src/utils/reportChartUtils.ts) | Pure calculation utility for Radar/Bar charts (`resolveChartSummaryState`, `buildRadarPolygonPoints`, `wrapSvgAxisLabel`, `resolveScoreRangeComment`) |
| [`src/utils/reportCompute.ts`](src/utils/reportCompute.ts) | Headless hybrid calculation engine (Compute stage) |
| [`src/types.ts`](src/types.ts) | Shared types: `ReportTemplateISO`, `ReportBlockConfig`, `ReportChartItemConfig`, `ChartComponentItem`, `SummaryFieldBinding`, `ScoreRangeCommentRule`, `ReportRevisionEntry`, `ReportDataModel`, `FieldEvaluationResult`, `ReportFieldRuleOverride` |

> **Update rule:** Whenever any files belonging to this module are created or modified, update
> the "Verified At Commit" field and add an entry to the [Change Log](#4-change-log) at the
> bottom of this document. Cite symbol names, never line numbers.

---

## 1. Purpose & Scope

### What This Module Does
- **Record Reporting (1-to-1):** Ingests a single filled form submission, transforms raw field inputs against engineering specifications with optional report-level rule overrides, and generates an actionable, insight-rich document (e.g., Inspection Scorecard, Audit Summary, Compliance Certificate).
- **Structured Visual Layout:** Formats computed metrics into structured visual presentations reusing FormBuilder block designs (`TITLE`, `SECTION_LABEL`, `INFO_GRID`, `TABLE`, `SIGN`).
- **Multi-Channel Distribution:** Delivers reports for interactive on-screen viewing and formatted A4/PDF document export.
- **Empty State Fallback:** Informs operators if no report template is yet configured for a submission with a direct button to build one.

### Future Scope (Phase 2)
- **Summary Reporting (1-to-N):** Consolidating multiple submissions across time, shifts, operators, or batches for trend analysis, yield metrics, and Pareto distributions.

### What This Module Does NOT Do
- **Does not collect raw form data** — handled by Form Operations (`FormFiller.tsx`).
- **Does not author base form input schemas** — handled by Form Designer (`FormBuilder.tsx`).
- **Does not route workflows or SOP steps** — handled by Process Designer (`ProcessEditor.tsx`).

---

## 2. Core 4-Stage Architecture

The module operates on a linear 4-stage processing and rendering pipeline:

```
[ 1. Source ] ───► [ 2. Compute ] ───► [ 3. Layout ] ───► [ 4. Distribute ]
```

### Stage 1: Source (Data Ingestion & Scope)
- Ingests the raw single submission payload and its corresponding form template metadata.
- Exposes a strict 4-tier field data tree (`H1 Pillar` ➔ `H2 Sub-section (strictly titleFormat === 'H2')` ➔ `Element (TABLE / INFO_GRID indented one level below H2)` ➔ `Field`) on the left panel for selection and binding.

### Stage 2: Compute (Hybrid Engine)
- Headless TypeScript calculation worker executing field rules.

### Stage 3: Layout (Edge-to-Edge 3-Pane Studio & Canvas)
- Mirrors `FormBuilder`'s Edge-to-Edge Studio architecture (`52px` Studio Header + Draft-only `38px` `INSERT` Sub-Bar + `.process-studio-body`): collapsible `272px` `Fields` drawer (`fieldsPanelOpen`), live A4/A5 Canvas (`Form | Report` switcher), and collapsible `300px` Right Inspector (`inspectorOpen`, defaulting to `Report Settings` with Source Form, Sample Submission, and Page Size). Uses shared `FormVersionsPopover<ReportRevisionEntry>` and `FormPublishModal`.

### Stage 4: Distribute (Interactive & Print)
- Interactive viewer and A4/PDF portal.

---

## 3. Integration Points

- **Platform Shell:**
  - 4th Top Nav Tab (`[Reports]`) in `Dashboard.tsx` acting as the central Report Hub.
- **Form Operations:**
  - `[📊 Report Template]` shortcut button on `Forms` table.
  - `[📄 View Report]` shortcut button on `Submissions` table.

---

## 3.1 Quy chuẩn Mã màu Ngữ nghĩa theo Thang điểm (Chart Semantic Color Specification — Single Source of Truth)

Mọi thành phần biểu đồ trong hệ thống (Bar Chart, Radar Chart, Inspector Panel, và bản in PDF) **BẮT BUỘC** dùng chung hàm thuần túy duy nhất tại [`src/utils/reportChartUtils.ts`](src/utils/reportChartUtils.ts):
- `function getScoreColorHex(score: number): string`
- `function getScoreSemanticColor(score: number): 'green' | 'amber' | 'red'`

> **Quy tắc bảo trì (Quick Update Guide):** Khi cần thay đổi ngưỡng điểm phân loại hoặc đổi bảng mã màu (palette), **CHỈ CẦN SỬA DUY NHẤT** hàm `getScoreColorHex` trong [`src/utils/reportChartUtils.ts`](src/utils/reportChartUtils.ts). Tuyệt đối cấm hardcode mã màu hoặc `var(--primary)` trực tiếp tại các component hiển thị điểm.

### Bảng Ngưỡng Điểm & Mã Màu Chuẩn (Thang 5.0)

| Ngưỡng điểm (`score`) | Phân loại Ngữ nghĩa | Mã màu Hex | Tên biến / Màu sắc |
|---|---|---|---|
| **`score >= 3.5`** (`3.5` – `5.0`) | **Tốt / Đạt chuẩn** (`green`) | `#0d9488` | Teal / Emerald Green |
| **`2.0 <= score < 3.5`** (`2.0` – `3.4`) | **Trung bình / Cảnh báo** (`amber`) | `#d97706` | Amber / Orange |
| **`score < 2.0`** (`0.0` – `1.9`) | **Yếu / Rủi ro / Chưa đạt** (`red`) | `#ef4444` | Red / Danger |

### Danh sách Thành phần Giao diện Đồng bộ (`overallColorHex` & `colorHex`)

1. **`BarChartBlock.tsx`** (Dùng chung cho `ReportBuilder`, `FormReport`, `PrintReport`):
   - Badge vòng tròn số thứ tự (`displayNum`): `background: getScoreColorHex(activeOverallScore)`
   - Con số điểm tổng hợp góc phải (`activeOverallScore / 5`): `color: getScoreColorHex(activeOverallScore)`
   - Thanh Progress Bar tổng hợp (`overallPercent`): `background: getScoreColorHex(activeOverallScore)`
   - Viền trái khung Nhận xét (`commentText`): `borderLeft: 3px solid ${getScoreColorHex(activeOverallScore)}`
   - Điểm & Thanh Progress Bar của từng tiêu chí con (`chart.components`): `getScoreColorHex(item.score)`
2. **`RadarChartBlock.tsx`** (Dùng chung cho `ReportBuilder`, `FormReport`, `PrintReport`):
   - Badge vòng tròn số thứ tự (`displayNum`): `background: getScoreColorHex(activeOverallScore)`
   - Con số điểm tổng hợp góc phải (`activeOverallScore / 5`): `color: getScoreColorHex(activeOverallScore)`
   - Điểm trên từng đỉnh trục mạng nhện (`lbl.scoreColor`): `getScoreColorHex(comp.score)`
3. **`BarChartInspector.tsx` & `RadarChartInspector.tsx`**:
   - Badge điểm tổng hợp (cả khi gán `boundField` lẫn khi tính tự động `combinedScore`): `getScoreColorHex(boundField ? boundField.score : combinedScore)`
   - Điểm từng dòng thành phần con: `getScoreColorHex(item.score)`

---

## 4. Change Log

| Date | Change |
|---|---|
| 2026-12-05 | **URL Routing & Unsaved Navigation Guard (`ReportBuilder`, `WorkspaceRoutes`):** Wired `/reports/new`, `/reports/:reportId/edit`, and `/submissions/:submissionId/report` routes, and added `useUnsavedNavigationGuard(!loading && !isSaved)` with `ConfirmModal` in `ReportBuilder.tsx`. |
| 2026-11-06 | **INFO_GRID Unlabeled Field Label Reservation in `printShared.tsx` (`printShared`):** Updated `renderReportField` to retain label row with `\u00A0`, `minHeight: '1.2em'`, and `userSelect: cleanLabel ? 'auto' : 'none'` when `!isLabelHidden` even if `cleanLabel` is empty, ensuring field inputs/boxes align horizontally with adjacent fields across reports. |
| 2026-10-13 | **`INFO_GRID` Long Label Wrapping in `PrintScoring.tsx` (`PrintScoring`):** Synchronized `PrintScoring.tsx` with `PrintBlankForm.tsx` and `PrintFilledForm.tsx` by detecting long single-line text/number question labels (`isLongTextLabel` when `cleanLabel.length > 45 \|\| cleanLabel.includes('\n')`) and rendering them with `whiteSpace: 'pre-wrap'`, `wordBreak: 'break-word'`, `flexDirection: 'column'`, and full-width (`width: '100%'`) dotted baseline so long assessment questions never overflow the A4 print sheet width. |
| 2026-09-29 | **Unified Chart Semantic Color Specification (`reportChartUtils`, `BarChartBlock`, `RadarChartBlock`, `BarChartInspector`, `RadarChartInspector`):** Synchronized overall & item chart colors to `getScoreColorHex()`. |
| 2026-09-29 | **Cross-Block `INFO_GRID` Field Drag-and-Drop Fix & `ruleOverrides` Migration (`ReportBuilder`):** Added reorder MIME branch, empty-slot drop handlers, and `moveFieldBetweenBlocks` rule migration. |
| 2026-09-29 | **Option 3 Stacked Label Layout, Badge Tags & Data Pruning (`types`, `printShared`, `ReportBuilder`):** Added `hideUncheckedOptions` / `hideEmptyFields` and stacked/tag field rendering. |
| 2026-09-29 | **Insert Layout Block Immediately After Active Block (`formUtils`, `ReportBuilder`):** Applied `insertAfterActive` helper across block/chart insertions. |
| 2026-09-29 | **Fix Chart Drag-to-Reorder in INFO_GRID (`ReportBuilder`):** Added chart MIME guard so events bubble cleanly. |
| 2026-09-29 | **Full Chart Drag-to-Reorder & Cross-Block Move (`ReportBuilder`):** Added `reorderChartInBlock` and `moveChartBetweenBlocks`. |
| 2026-09-29 | **Canvas Drag-to-Reorder Layout Blocks (`ReportBuilder`):** Added block-level drag handles and drop zones. |
| 2026-12-08 | **Shared `useAutoSave` & Top-Left `[←] [💾↻]` (`ReportBuilder.tsx`, `WorkspaceRoutes.tsx`):** Migrated draft persistence onto `useAutoSave` (`1200ms` snapshot diff without overwriting active typing on silent responses, `flushBeforeAction` before Back/Publish), moved `[←] [💾↻]` to top-left (PA 1), and removed right-side `Save`/`X` buttons. |
| 2026-12-08 | **Trashed Source-Form Guard & Toast Alerts (`ReportBuilder.tsx`):** Removed silent `formList[0]` fallback when `initialFormId` or saved `linkedFormId` is in Trash, added `/api/trash/ids` lookup and thin non-blocking warning bar below the topbar, and replaced publish/restore `alert()` dialogs with `showToast(..., 'error' \| 'warning')`. |
| 2026-12-08 | **Edge-to-Edge Studio Layout Parity (`ReportBuilder.tsx`, `FormVersionsPopover.tsx`):** Aligned `ReportBuilder` 1:1 with `FormBuilder`: `52px` Studio Header (`.process-calm-input` inline `Report ID`/`Report Title` + `linkedFormId /` tab shortcut, `v{major}.{minor}` `FormVersionsPopover<ReportRevisionEntry>`, `[Form \| Report]` `.process-segmented-tray`, `.lifecycle-stepper-tray` + `FormPublishModal`, `32×32` `.header-icon-btn` actions, Draft `⋯` `Delete`), Draft-only `38px` `INSERT` sub-bar (`Title`/`Section`/`Info Grid`/`Table`/`Radar`/`Bar`/`Sign` with click + drag chart support), `.process-studio-body` with collapsible `272px` `Fields` drawer & `300px` Inspector (`Report Settings` housing `Source Form`, `Sample Submission`, and `Page Size`, removing `40px` rail and `Properties \| Versions` tabs), and unified top-right hover/selected block chrome. |
| 2026-12-10 | **Process Step Integration & Lightweight List Projection (`server.cjs`, `ProcessEditor`, `ProcessReader`, `WorkspaceRoutes`):** Added `?fields=list` lightweight projection + SWR headers to `GET /api/reports`, permanent-delete process cleanup for `report` Trash items, and Process work-step linking (`ProcessStep.reportIds`, opening `/submissions?form=:linkedFormId` from `ProcessReader` and `ReportBuilder` for authoring). |





