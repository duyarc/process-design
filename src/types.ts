export type StepDocumentType = 'form' | 'report' | 'contract';

export interface StepDocumentRef {
  type: StepDocumentType;
  id: string;
}

export interface ProcessStep {
  id: string;
  role: string;
  action: string;
  bpmnShape?: 'task' | 'subprocess' | 'exclusive-gateway' | 'start-event' | 'end-event' | 'message-end-event';
  subProcessId?: string;
  nextStepId?: string;
  nextStepIds?: string[];
  color?: string;
  branchYesLabel?: string;
  branchYesTargetId?: string;
  branchNoLabel?: string;
  branchNoTargetId?: string;
  producesForm?: boolean;
  formName?: string;
  formNames?: string[];
  reportIds?: string[];
  contractTemplateIds?: string[];
  layoutX?: number;
  layoutY?: number;
  layoutWaypointsMap?: { [targetId: string]: { x: number; y: number }[] };
  layoutCatchWaypoints?: { x: number; y: number }[];
  formLayouts?: Record<string, { x: number; y: number; waypoints?: { x: number; y: number }[]; labelX?: number; labelY?: number; labelW?: number; labelH?: number }>;
  labelX?: number;
  labelY?: number;
  labelW?: number;
  labelH?: number;
}

export interface LinkedWorkStepInfo {
  id: string;
  stepIndex: number;
  action: string;
  role: string;
}

export interface FormField {
  id: string;
  checkItem: string;
  locationCode: string;
  targetRange: string;
  reactionProtocol: string;
  frequency?: string;
}

export interface RadioOption {
  label: string;   // Nhãn hiển thị — ví dụ: "Đạt", "Loại B"
  value: string;   // Giá trị lưu   — ví dụ: "PASS", "GRADE_B", "__other__"
  isPass?: boolean; // Lựa chọn này có được tính là đạt không?
  isOther?: boolean; // Lựa chọn "Khác" cho phép người điền tự gõ nội dung tự do
  group?: string;  // Tên nhóm danh mục (ví dụ: "Nông sản", "Thủy hải sản")
}

export interface FormDesignerField {
  id: string;
  label: string;
  type: 'text' | 'number' | 'date' | 'time' | 'checkbox' | 'radio' | 'signature';
  options?: string[];
}

export interface SOPSignOff {
  name: string;
  title: string;
}

export interface SOPSignOffs {
  author?: SOPSignOff;
  reviewers?: SOPSignOff[];
  authorisers?: SOPSignOff[];
  effectiveDate?: string;
}

export type ProcessVersionSummary = Pick<
  Process,
  'id' | 'title' | 'version' | 'status' | 'lastUpdated' | 'parentProcessId' | 'sopSignoffs'
>;

export interface ProcessReaderPreloadData {
  process: Process;
  allVersions?: ProcessVersionSummary[];
  allForms?: any[];
  allReports?: any[];
  allContractTemplates?: any[];
  trashedFormIds?: string[];
  trashedReportIds?: string[];
  trashedContractTemplateIds?: string[];
}

export interface Process {
  id: string;
  parentProcessId: string;
  status: 'Draft' | 'Pending Review' | 'Active' | 'Superseded' | 'Retired';
  title: string;
  description: string;
  version: string;
  lastUpdated: string;
  roles: string[];
  steps: ProcessStep[];
  formFields: FormField[];
  sopSignoffs?: SOPSignOffs;
  versions?: ProcessVersionSummary[];
  is_public?: boolean;
  isPublic?: boolean;
  deletedAt?: string | null;
  deletedBy?: string | null;
  workflowFormsData?: {
    [formName: string]: {
      pdfName?: string;
      pdfUrl?: string;
      pdfKey?: string;
      pdfSize?: number;
      // ISO 2026 Form Builder Additions
      formId?: string;
      formTitle?: string;
      version?: string; // vX.Y (YYYY-MM-DD)
      status?: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
      isPublic?: boolean;
      publicPermission?: 'fill' | 'view';
      is_public?: boolean;
      public_permission?: 'fill' | 'view';
      layoutBlocks?: LayoutBlockISO[];
      revisionHistory?: FormRevisionEntry[];
    }
  };
}

export interface SubtableColumn {
  id: string;
  label: string;
  type: 'static_text' | 'text' | 'phone' | 'number' | 'date' | 'time' | 'rating' | 'select';
  width?: string;
  align?: 'left' | 'center' | 'right';
  placeholder?: string;
  ratingScale?: 3 | 5;
  options?: RadioOption[];
  dateMode?: 'single' | 'range';
}

export interface FormFieldISO {
  id: string;
  type: 'label' | 'text' | 'phone' | 'number' | 'date' | 'time' | 'checkbox' | 'radio' | 'signature' | 'photo' | 'subtable' | 'rating' | 'likert_scale' | 'select' | 'image' | 'location';
  checkItem: string;
  placeholder?: string; // For input/photo placeholder or instruction text
  locationCode: string;
  sectionH1?: string; // Section H1 header (e.g. "I. THÔNG TIN DOANH NGHIỆP")
  sectionH2?: string; // Section H2 sub-header or group title (e.g. "1. Character - Uy tín")
  minSpec?: number;
  maxSpec?: number;
  unit?: string;
  targetRange?: string; // For text/boolean targets e.g. "Released & functional"
  options?: RadioOption[]; // For radio type: list of selectable options
  optionGroups?: string[]; // Danh sách nhóm tùy chọn (bao gồm cả các nhóm rỗng/trống)
  frequency?: string;
  reactionProtocol: string;
  timeMode?: 'single' | 'dual';
  dateMode?: 'single' | 'range';
  isCustomId?: boolean;
  ratingScale?: 3 | 5; // Rating scale: 3 or 5 stars (default: 5)
  likertVariant?: 'scale' | 'stars'; // Scale display variant: 'scale' = Linear Point/Label, 'stars' = Star Rating
  scaleOptions?: string[]; // For 'likert_scale': list of scale labels e.g. ['1', '2', '3', '4', '5']
  subtableColumns?: SubtableColumn[];
  subtableDefaultRows?: number;
  subtableStaticData?: Record<number, Record<string, string>>;
  rowSpan?: number; // Row span in INFO_GRID (e.g. 1, 2, 3, 4)
  colSpan?: number; // Column span in INFO_GRID (e.g. 1, 2, 3, or -1 for full width)
  guidance?: string; // Hướng dẫn chi tiết / Tiêu chí đánh giá / Minh chứng cần kiểm tra
  imageUrl?: string; // Reference image URL or storage key for 'image' field type
  imageAspectRatio?: 'banner' | '16:9' | '4:3' | '1:1' | 'auto'; // Aspect ratio preset
  imageCaption?: string; // Caption or description displayed beneath the image
  imageWidthMode?: 'full' | 'bleed' | 'fit'; // Layout width mode: 'full' (100% lề văn bản), 'bleed' (tràn mép viền trang), 'fit' (thu gọn tỷ lệ)
  showMiniMap?: boolean; // For 'location' field type: whether to render the visual mini map (default: true)
  mapType?: 'roadmap' | 'satellite'; // For 'location' field type: default map layer mode (default: 'roadmap')
}

export interface FormRevisionEntry {
  version: string;
  date: string;
  author: string;
  change: string;
  layoutBlocks?: LayoutBlockISO[];
  status?: string;
}

export interface MatrixConfigISO {
  rowHeader: string;         // Tiêu đề dòng (e.g. "Lớp")
  rowCount: number;          // Số lượng dòng (e.g. 17)
  columnHeader: string;      // Tiêu đề nhóm cột (e.g. "Tên hàng, quy cách")
  columns: string[];         // Danh sách tên cột sản phẩm (e.g. ["SP 1", "SP 2", "SP 3"])
  showTotalColumn: boolean;  // Có hiện cột tính tổng dòng không
  totalColumnHeader: string; // Tiêu đề cột tổng (e.g. "Tổng mỗi lớp")
  showNotesColumn: boolean;  // Có hiện cột ghi chú không
  notesColumnHeader: string; // Tiêu đề cột ghi chú (e.g. "Ghi chú")
  columnAlign?: 'left' | 'center'; // Canh lề cột (trái hoặc giữa)
}

export interface ColumnSummaryRowConfig {
  id: string;
  label: string;
  type: 'sum' | 'manual' | 'manual_number' | 'manual_text' | 'percentage' | 'multiply' | 'sum_all';
  percentageValue?: number;
  percentageOfId?: string;
  sumRowIds?: string[];
  sumRowOperators?: { [rowId: string]: '+' | '-' };
  manualPlaceholder?: string;
  unit?: string;
  multiplyRowIds?: [string, string];
  mergeLeadingEmpty?: boolean; // Mặc định true (hoặc undefined): tự động gộp các ô trống phía trước
  footerFields?: FormFieldISO[]; // Danh sách các trường điền nhúng vào khoảng trắng bên trái của dòng chân bảng
  multiplyFieldId?: string; // Tùy chọn nhân với 1 footer field (ví dụ: trường Tỷ giá)
}

export interface TableColumnConfig {
  id: string;
  label: string;
  width: string; // e.g. "20%" or "150px"
  type: 'static_text' | 'text' | 'phone' | 'number' | 'checkbox' | 'radio' | 'date' | 'time' | 'rating' | 'likert_scale' | 'select';
  options?: RadioOption[];
  align?: 'left' | 'center' | 'right';
  checkboxLayout?: '1-column' | '2-column';
  timeMode?: 'single' | 'dual';
  dateMode?: 'single' | 'range';
  ratingScale?: 3 | 5; // Rating scale: 3 or 5 stars (default: 5)
  scaleOptions?: string[]; // For 'likert_scale': list of scale labels, e.g. ['Easy to Answer', 'Could Answer', 'Difficult to Answer']
  summaryRows?: ColumnSummaryRowConfig[];
  placeholder?: string;
  unit?: string;
  locked?: boolean; // If true: cannot delete or change type (used for structural cols in CHECKLIST_TABLE)
  hidden?: boolean; // If true: do not render in canvas/print layout
}

export interface TableRowConfig {
  id: string;
  lineCount?: number; // Number of handwriting lines in this row. Default = 1. Range: 1–5.
  isGroupHeader?: boolean; // If true: full-width group header row spanning all columns
  groupTitle?: string; // Title for the group header row (e.g. 'I. Bao bì và đóng gói')
  guidance?: string; // Hướng dẫn chi tiết cho dòng kiểm tra
}

export type TitleFormatISO = 'H1' | 'H2' | 'BODY' | 'NONE';

export interface BlockVisibilityCondition {
  enabled: boolean;
  sourceType: 'table_row' | 'field';
  triggerBlockId: string;
  triggerRowId?: string;
  triggerColId?: string;
  triggerFieldId?: string;
  operator: 'in' | 'equals' | 'not_equals';
  expectedValues: string[];
}

export interface LayoutBlockISO {
  id: string;
  /** 
   * @deprecated 'CHECKLIST_TABLE' is retired for new form creation in FormBuilder (superseded by 'TABLE').
   * Retained for backward compatibility with historical saved form templates.
   */
  type: 'TITLE' | 'INFO_GRID' | 'CHECKLIST_TABLE' | 'MATRIX_TABLE' | 'SIGN' | 'TABLE' | 'SECTION_LABEL';

  columns: 1 | 2 | 3 | 4;
  columnWidths?: number[];
  title: string;
  fields: FormFieldISO[];
  logo?: string;
  description?: string;
  guidance?: string; // Hướng dẫn chi tiết / tiêu chuẩn chung cho toàn khối
  sectionFormat?: 'H1' | 'H2';
  titleFormat?: TitleFormatISO;
  borderStyle?: 'grid' | 'borderless' | 'horizontal_only'; // Table border style: default 'grid'
  columnLabels?: {
    stt: string;
    item: string;
    target: string;
    reaction: string;
  };
  matrixConfig?: MatrixConfigISO;
  tableColumns?: TableColumnConfig[];
  tableRows?: TableRowConfig[];
  tableData?: { [rowId: string]: { [colId: string]: string } };
  cellOptionsMap?: { [cellKey: string]: RadioOption[] };
  cellPlaceholderMap?: { [cellKey: string]: string };
  cellUnitMap?: { [cellKey: string]: string };
  showDate?: boolean;
  datePosition?: 'A' | 'B';
  showRecordNumber?: boolean;
  recordNumberLabel?: string;
  dateLabel?: string;
  hideSTT?: boolean;
  hideHeader?: boolean;
  visibilityCondition?: BlockVisibilityCondition;
}

export interface FormTemplateISO {
  formId: string;
  formTitle: string;
  version: string; // clean semver: "v0.1", "v1.2"
  status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  effectiveDate?: string; // ISO date string "YYYY-MM-DD", set on publish
  updatedAt?: string; // ISO timestamp or simple date, set on save
  pageSize?: 'A4' | 'A5_LANDSCAPE';
  isPublic?: boolean;
  publicPermission?: 'fill' | 'view';
  is_public?: boolean;
  public_permission?: 'fill' | 'view';
  defaultFocusMode?: boolean;
  defaultGuidanceExpanded?: boolean;
  default_guidance_expanded?: boolean;
  deletedAt?: string | null;
  deletedBy?: string | null;
  deleted_at?: string | null;
  deleted_by?: string | null;
  layoutBlocks: LayoutBlockISO[];
  revisionHistory: FormRevisionEntry[];
}

export interface SubmissionFieldSnapshot {
  id: string;
  checkItem: string;
  locationCode: string;
  targetRange: string;
  reactionProtocol: string;
  value: string;
  status: 'PASS' | 'FAIL';
}

export interface Submission {
  id: string;
  processId: string;
  formId: string;
  formVersion: string;
  operatorId: string;
  submittedAt: string;
  status: 'SUBMITTED' | 'PASS' | 'FAIL' | 'ABNORMALITY';
  formData: SubmissionFieldSnapshot[];
  mediaUrls?: string[];
  supervisorSignoff?: {
    signedBy: string;
    signedAt: string;
    notes?: string;
  } | null;
  accessToken?: string;
  deletedAt?: string | null;
  deletedBy?: string | null;
}


/**
 * Formats a clean version string for display.
 * @param version - clean semver string, e.g. "v0.1"
 * @param status  - form status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED'
 * @param effectiveDate - ISO date string "YYYY-MM-DD", set on publish
 * @param updatedAt - ISO timestamp or simple date, set on save (used as date for DRAFT)
 */
export function formatFormVersion(version: string, status?: string, effectiveDate?: string, updatedAt?: string): string {
  if (!version) return '';
  // Normalize: strip any legacy suffix still in DB during transition
  const clean = version.replace(/\s*\([^)]*\)/g, '').trim();
  const display = clean.startsWith('v') ? 'V' + clean.slice(1) : clean; // "v0.1" -> "V0.1"

  if (status === 'DRAFT') {
    if (updatedAt) {
      const datePart = updatedAt.split('T')[0];
      const parts = datePart.split('-');
      if (parts.length === 3) {
        const [yyyy, mm, dd] = parts;
        return `${display}-${dd}.${mm}.${yyyy} (draft)`; // "V0.1-10.07.2026 (draft)"
      }
    }
    return `${display} (draft)`;
  }
  if (status === 'ACTIVE') {
    const targetDate = effectiveDate || updatedAt;
    if (targetDate) {
      const datePart = targetDate.split('T')[0]; // handle ISO "2026-07-29T00:00:00.000Z"
      const parts = datePart.split('-');
      if (parts.length === 3) {
        const [yyyy, mm, dd] = parts;
        return `${display}-${dd}.${mm}.${yyyy}`; // "V1.0-29.07.2026"
      }
    }
  }

  // Fallback for legacy embedded dates (e.g. in older submissions)
  const matchWithDate = version.match(/v?(\d+)(?:\.\d+)?\s*\((\d{4})-(\d{2})-(\d{2})\)/i);
  if (matchWithDate) {
    const year = matchWithDate[2];
    const month = matchWithDate[3];
    const day = matchWithDate[4];
    return `${display}-${day}.${month}.${year}`;
  }

  return display; // ARCHIVED or unknown: "V0.1"
}

export function getColStyleWidth(colId: string, _colWidth: string, tableColumns: any[]): string {
  if (!tableColumns || tableColumns.length === 0) return 'auto';
  if (tableColumns.length === 1) return '100%';

  const colIdx = tableColumns.findIndex(c => c.id === colId);
  if (colIdx === -1) return 'auto';

  const n = tableColumns.length;
  const nonLastCols = tableColumns.slice(0, n - 1);

  // Check how many non-last columns have valid explicit numeric widths
  const nonLastParsed = nonLastCols.map(c => {
    const wStr = (c.width || '').toString().trim();
    const val = parseFloat(wStr);
    return isNaN(val) || val <= 0 ? null : val;
  });

  const hasAnyExplicit = nonLastParsed.some(v => v !== null);

  if (!hasAnyExplicit) {
    // If no non-last columns have explicit widths, divide equally
    const eqPct = (100 / n).toFixed(2);
    if (colIdx === n - 1) {
      const rest = (100 - parseFloat(eqPct) * (n - 1)).toFixed(2);
      return `${rest}%`;
    }
    return `${eqPct}%`;
  }

  // Count unconfigured non-last columns
  const unconfiguredCount = nonLastParsed.filter(v => v === null).length;
  const explicitSum = nonLastParsed.reduce((acc: number, v) => acc + (v !== null ? v : 0), 0);

  // Default width for unconfigured non-last columns if there's space left
  const remainingForUnconfigured = Math.max(0, 100 - explicitSum);
  const defaultPerUnconfigured = unconfiguredCount > 0 ? remainingForUnconfigured / (unconfiguredCount + 1) : 0;

  const resolvedNonLastWidths = nonLastParsed.map(v => v !== null ? v : defaultPerUnconfigured);
  const totalNonLastSum = resolvedNonLastWidths.reduce((acc, v) => acc + v, 0);

  if (totalNonLastSum < 95) {
    // Standard case: non-last columns have exact configured percentages,
    // and the last column fills the remaining percentage (100 - totalNonLastSum)
    if (colIdx === n - 1) {
      const lastPct = Math.max(5, 100 - totalNonLastSum);
      return `${lastPct.toFixed(2)}%`;
    }
    return `${resolvedNonLastWidths[colIdx].toFixed(2)}%`;
  } else {
    // Sum is >= 95%, normalize all columns proportionally to leave at least 5% for last column
    const scaleFactor = 95 / totalNonLastSum;
    if (colIdx === n - 1) {
      return '5.00%';
    }
    return `${(resolvedNonLastWidths[colIdx] * scaleFactor).toFixed(2)}%`;
  }
}

// ==========================================
// REPORT BUILDER DATA CONTRACTS
// Governing doc: DESIGN_REPORT_BUILDER.md
// ==========================================

export type ReportBlockType = 'TITLE' | 'SECTION_LABEL' | 'INFO_GRID' | 'TABLE' | 'SIGN';

export interface NumberRangeSpec {
  id: string;
  min?: number;
  max?: number;
  label?: string;
  isPass: boolean;
  score: number;
}

export interface ReportFieldRuleOverride {
  fieldId: string;                      // Bound FormFieldISO.id
  customLabel?: string;                 // Override label text in report
  hideLabel?: boolean;                  // Hide label (show only value)
  customMinSpec?: number;               // Override lower bound
  customMaxSpec?: number;               // Override upper bound
  customTargetRange?: string;           // Override target text
  customPassOptions?: string[];         // Override pass radio/checkbox values
  weight?: number;                      // Scoring weight (% within parent group H2)
  isWeightManual?: boolean;             // True when weight was explicitly set/locked by user
  isKnockout?: boolean;                 // Critical knock-out condition
  optionScores?: Record<string, number>; // Map option value/label -> score
  fixedScore?: number;                  // Passing score for numeric/spec fields
  // Number Multi-Range Scoring Rules
  numberRanges?: NumberRangeSpec[];
  numberDefaultPass?: boolean;
  numberDefaultScore?: number;
  // Text Completeness Scoring Rules
  textMinLength?: number;
  textPassScore?: number;
  textShortScore?: number;
  textShortPass?: boolean;
  textAllowEmpty?: boolean;
  textEmptyScore?: number;
}

export interface ChartComponentItem {
  id: string;
  fieldId: string;
  title: string;
  score: number;
  weight: number;
}

export interface SummaryFieldBinding {
  fieldId: string;
  title: string;
  score: number;
  weight: number;
}

export interface ScoreRangeCommentRule {
  id: string;
  label?: string;
  minScore: number;
  maxScore: number;
  commentText: string;
}

export interface ReportChartItemConfig {
  id: string;
  chartType: 'RADAR' | 'BAR';
  numLabel?: string;
  manualTitle?: string;
  boundSummaryField?: SummaryFieldBinding | null;
  components: ChartComponentItem[];
  commentRanges?: ScoreRangeCommentRule[];
}

export interface ReportBlockConfig {
  id: string;
  type: ReportBlockType;
  title: string;
  description?: string;                 // For SECTION_LABEL or TITLE subtitle
  columns?: 1 | 2 | 3;                  // For INFO_GRID
  columnWidths?: number[];              // For INFO_GRID stepped splitter ratios
  titleFormat?: TitleFormatISO;         // 'H1' | 'H2' | 'BODY' | 'NONE'
  hideHeader?: boolean;                 // For TABLE hide thead
  logo?: string;                        // For TITLE block
  showDate?: boolean;                   // For TITLE block
  datePosition?: 'A' | 'B';             // 'A' (top-right) or 'B' (bottom-center)
  showRecordNumber?: boolean;           // For TITLE block
  recordNumberLabel?: string;
  dateLabel?: string;
  boundFieldIds?: string[];             // Form field IDs included in this block
  chartItems?: ReportChartItemConfig[]; // Radar / Bar chart items inside INFO_GRID
  ruleOverrides?: Record<string, ReportFieldRuleOverride>; // Field ID -> Custom Rules
  tableColumns?: { id: string; label: string; width?: string; align?: 'left' | 'center' | 'right' }[];
  borderStyle?: 'grid' | 'borderless' | 'horizontal_only';
  weight?: number;                      // Weight % within parent (H2 in H1, or H1 in Report)
  isWeightManual?: boolean;             // True when weight was explicitly set/locked by user
  isKnockout?: boolean;                 // Knockout condition at H2 / H1 level
  hiddenInReport?: boolean;             // True if auto-created in Form tab for scoring/weight properties only
  hideUncheckedOptions?: boolean;       // For INFO_GRID: prune unchecked options (render only selected tags)
  hideEmptyFields?: boolean;            // For INFO_GRID: prune fields with empty or blank values
}

export interface ReportRevisionEntry {
  version: string;
  date: string;
  author: string;
  change: string;
  status?: 'DRAFT' | 'ACTIVE' | 'ARCHIVED' | 'RETIRED';
  layoutBlocks?: ReportBlockConfig[];   // Snapshot for 1-click restore
}

export interface ReportTemplateISO {
  reportId: string;                     // Primary key, e.g. "RP-QC-F01"
  reportTitle: string;                  // Display name, e.g. "Final Inspection Scorecard"
  linkedFormId: string;                 // Foreign key to source FormTemplateISO.formId
  reportType?: 'RECORD' | 'SUMMARY';    // Default: 'RECORD' (1-to-1)
  version: string;                      // e.g. "v1.0" or "v1.1 (draft)"
  status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  pageSize?: 'A4' | 'A5_LANDSCAPE' | 'A4_LANDSCAPE'; // Print paper size: A4 portrait (default), A5 landscape, A4 landscape
  effectiveDate?: string;               // ISO date string (YYYY-MM-DD)
  layoutBlocks: ReportBlockConfig[];    // Ordered visual report blocks
  ruleOverrides?: Record<string, ReportFieldRuleOverride>; // Template-level scoring rules & weights
  revisionHistory: ReportRevisionEntry[]; // Full snapshot audit trail
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string | null;
  deletedBy?: string | null;
}


export type TrashEntityType = 'process' | 'form' | 'submission' | 'report' | 'master_list' | 'master_record' | 'contract_template' | 'contract_record';

export interface TrashItem {
  entityType: TrashEntityType;
  id: string;
  title: string;
  subtitle?: string;
  version?: string;
  versions?: string[];
  isPartialVersion?: boolean;
  status?: string;
  deletedAt: string;
  deletedBy?: string | null;
  meta?: {
    operatorId?: string;
    formId?: string;
    linkedFormId?: string;
    mediaCount?: number;
    processId?: string;
    listId?: string;
    listName?: string;
  };
}

export interface TrashCounts {
  total: number;
  process: number;
  form: number;
  submission: number;
  report: number;
  master_list?: number;
  master_record?: number;
  contract_template?: number;
  contract_record?: number;
}

export interface FieldEvaluationResult {
  fieldId: string;
  label: string;
  rawValue: any;
  nominalSpec?: string;
  minSpec?: number;
  maxSpec?: number;
  unit?: string;
  status: 'PASS' | 'FAIL' | 'NA';
  score?: number;
  maxScore?: number;
  weight?: number;
  isKnockout?: boolean;
  deviationText?: string;
}

export interface ReportDataModel {
  reportId: string;
  reportTitle: string;
  submissionId: string;
  formId: string;
  operatorName: string;
  submittedAt: string;
  overallStatus: 'PASS' | 'FAIL';
  totalEvaluated: number;
  passCount: number;
  failCount: number;
  scorePercentage: number;
  overallCombinedScore?: number;
  evaluations: Record<string, FieldEvaluationResult>;
}

// ─────────────────────────────────────────────────────────────
// MASTER DATA MODULE TYPES
// ─────────────────────────────────────────────────────────────
export type MasterFieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'currency'
  | 'date'
  | 'phone'
  | 'email'
  | 'select'
  | 'relation';

export interface MasterFieldDef {
  id: string;
  key: string;
  label: string;
  type: MasterFieldType;
  required?: boolean;
  isTitleField?: boolean;
  showInTable?: boolean;
  options?: string[];
  targetListCode?: string;
  placeholder?: string;
}

export interface MasterList {
  id: string;
  code: string;
  name: string;
  description?: string;
  fields: MasterFieldDef[];
  sortOrder?: number;
  recordCount?: number;
  createdBy?: string | null;
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string | null;
  deletedBy?: string | null;
}


export interface MasterRecord {
  id: string;
  listId: string;
  title: string;
  data: Record<string, string>;
  createdBy?: string | null;
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string | null;
  deletedBy?: string | null;
}


// ─────────────────────────────────────────────────────────────
// CONTRACTS & AUTO-NUMBERING MODULE TYPES
// ─────────────────────────────────────────────────────────────
export type NumberingResetCycle = 'yearly' | 'monthly' | 'never' | 'per_parent';

export interface NumberingRule {
  pattern: string;
  resetCycle: NumberingResetCycle;
  nextSeq?: number;
  seriesKey?: string;
}

export type MergeFieldSource = 'master' | 'field' | 'auto_number' | 'auto_date' | 'formula' | 'currency_words';

export type TextTransformMode = 'normal' | 'uppercase' | 'title';

export type DateDisplayFormat = 'dd/mm/yyyy' | 'vn_short' | 'vn_long' | 'en_long';

export type ContractSlotRoleScope = 'all' | 'internal' | 'external';

export interface ContractMasterSlot {
  id: string;
  label: string;
  listCode: string;
  defaultRecordId?: string | null;
  parentSlotId?: string | null;
  roleScope?: ContractSlotRoleScope;
}

export type ContractManualFieldType = 'text' | 'textarea' | 'phone' | 'number' | 'currency' | 'date' | 'select';

export interface ContractFieldDef {
  id: string;
  key: string;
  label: string;
  type: ContractManualFieldType;
  required?: boolean;
  defaultValue?: string;
  defaultToday?: boolean;
  options?: string[];
}

export interface ContractAutoFieldDef {
  id: string;
  key: string;
  label: string;
  kind: 'auto_number' | 'auto_date' | 'formula' | 'currency_words';
  expression?: string;
  sourceKey?: string;
}

export interface ContractPageSetup {
  marginTopMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  marginRightMm: number;
  fontFamily: 'serif' | 'sans';
  fontSizePt: number;
  defaultFontName?: string;
  lineHeight?: number;
  footerText?: string;
}

export interface ContractTemplateRevision {
  version: string;
  date: string;
  author: string;
  change: string;
  contentJson?: Record<string, any>;
}

export interface ContractTemplateVersionSummary {
  templateId: string;
  version: string;
  status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  name: string;
  effectiveDate?: string | null;
  change?: string;
  author?: string | null;
  createdBy?: string | null;
  updatedAt?: string | null;
}

export interface ContractFamilyMember {
  templateId: string;
  version: string;
  status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  name: string;
  parentTemplateId?: string | null;
  sortOrder: number;
}

export interface ContractPreviewData {
  documentNumber?: string;
  manualDocumentNumber?: boolean;
  documentDate?: string;
  slotSelections?: Record<string, string>;
  fieldValues?: Record<string, string>;
}

export interface ContractTemplate {
  templateId: string;
  version: string;
  status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  name: string;
  description?: string;
  parentTemplateId?: string | null;
  sortOrder?: number;
  sourceDocxKey?: string | null;
  sourceDocxName?: string | null;
  contentJson: Record<string, any>;
  pageSetup: ContractPageSetup;
  numberingRule: NumberingRule;
  masterSlots: ContractMasterSlot[];
  fields: ContractFieldDef[];
  autoFields: ContractAutoFieldDef[];
  previewData?: ContractPreviewData;
  revisionHistory: ContractTemplateRevision[];
  effectiveDate?: string | null;
  createdBy?: string | null;
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string | null;
  deletedBy?: string | null;
}

export type ContractRecordStatus = 'DRAFT' | 'ISSUED' | 'VOID';

export interface ContractRecordSnapshotSlot {
  listCode: string;
  label: string;
  recordId: string;
  title: string;
  data: Record<string, string>;
}

export interface ContractRecordSnapshot {
  templateName: string;
  templateVersion: string;
  sourceDocxKey: string | null;
  sourceDocxName: string | null;
  contentJson: Record<string, any>;
  pageSetup: ContractPageSetup;
  masterSlotRecords: Record<string, ContractRecordSnapshotSlot>;
  fieldValues: Record<string, string>;
  resolvedChipValues: Record<string, string>;
  parentDocumentNumber?: string;
  parentDocumentDate?: string;
  issuedAt: string;
  issuedBy: string | null;
}

export interface ContractRecordFamilyMember {
  id: string;
  documentNumber: string;
  title: string;
  templateId: string;
  status: ContractRecordStatus;
  parentRecordId?: string | null;
  documentDate?: string;
}

export interface ContractRecord {
  id: string;
  documentNumber: string;
  title: string;
  templateId: string;
  templateVersion: string;
  parentRecordId?: string | null;
  parentDocumentNumber?: string;
  parentDocumentDate?: string;
  status: ContractRecordStatus;
  counterpartyName?: string;
  documentDate: string;
  slotSelections: Record<string, string>;
  fieldValues: Record<string, string>;
  manualDocumentNumber?: boolean;
  customSeq?: number | null;
  snapshot?: ContractRecordSnapshot | null;
  voidReason?: string | null;
  voidedAt?: string | null;
  voidedBy?: string | null;
  createdBy?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  deletedAt?: string | null;
  deletedBy?: string | null;
}



