import type { FormFieldISO, TitleFormatISO, LayoutBlockISO, RadioOption, ProcessStep, LinkedWorkStepInfo, Submission, TableColumnConfig, ColumnSummaryRowConfig, TableRowConfig } from '../types';

/**
 * Automatically determines whether a checkbox or radio field should render using
 * Option A (Inline 1-line or 2-Column Grid) or Option C (Top-Aligned Label + Options underneath).
 * Takes into account the number of columns in the parent layout block (blockColumns) or field colSpan.
 */
export function getAutoCheckboxLayoutMode(field: FormFieldISO, blockColumns: number = 2): 'OPTION_A' | 'OPTION_C' {
  const labelLength = (field.checkItem || '').trim().length;
  const options = field.options || [];

  // If options have groups defined, always stack underneath with group headers (OPTION_C)
  if (options.some(opt => !!(opt.group && opt.group.trim()))) {
    return 'OPTION_C';
  }

  // Effective columns: if field has colSpan spanning full width, treat as 1 column
  const effectiveCols = (field.colSpan && field.colSpan >= blockColumns) ? 1 : blockColumns;

  // 1. Long Option Text Rule: If any option description exceeds 40 characters -> must be Option C
  const hasLongOptionText = options.some(opt => (opt.label || '').length > 40);
  if (hasLongOptionText) return 'OPTION_C';

  // 2. High Option Density Rule: More than 4 stacked options with medium text length (>20 chars)
  const isHighDensity = options.length >= 4 && options.some(opt => (opt.label || '').length > 20);
  if (isHighDensity) return 'OPTION_C';

  // 3. Context-Aware Label & Total Length Thresholds:
  const totalOptionsLength = options.reduce((sum, opt) => sum + (opt.label || '').length, 0);

  if (effectiveCols === 1) {
    // In 1-column layout (~698px width), questions up to 65 chars with short options easily fit on 1 line.
    // Also if label + options total <= 85 characters, stay Option A (Inline).
    if (labelLength > 65 && totalOptionsLength > 25) return 'OPTION_C';
    if (labelLength > 75) return 'OPTION_C';
    return 'OPTION_A';
  }

  if (effectiveCols === 2) {
    // In 2-column layout (~340px width)
    if (labelLength > 45 && totalOptionsLength > 15) return 'OPTION_C';
    if (labelLength > 55) return 'OPTION_C';
    return 'OPTION_A';
  }

  // In 3+ column layout (~220px width)
  if (labelLength > 30) return 'OPTION_C';
  return 'OPTION_A';
}

/**
 * Checks whether options within a field or cluster are long or dense, requiring vertical stacking (column).
 * If false, options can be displayed horizontally inline with flex-direction: row and flex-wrap: wrap.
 * - Vertical stack if any option > 25 chars or contains newline
 * - Vertical stack if >= 3 options with labels > 14 chars
 * - Vertical stack if total length > 100 chars
 */
export function hasLongOptions(target?: FormFieldISO | Array<{ label?: string; [key: string]: any }>): boolean {
  if (!target) return false;
  const options = Array.isArray(target) ? target : (target.options || []);
  if (options.length === 0) return false;
  if (options.some(opt => {
    const lbl = (opt.label || '').trim();
    return lbl.length > 25 || lbl.includes('\n');
  })) return true;
  if (options.filter(opt => (opt.label || '').trim().length > 14).length >= 3) return true;
  const totalLength = options.reduce((sum, opt) => sum + (opt.label || '').trim().length, 0);
  if (totalLength > 100) return true;
  return false;
}

/**
 * Automatically determines whether options in a table column/cell can fit horizontally on a single line.
 * Returns true if options are short enough to display inline side-by-side without overflowing.
 */
export function canTableOptionsFitInline(
  options: { label?: string; value?: string }[] | undefined,
  colWidth?: string,
  checkboxLayout?: string
): boolean {
  if (!options || options.length === 0) return false;
  if (checkboxLayout === '2-column') return false; // Explicit 2-column grid override

  const count = options.length;
  const maxLabelLen = Math.max(...options.map(o => (o.label || '').trim().length));
  const totalLen = options.reduce((sum, o) => sum + (o.label || '').trim().length, 0);

  // 1. If any single option is long (> 18 characters) -> vertical
  if (maxLabelLen > 18) return false;

  // 2. Parse column width if specified (in px or %)
  let estimatedColWidthPx = 150; // default assumed minimum column width in table
  if (colWidth) {
    if (colWidth.endsWith('%')) {
      const pct = parseFloat(colWidth);
      if (!isNaN(pct)) {
        estimatedColWidthPx = (pct / 100) * 700; // ~700px standard printable A4 table width
      }
    } else if (colWidth.endsWith('px')) {
      const px = parseFloat(colWidth);
      if (!isNaN(px)) {
        estimatedColWidthPx = px;
      }
    }
  }

  const estimatedNeededWidth = (count * 25) + (totalLen * 7.5);

  // 3. Short 2-option pairs (like Có/Không, Đạt/KĐ, Yes/No, Nam/Nữ) total <= 16 chars:
  if (count <= 2 && totalLen <= 16 && estimatedColWidthPx >= 70) {
    return true;
  }

  // 4. 3 to 4 short options (like A/B/C, Thấp/TB/Cao, etc.)
  if (count <= 4 && maxLabelLen <= 12 && estimatedNeededWidth <= estimatedColWidthPx) {
    return true;
  }

  // 5. General check against column width
  return estimatedNeededWidth <= estimatedColWidthPx;
}

/**
 * Calculates optimal 2-column grid template percentages based on option label lengths.
 */
export function getCheckboxGridTemplate(options: any[]): string {
  if (!options || options.length === 0) return '1fr 1fr';
  let maxLen1 = 0;
  let maxLen2 = 0;
  options.forEach((opt, idx) => {
    const len = opt && opt.label ? opt.label.length : 0;
    if (idx % 2 === 0) {
      if (len > maxLen1) maxLen1 = len;
    } else {
      if (len > maxLen2) maxLen2 = len;
    }
  });
  if (maxLen1 === 0) maxLen1 = 10;
  if (maxLen2 === 0) maxLen2 = 10;
  const total = maxLen1 + maxLen2;
  const pct1 = Math.max(30, Math.min(70, Math.round((maxLen1 / total) * 100)));
  const pct2 = 100 - pct1;
  return `${pct1}% ${pct2}%`;
}

/**
 * Sanitizes field labels by stripping trailing colons and extra whitespace.
 */
export const sanitizeLabel = (label?: string): string => {
  if (!label) return '';
  return label.replace(/:+$/, '').trim();
};

/**
 * Calculates the effective title format for a block with fallback defaults.
 * SECTION_LABEL defaults to 'H1', all other content blocks default to 'NONE'.
 */
export const getEffectiveTitleFormat = (block: { type: string; titleFormat?: TitleFormatISO; sectionFormat?: 'H1' | 'H2' }): TitleFormatISO => {
  if (block.titleFormat) return block.titleFormat;
  if (block.type === 'SECTION_LABEL') return block.sectionFormat || 'H1';
  return 'NONE';
};

/**
 * Determines whether a TABLE block should seamlessly merge with its preceding block.
 * Returns true if:
 * 1. The current block is a TABLE with hideHeader === true
 * 2. The current block has titleFormat === 'NONE' (no section/block title displayed)
 * 3. The preceding block is also a TABLE
 */
export function isSeamlessTableBlock(
  block?: { type: string; hideHeader?: boolean; titleFormat?: TitleFormatISO; sectionFormat?: 'H1' | 'H2' },
  prevBlock?: { type: string; hideHeader?: boolean; titleFormat?: TitleFormatISO; sectionFormat?: 'H1' | 'H2' }
): boolean {
  if (!block || !prevBlock) return false;
  if (block.type !== 'TABLE' || prevBlock.type !== 'TABLE') return false;
  if (!block.hideHeader) return false;
  const titleFmt = getEffectiveTitleFormat(block);
  return titleFmt === 'NONE';
}

/**
 * Normalizes any title string to follow Digital 5S naming conventions:
 * 1. Remove Vietnamese diacritics (accents)
 * 2. Strip special characters (except alphanumeric, spaces, and underscores)
 * 3. Replace spaces with underscores and remove duplicate underscores
 */
export function to5SFileName(title: string): string {
  if (!title) return '';
  return title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // remove diacritics
    .replace(/[đđ]/g, 'd')
    .replace(/[ĐĐ]/g, 'D')
    .replace(/[^a-zA-Z0-9\s_]/g, '') // strip special chars
    .trim()
    .replace(/\s+/g, '_') // space to underscore
    .replace(/_+/g, '_'); // duplicate underscores to single
}

export interface FormValidationResult {
  isValid: boolean;
  errors: string[];
}

/**
 * Sanitizes phone number typing/pasting: preserves digits, single leading `+`, and common separators (` `, `-`, `.`, `(`, `)`).
 */
export function sanitizePhoneInput(raw: string): string {
  if (!raw) return '';
  let result = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '+' && result.trim().length === 0) {
      result = '+';
    } else if ((ch >= '0' && ch <= '9') || ch === ' ' || ch === '-' || ch === '.' || ch === '(' || ch === ')') {
      result += ch;
    }
  }
  return result;
}

/**
 * Validates phone numbers flexibly per ITU-T E.164 (7–15 digits, optional leading `+` and separators).
 */
export function isValidPhoneNumber(raw: string): boolean {
  const trimmed = (raw || '').trim();
  if (!trimmed) return false;
  if (!/^\+?[0-9\s\-().]+$/.test(trimmed)) return false;
  const digits = trimmed.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15;
}

/**
 * Modular Form Submission Validation Handler.
 * 
 * Note for future sessions:
 * The hardcoded all-fields completion check ("Please fill out all check items") has been removed.
 * Use this function as the central entry point to plug in domain-specific validation rules
 * (e.g. required field flags, custom spec constraints, or step-based criteria).
 */
export const validateFormSubmission = (
  formTemplate: any,
  formValues: Record<string, any>
): FormValidationResult => {
  const errors: string[] = [];
  const blocks = Array.isArray(formTemplate?.layoutBlocks) ? formTemplate.layoutBlocks : [];

  for (const block of blocks) {
    for (const field of block.fields || []) {
      if (field.type === 'phone') {
        const val = String(formValues?.[field.id] ?? '').trim();
        if (val && !isValidPhoneNumber(val)) {
          errors.push(`Số điện thoại không hợp lệ tại "${sanitizeLabel(field.checkItem || field.id)}" (7–15 chữ số).`);
        }
      } else if (field.type === 'subtable' && Array.isArray(field.subtableColumns)) {
        const phoneCols = field.subtableColumns.filter((c: any) => c.type === 'phone');
        if (phoneCols.length > 0 && formValues?.[field.id]) {
          try {
            const parsed = typeof formValues[field.id] === 'string'
              ? JSON.parse(formValues[field.id])
              : formValues[field.id];
            if (Array.isArray(parsed)) {
              for (const row of parsed) {
                for (const col of phoneCols) {
                  const cellVal = String(row?.[col.id] ?? '').trim();
                  if (cellVal && !isValidPhoneNumber(cellVal)) {
                    errors.push(`Số điện thoại không hợp lệ tại "${col.label || sanitizeLabel(field.checkItem || field.id)}" (7–15 chữ số).`);
                    break;
                  }
                }
              }
            }
          } catch {
            // Ignore malformed subtable JSON
          }
        }
      }
    }

    if (block.type === 'TABLE' && Array.isArray(block.tableColumns)) {
      const phoneCols = block.tableColumns.filter((c: any) => c.type === 'phone');
      for (const col of phoneCols) {
        const prefix = `${block.id}_`;
        const suffix = `_${col.id}`;
        const summaryPrefix = `${block.id}_summary_`;
        for (const [k, rawVal] of Object.entries(formValues || {})) {
          if (!k.startsWith(prefix) || !k.endsWith(suffix) || k.startsWith(summaryPrefix)) continue;
          if (k.length <= prefix.length + col.id.length + 1) continue;
          const val = String(rawVal ?? '').trim();
          if (val && !isValidPhoneNumber(val)) {
            errors.push(`Số điện thoại không hợp lệ tại cột "${col.label || col.id}" (7–15 chữ số).`);
            break;
          }
        }
      }
    }
  }

  return {
    isValid: errors.length === 0,
    errors
  };
};

/**
 * Standard preset ratios for 2-column INFO_GRID (Column 1 width %)
 */
export const INFO_GRID_2COL_PRESETS = [20, 25, 30, 35, 40, 50, 60, 65, 70, 75, 80];

/**
 * Standard curated preset combinations for 3-column INFO_GRID [Col 1, Col 2, Col 3] (%)
 */
export const INFO_GRID_3COL_PRESETS: [number, number, number][] = [
  [33, 34, 33], // 1:1:1 Equal
  [25, 50, 25], // 1:2:1 Center prominent
  [20, 60, 20], // 1:3:1 Center wide
  [50, 25, 25], // 2:1:1 First prominent
  [25, 25, 50], // 1:1:2 Last prominent
  [40, 40, 20], // 2:2:1
  [20, 40, 40], // 1:2:2
  [30, 40, 30]  // 3:4:3
];

/**
 * Calculates CSS Grid gridTemplateColumns for INFO_GRID block with minmax protection against overflow.
 */
export function getInfoGridTemplateColumns(block?: { columns: 1 | 2 | 3 | 4; columnWidths?: number[] }): string {
  if (!block || block.columns === 1) return '1fr';

  if (block.columns === 2) {
    const w1 = block.columnWidths?.[0] ?? 50;
    const w2 = block.columnWidths?.[1] ?? (100 - w1);
    return `minmax(0, ${w1}fr) minmax(0, ${w2}fr)`;
  }

  if (block.columns === 3) {
    const w1 = block.columnWidths?.[0] ?? 33.33;
    const w2 = block.columnWidths?.[1] ?? 33.33;
    const w3 = block.columnWidths?.[2] ?? Math.max(10, 100 - w1 - w2);
    return `minmax(0, ${w1}fr) minmax(0, ${w2}fr) minmax(0, ${w3}fr)`;
  }

  return `repeat(${block.columns}, 1fr)`;
}

/**
 * Snaps a 2-column percentage to the closest standard preset notch.
 */
export function snap2ColWidth(rawPct: number): [number, number] {
  const closest = INFO_GRID_2COL_PRESETS.reduce((prev, curr) =>
    Math.abs(curr - rawPct) < Math.abs(prev - rawPct) ? curr : prev
  );
  return [closest, 100 - closest];
}

/**
 * Snaps a 3-column handle drag position to the closest curated 3-column preset.
 */
export function snap3ColWidths(handleIndex: 0 | 1, rawPosPct: number): [number, number, number] {
  let bestPreset = INFO_GRID_3COL_PRESETS[0];
  let minDiff = Infinity;

  INFO_GRID_3COL_PRESETS.forEach((p) => {
    const targetPos = handleIndex === 0 ? p[0] : p[0] + p[1];
    const diff = Math.abs(targetPos - rawPosPct);
    if (diff < minDiff) {
      minDiff = diff;
      bestPreset = p;
    }
  });

  return [...bestPreset];
}

/**
 * Chuyển đổi tiêu đề trường sang định dạng Field ID chuẩn Best Practice (Smart Clean Slug):
 * - Loại bỏ ký tự in đậm Markdown **, __
 * - Loại bỏ đơn vị đo trong ngoặc (tấn/năm), (VND)...
 * - Chuyển dấu tiếng Việt sang ascii không dấu dạng snake_case
 * - Giới hạn tối đa 3 từ khoá chính (khoảng 24 ký tự)
 * - Tự động đánh số _2, _3 nếu trùng lặp trong cùng form
 */
export function generateSmartFieldSlug(label: string, existingIds: string[] = [], type?: string): string {
  if (!label || !label.trim()) {
    const base = type ? type.toLowerCase() : 'field';
    let candidate = `${base}_1`;
    let i = 1;
    while (existingIds.includes(candidate)) {
      i++;
      candidate = `${base}_${i}`;
    }
    return candidate;
  }

  // 1. Lọc bỏ Markdown, dấu ngoặc và đơn vị
  let clean = label
    .replace(/\*\*/g, '')                         // Bỏ markdown bold **
    .replace(/\(.*?\)/g, '')                      // Bỏ đơn vị trong ngoặc (tấn/năm), (VND)...
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')             // Bỏ dấu tiếng Việt
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s_]/g, '')                 // Chỉ giữ chữ cái, số và khoảng trắng
    .trim();

  // 2. Lấy tối đa 3 từ đầu tiên
  const words = clean.split(/\s+/).filter(Boolean).slice(0, 3);
  let slug = words.join('_').substring(0, 24);

  if (!slug) slug = type ? type.toLowerCase() : 'field';

  // 3. Chống trùng lặp trong cùng một biểu mẫu
  let uniqueId = slug;
  let counter = 2;
  while (existingIds.includes(uniqueId)) {
    uniqueId = `${slug}_${counter}`;
    counter++;
  }

  return uniqueId;
}

/**
 * Normalizes a form title or name into a clean, URL-safe slug.
 * Converts Vietnamese diacritics and 'đ/Đ' to ASCII equivalents.
 * Example: "Biểu mẫu đánh giá nhà máy" -> "bieu-mau-danh-gia-nha-may"
 */
export function toFormSlug(text?: string): string {
  if (!text) return '';
  return text
    .toString()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// ============================================================================
// SECTION GROUPING & PROGRESS TRACKING ENGINE (Focus Mode & Accordion)
// ============================================================================

export interface FormSubSectionGroup {
  id: string;
  index: number;
  title: string;
  description?: string;
  titleFormat: TitleFormatISO;
  headerBlock?: LayoutBlockISO;
  blocks: LayoutBlockISO[];
}

export interface FormSectionGroup {
  id: string;
  index: number;
  title: string;
  description?: string;
  titleFormat: TitleFormatISO;
  headerBlock?: LayoutBlockISO;
  leadingBlocks: LayoutBlockISO[];
  subSections: FormSubSectionGroup[];
  blocks: LayoutBlockISO[];
}

export interface FormGroupingResult {
  preambleBlocks: LayoutBlockISO[];
  sections: FormSectionGroup[];
  postambleBlocks: LayoutBlockISO[];
}

/**
 * Gom nhóm danh sách layoutBlocks thành cấu trúc 3 tầng đối xứng:
 * 1. preambleBlocks: Toàn bộ khối trước mốc H1 đầu tiên (TITLE, hướng dẫn...) -> Hiển thị cố định ở đầu trang (Uncollapsed).
 * 2. sections: Các phân đoạn H1 (và phân đoạn con H2) từ H1 đầu tiên đến trước khối SIGN cuối -> Thu gọn / mở rộng Accordion.
 * 3. postambleBlocks: Khối SIGN ở cuối form (và các khối sau SIGN) -> Hiển thị cố định ở chân trang (Uncollapsed).
 */
export function groupBlocksIntoSections(layoutBlocks: LayoutBlockISO[]): FormGroupingResult {
  if (!layoutBlocks || layoutBlocks.length === 0) {
    return { preambleBlocks: [], sections: [], postambleBlocks: [] };
  }

  // 1. Tìm vị trí mốc H1 đầu tiên
  const firstH1Index = layoutBlocks.findIndex((block) => {
    if ((block.type as string) === 'PAGE_BREAK') return false;
    const effectiveFmt = getEffectiveTitleFormat(block);
    return (block.type === 'SECTION_LABEL' && effectiveFmt === 'H1') || (effectiveFmt === 'H1' && !!block.title?.trim());
  });

  // 2. Tìm vị trí mốc Postamble (khối SIGN ở cuối form)
  let lastSignIndex = -1;
  for (let i = layoutBlocks.length - 1; i >= 0; i--) {
    if (layoutBlocks[i].type === 'SIGN') {
      lastSignIndex = i;
      break;
    }
  }

  // Nếu không có H1 nào trong biểu mẫu -> toàn bộ hiển thị dạng continuous
  if (firstH1Index === -1) {
    return {
      preambleBlocks: [],
      sections: [],
      postambleBlocks: []
    };
  }

  // Preamble: Tất cả các khối đứng trước mốc H1 đầu tiên
  const preambleBlocks = layoutBlocks.slice(0, firstH1Index).filter(b => (b.type as string) !== 'PAGE_BREAK');

  // Postamble: Khối SIGN ở cuối form (và các khối đi sau SIGN nếu có)
  const isPostambleActive = lastSignIndex !== -1 && lastSignIndex >= firstH1Index;
  const postambleBlocks = isPostambleActive
    ? layoutBlocks.slice(lastSignIndex).filter(b => (b.type as string) !== 'PAGE_BREAK')
    : [];

  // Sections Body: Các khối nằm giữa firstH1Index và điểm bắt đầu Postamble
  const bodyBlocks = layoutBlocks.slice(
    firstH1Index,
    isPostambleActive ? lastSignIndex : layoutBlocks.length
  ).filter(b => (b.type as string) !== 'PAGE_BREAK');

  // Gom bodyBlocks thành các Section H1
  const rawH1Sections: {
    id: string;
    index: number;
    title: string;
    description?: string;
    titleFormat: TitleFormatISO;
    headerBlock?: LayoutBlockISO;
    blocks: LayoutBlockISO[];
  }[] = [];

  let currentH1: typeof rawH1Sections[0] | null = null;
  let sectionCounter = 0;

  bodyBlocks.forEach((block) => {
    const effectiveFmt = getEffectiveTitleFormat(block);
    const isH1 = effectiveFmt === 'H1' && !!block.title?.trim();
    const isSectionHeader = (block.type === 'SECTION_LABEL' && effectiveFmt === 'H1') || isH1;

    if (isSectionHeader) {
      sectionCounter++;
      currentH1 = {
        id: block.id || `section_${sectionCounter}`,
        index: sectionCounter - 1,
        title: block.title || `Phần ${sectionCounter}`,
        description: block.description,
        titleFormat: 'H1',
        headerBlock: block,
        blocks: [block]
      };
      rawH1Sections.push(currentH1);
    } else {
      if (!currentH1) {
        sectionCounter++;
        currentH1 = {
          id: `section_${sectionCounter}`,
          index: sectionCounter - 1,
          title: `Phần ${sectionCounter}`,
          titleFormat: 'H1',
          headerBlock: block,
          blocks: []
        };
        rawH1Sections.push(currentH1);
      }
      currentH1.blocks.push(block);
    }
  });

  // Tách từng H1 thành leadingBlocks và subSections (H2)
  const sections = rawH1Sections.map((sec, h1Idx) => {
    const leadingBlocks: LayoutBlockISO[] = [];
    const subSections: FormSubSectionGroup[] = [];
    let currentSub: FormSubSectionGroup | null = null;
    let subCounter = 0;

    sec.blocks.forEach((block, bIdx) => {
      const effectiveFmt = getEffectiveTitleFormat(block);

      // Bỏ qua tiêu đề SECTION_LABEL H1 ở đầu section
      if (bIdx === 0 && block.type === 'SECTION_LABEL' && effectiveFmt === 'H1') {
        leadingBlocks.push(block);
        return;
      }

      // CHỈ KHI thực sự là H2 và có tiêu đề không rỗng
      const isH2 = effectiveFmt === 'H2' && !!block.title?.trim();

      if (isH2) {
        subCounter++;
        currentSub = {
          id: block.id || `subsec_${h1Idx}_${subCounter}`,
          index: subCounter - 1,
          title: block.title || `Mục ${subCounter}`,
          description: block.description,
          titleFormat: 'H2',
          headerBlock: block,
          blocks: [block]
        };
        subSections.push(currentSub);
      } else {
        if (currentSub) {
          currentSub.blocks.push(block);
        } else {
          leadingBlocks.push(block);
        }
      }
    });

    return {
      id: sec.id,
      index: h1Idx,
      title: sec.title,
      description: sec.description,
      titleFormat: sec.titleFormat,
      headerBlock: sec.headerBlock,
      leadingBlocks,
      subSections,
      blocks: sec.blocks
    };
  });

  return { preambleBlocks, sections, postambleBlocks };
}

/**
 * Tính toán tiến độ nhập liệu (số trường đã điền / tổng số trường) trong một Section.
 */
export function computeSectionProgress(
  section: FormSectionGroup,
  formValues: Record<string, any>,
  tableRowsMap?: Record<string, any[]>,
  signValues?: Record<string, any>
): { completed: number; total: number; isComplete: boolean } {
  let total = 0;
  let completed = 0;

  section.blocks.forEach(block => {
    if (block.type === 'TITLE' || block.type === 'SECTION_LABEL') return;

    if (block.type === 'INFO_GRID' || block.type === 'CHECKLIST_TABLE') {
      (block.fields || []).forEach(f => {
        if ((f.type as string) === 'label' || (f.type as string) === 'divider') return;
        total++;
        const val = formValues[f.id];
        if (val !== undefined && val !== null && String(val).trim() !== '') {
          completed++;
        }
      });
    } else if (block.type === 'SIGN') {
      (block.fields || []).forEach(f => {
        if (!f.checkItem || f.checkItem.trim() === '') return;
        total++;
        const signVal = signValues?.[f.id] || formValues[f.id];
        if (signVal && (typeof signVal === 'object' ? signVal.name : String(signVal).trim() !== '')) {
          completed++;
        }
      });
    } else if (block.type === 'TABLE') {
      const rows = tableRowsMap?.[block.id] || block.tableRows || [];
      const cols = block.tableColumns || [];
      const isLikert = (block as any).isLikert || (block as any).tableConfig?.isLikert;

      if (isLikert) {
        rows.forEach((r: any) => {
          if (!r.isHeader) {
            total++;
            const cellKey = `${block.id}_${r.id}_likert`;
            const val = formValues[cellKey];
            if (val !== undefined && val !== null && String(val).trim() !== '') {
              completed++;
            }
          }
        });
      } else {
        rows.forEach((r: any) => {
          if (!r.isHeader) {
            cols.forEach((col: any) => {
              if (col.id === 'col_stt' || col.id === 'col_action') return;
              total++;
              const cellKey = `${block.id}_${r.id}_${col.id}`;
              const val = formValues[cellKey];
              if (val !== undefined && val !== null && String(val).trim() !== '') {
                completed++;
              }
            });
          }
        });
      }
    } else if (block.type === 'MATRIX_TABLE' && block.matrixConfig) {
      const cfg = block.matrixConfig;
      const rowCount = cfg.rowCount || 0;
      const colCount = (cfg.columns || []).length;
      for (let r = 0; r < rowCount; r++) {
        for (let c = 0; c < colCount; c++) {
          total++;
          const cellKey = `${block.id}_${r}_${c}`;
          const val = formValues[cellKey];
          if (val !== undefined && val !== null && String(val).trim() !== '') {
            completed++;
          }
        }
      }
    }
  });

  return {
    total,
    completed,
    isComplete: total > 0 ? completed >= total : true
  };
}

// ═══════════════════════════════════════════════════════════════
// OTHER / CUSTOM OPTION HELPERS
// ═══════════════════════════════════════════════════════════════

export const OTHER_OPTION_VALUE = '__other__';
export const OTHER_PREFIX = '__other__:';

/**
 * Kiểm tra xem một giá trị đã lưu có phải là lựa chọn "Khác" hay không.
 */
export function isOtherValue(val?: string | null): boolean {
  if (!val) return false;
  return val === OTHER_OPTION_VALUE || val.startsWith(OTHER_PREFIX);
}

/**
 * Trích xuất phần nội dung người dùng tự gõ từ giá trị "Khác".
 */
export function extractOtherText(val?: string | null): string {
  if (!val) return '';
  if (val.startsWith(OTHER_PREFIX)) {
    return val.slice(OTHER_PREFIX.length);
  }
  return '';
}

/**
 * Đóng gói nội dung tự gõ thành giá trị chuẩn: "__other__:Nội dung".
 * Bảo toàn khoảng trắng (space) trong quá trình người dùng đang nhập liệu.
 */
export function encodeOtherValue(text: string): string {
  return text !== '' ? `${OTHER_PREFIX}${text}` : OTHER_OPTION_VALUE;
}

/**
 * Tách chuỗi giá trị nhiều lựa chọn (Checkbox) an toàn, bảo toàn dấu phẩy bên trong mục "Khác".
 * Ví dụ: "OPT_1,OPT_2,__other__:Hà Nội, Cần Thơ" -> ["OPT_1", "OPT_2", "__other__:Hà Nội, Cần Thơ"]
 */
export function parseChecklistValues(val?: string | null): string[] {
  if (!val) return [];
  const otherIdx = val.indexOf(OTHER_PREFIX);
  if (otherIdx === -1) {
    return val.split(',').map(s => s.trim()).filter(Boolean);
  }
  const before = val.slice(0, otherIdx);
  const otherPart = val.slice(otherIdx);
  const beforeParts = before.split(',').map(s => s.trim()).filter(Boolean);
  return [...beforeParts, otherPart];
}

/**
 * Định dạng hiển thị nhãn và nội dung tự gõ cho báo cáo và bản in.
 */
export function formatOptionDisplay(val: string, options?: { label: string; value: string; isOther?: boolean }[]): string {
  if (!val) return '';
  if (isOtherValue(val)) {
    const customText = extractOtherText(val).trim();
    const otherOpt = options?.find(o => o.isOther || o.value === OTHER_OPTION_VALUE);
    const rawLabel = (otherOpt?.label || 'Khác:').trim();
    const label = rawLabel.endsWith(':') ? rawLabel : `${rawLabel}:`;
    return customText ? `${label} ${customText}` : rawLabel;
  }
  const clean = val.trim();
  const matched = options?.find(o =>
    o.value === clean ||
    o.label === clean ||
    (o.value && o.value.toLowerCase() === clean.toLowerCase()) ||
    (o.label && o.label.toLowerCase() === clean.toLowerCase())
  );
  return matched ? matched.label : val;
}

/**
 * Định dạng hiển thị cho các trường lựa chọn có thể chứa nhiều giá trị (phân tách bởi dấu phẩy).
 * Tự động ánh xạ từng giá trị thô/mã ID thành nhãn hiển thị tương ứng.
 */
export function formatMultiOptionDisplay(
  val: string,
  options?: { label: string; value: string; isOther?: boolean }[]
): string {
  if (!val) return '';
  const parts = val.split(',').map(s => s.trim()).filter(Boolean);
  if (parts.length === 0) return '';
  if (parts.length === 1) return formatOptionDisplay(parts[0], options);
  return parts.map(part => formatOptionDisplay(part, options)).join(', ');
}

/**
 * Tái sắp xếp thứ tự các lựa chọn trong mảng options an toàn khi kéo - thả.
 * Đảm bảo mục "Khác" (nếu có) luôn được giữ ở vị trí cuối cùng của danh sách.
 */
export interface OptionGroupCluster<T = RadioOption> {
  groupName?: string;
  options: T[];
}

/**
 * Gom cụm các lựa chọn (checkbox/radio options) theo thuộc tính `group`.
 * Giữ nguyên thứ tự khai báo ban đầu.
 * Các lựa chọn không có `group` được gom thành nhóm với groupName = undefined.
 */
export function clusterOptionsByGroup<T extends { group?: string; isOther?: boolean; value?: string }>(
  options: T[],
  explicitGroups?: string[]
): OptionGroupCluster<T>[] {
  const groupsList = explicitGroups && explicitGroups.length > 0
    ? [...explicitGroups]
    : Array.from(new Set((options || []).map(o => (o.group || '').trim()).filter(Boolean)));

  const hasAnyGroup = groupsList.length > 0 || (options || []).some(opt => !!(opt.group && opt.group.trim()));
  if (!hasAnyGroup) {
    return [{ groupName: undefined, options: options || [] }];
  }

  const clusters: OptionGroupCluster<T>[] = [];
  const groupMap = new Map<string, OptionGroupCluster<T>>();

  // 1. Phân bổ các lựa chọn thông thường chưa có nhóm (regular ungrouped - loại trừ mục Khác tự do không nhóm)
  const regularUngrouped = (options || []).filter(o => !(o.group && o.group.trim()) && !(o.isOther || o.value === '__other__'));
  if (regularUngrouped.length > 0) {
    const ungroupedCluster: OptionGroupCluster<T> = { groupName: undefined, options: regularUngrouped };
    groupMap.set('__ungrouped__', ungroupedCluster);
    clusters.push(ungroupedCluster);
  }

  // 2. Tạo cụm nhóm từ groupsList (đảm bảo nhóm rỗng vẫn tồn tại)
  for (const grp of groupsList) {
    const trimmed = grp.trim();
    if (!trimmed) continue;
    if (!groupMap.has(trimmed)) {
      const cluster: OptionGroupCluster<T> = {
        groupName: trimmed,
        options: []
      };
      groupMap.set(trimmed, cluster);
      clusters.push(cluster);
    }
  }

  // 3. Phân bổ các lựa chọn có nhóm vào cụm tương ứng
  for (const opt of (options || [])) {
    const rawGroup = (opt.group || '').trim();
    if (!rawGroup) continue;
    let cluster = groupMap.get(rawGroup);
    if (!cluster) {
      cluster = {
        groupName: rawGroup,
        options: []
      };
      groupMap.set(rawGroup, cluster);
      clusters.push(cluster);
    }
    cluster.options.push(opt);
  }

  // Đảm bảo trong mỗi nhóm có tên, nếu có mục Khác thì nó luôn neo ở cuối nhóm đó
  for (const cluster of clusters) {
    if (cluster.groupName) {
      const otherIdx = cluster.options.findIndex(o => o.isOther || o.value === '__other__');
      if (otherIdx !== -1 && otherIdx !== cluster.options.length - 1) {
        const [otherOpt] = cluster.options.splice(otherIdx, 1);
        cluster.options.push(otherOpt);
      }
    }
  }

  // 4. Phân bổ mục "Khác" chung (chưa có nhóm) vào cụm cuối cùng của toàn bộ câu hỏi (Bottom Anchor)
  const standaloneOther = (options || []).filter(o => !(o.group && o.group.trim()) && (o.isOther || o.value === '__other__'));
  if (standaloneOther.length > 0) {
    const otherCluster: OptionGroupCluster<T> = { groupName: undefined, options: standaloneOther };
    clusters.push(otherCluster);
  }

  return clusters;
}

export function reorderOptionsArray<T extends { isOther?: boolean; value?: string }>(
  options: T[],
  fromIndex: number,
  toIndex: number
): T[] {
  if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= options.length || toIndex >= options.length) {
    return options;
  }
  const result = [...options];
  const [movedItem] = result.splice(fromIndex, 1);
  result.splice(toIndex, 0, movedItem);

  // Nếu có mục Khác, đảm bảo nó luôn nằm ở cuối cùng
  const otherIdx = result.findIndex(o => o.isOther || o.value === '__other__');
  if (otherIdx !== -1 && otherIdx !== result.length - 1) {
    const [otherItem] = result.splice(otherIdx, 1);
    result.push(otherItem);
  }

  return result;
}

export function reorderGroupsInOptions<T extends { group?: string; isOther?: boolean; value?: string }>(
  options: T[],
  fromGroupName: string,
  toGroupName: string,
  explicitGroups?: string[]
): { options: T[]; optionGroups: string[] } {
  if (fromGroupName === toGroupName) {
    return { options, optionGroups: explicitGroups || [] };
  }
  const clusters = clusterOptionsByGroup(options, explicitGroups);
  const fromIndex = clusters.findIndex(c => (c.groupName || '') === fromGroupName);
  const toIndex = clusters.findIndex(c => (c.groupName || '') === toGroupName);
  if (fromIndex === -1 || toIndex === -1 || fromIndex === toIndex) {
    return { options, optionGroups: explicitGroups || [] };
  }

  const reorderedClusters = [...clusters];
  const [movedCluster] = reorderedClusters.splice(fromIndex, 1);
  reorderedClusters.splice(toIndex, 0, movedCluster);

  const result = reorderedClusters.flatMap(c => c.options);

  // Chỉ đẩy standalone other (không có nhóm) về cuối mảng options
  const standaloneOtherIdx = result.findIndex(o => (o.isOther || o.value === '__other__') && !(o.group && o.group.trim()));
  if (standaloneOtherIdx !== -1 && standaloneOtherIdx !== result.length - 1) {
    const [otherItem] = result.splice(standaloneOtherIdx, 1);
    result.push(otherItem);
  }

  const newOptionGroups = reorderedClusters
    .map(c => c.groupName)
    .filter((g): g is string => !!g && g.trim().length > 0);

  return { options: result, optionGroups: newOptionGroups };
}

export function reorderOptionWithGroup<T extends { group?: string; isOther?: boolean; value?: string }>(
  options: T[],
  fromIndex: number,
  toIndex: number,
  targetGroup?: string
): T[] {
  if (fromIndex < 0 || toIndex < 0 || fromIndex >= options.length) {
    return options;
  }
  const result = [...options];
  const [movedItem] = result.splice(fromIndex, 1);
  const updatedItem = {
    ...movedItem,
    group: (targetGroup && targetGroup.trim()) ? targetGroup.trim() : undefined
  };
  const clampedTarget = Math.min(Math.max(0, toIndex), result.length);
  result.splice(clampedTarget, 0, updatedItem);

  // Chỉ đẩy standalone other (không có nhóm) về cuối mảng options
  const standaloneOtherIdx = result.findIndex(o => (o.isOther || o.value === '__other__') && !(o.group && o.group.trim()));
  if (standaloneOtherIdx !== -1 && standaloneOtherIdx !== result.length - 1) {
    const [otherItem] = result.splice(standaloneOtherIdx, 1);
    result.push(otherItem);
  }

  return result;
}

/**
 * Tái sắp xếp phần tử trong mảng an toàn khi kéo - thả (Drag to Reorder)
 */
export function reorderArray<T>(
  list: T[],
  fromIndex: number,
  toIndex: number
): T[] {
  if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= list.length || toIndex >= list.length) {
    return list;
  }
  const result = [...list];
  const [movedItem] = result.splice(fromIndex, 1);
  result.splice(toIndex, 0, movedItem);
  return result;
}

/**
 * Chèn một phần tử vào mảng ngay sau phần tử đang active (nếu có),
 * hoặc thêm vào cuối mảng nếu không có activeId.
 */
export function insertAfterActive<T extends { id: string }>(
  list: T[],
  newItem: T,
  activeId?: string | null
): T[] {
  if (activeId) {
    const activeIdx = list.findIndex(item => item.id === activeId);
    if (activeIdx !== -1) {
      const next = [...list];
      next.splice(activeIdx + 1, 0, newItem);
      return next;
    }
  }
  return [...list, newItem];
}

/**
 * Lấy danh sách lựa chọn thực tế của một ô trong bảng TABLE:
 * Ưu tiên custom cell options trong cellOptionsMap (hỗ trợ cả key phẳng "rowId_colId" và key lồng nhau map[rowId][colId]),
 * nếu không có sẽ dùng columnOptions mặc định của cột.
 */
export function getEffectiveCellOptions(
  cellOptionsMap: { [cellKey: string]: RadioOption[] } | undefined,
  rowId: string,
  colId: string,
  columnOptions?: RadioOption[]
): RadioOption[] {
  if (cellOptionsMap) {
    const flatKey = `${rowId}_${colId}`;
    const custom = cellOptionsMap[flatKey] ?? (cellOptionsMap as any)?.[rowId]?.[colId];
    if (custom !== undefined && Array.isArray(custom)) {
      return custom;
    }
  }
  return columnOptions || [];
}

/**
 * Tự động phân tích và sinh mã biểu mẫu kế tiếp (Form ID) khả dụng:
 * - Nếu mã gốc có hậu tố số (ví dụ FM-QC-01, BM-KCS-003): tự động tăng dần (FM-QC-02...) và bảo toàn padding.
 * - Nếu mã gốc không có số (ví dụ CHECKLIST): tự động thêm -01 (-02...).
 * - Kiểm tra đối chiếu không phân biệt hoa thường để đảm bảo 100% không trùng với bất kỳ ID nào trong existingFormIds.
 */
export function generateNextFormId(sourceFormId: string, existingFormIds: string[]): string {
  const cleanSource = (sourceFormId || 'FORM').trim();
  const existingSet = new Set(existingFormIds.map(id => (id || '').trim().toUpperCase()));

  const match = cleanSource.match(/^(.*?)(\d+)$/);
  if (match) {
    const prefix = match[1];
    const numStr = match[2];
    const padLen = numStr.length;
    const currNum = parseInt(numStr, 10) || 0;

    let candidateNum = currNum + 1;
    while (candidateNum < currNum + 10000) {
      const candidateStr = String(candidateNum).padStart(padLen, '0');
      const candidateId = `${prefix}${candidateStr}`;
      if (!existingSet.has(candidateId.toUpperCase())) {
        return candidateId;
      }
      candidateNum++;
    }
  }

  const sep = (cleanSource.endsWith('-') || cleanSource.endsWith('_')) ? '' : '-';
  let candNum = 1;
  while (candNum < 10000) {
    const candStr = String(candNum).padStart(2, '0');
    const candidateId = `${cleanSource}${sep}${candStr}`;
    if (!existingSet.has(candidateId.toUpperCase())) {
      return candidateId;
    }
    candNum++;
  }

  return `${cleanSource}_COPY_${Date.now()}`;
}

/**
 * Nhân bản sâu cấu trúc FormTemplateISO:
 * - Tái tạo định danh nội bộ block.id, field.id, row.id
 * - Ánh xạ lại tableData, cellOptionsMap, cellPlaceholderMap, và visibilityCondition
 * - Đồng bộ formCode và formTitle trong khối TITLE
 * - Reset trạng thái về DRAFT v0.1 và tạo revision history sạch
 */
export function duplicateFormTemplate(
  sourceForm: any,
  newFormId: string,
  newFormTitle: string,
  authorName: string = 'Admin'
): {
  formId: string;
  formName: string;
  formTitle: string;
  status: 'DRAFT';
  version: 'v0.1';
  pageSize: string;
  isPublic: boolean;
  defaultFocusMode: boolean;
  defaultGuidanceExpanded: boolean;
  effectiveDate: null;
  layoutBlocks: LayoutBlockISO[];
  revisionHistory: any[];
} {
  const rawBlocks = sourceForm.layout_blocks || sourceForm.layoutBlocks || [];
  const blocks: LayoutBlockISO[] = typeof rawBlocks === 'string' ? JSON.parse(rawBlocks) : JSON.parse(JSON.stringify(rawBlocks));

  const fieldIdMap = new Map<string, string>();

  const clonedBlocks = blocks.map(block => {
    const newBlockId = `b_${(block.type || 'block').toLowerCase()}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

    const newFields = (block.fields || []).map((f, fIdx) => {
      const newFieldId = `fld_${Date.now()}_${fIdx}_${Math.random().toString(36).substring(2, 6)}`;
      fieldIdMap.set(f.id, newFieldId);
      return {
        ...f,
        id: newFieldId
      };
    });

    if (block.type === 'TITLE') {
      return {
        ...block,
        id: newBlockId,
        formCode: newFormId,
        formTitle: newFormTitle,
        fields: newFields
      };
    }

    const rowIdMap = new Map<string, string>();
    const newTableRows = (block.tableRows || []).map(r => {
      const newRowId = `row_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      rowIdMap.set(r.id, newRowId);
      return {
        ...r,
        id: newRowId
      };
    });

    const newTableData: { [rowId: string]: { [colId: string]: string } } = {};
    if (block.tableData) {
      Object.entries(block.tableData).forEach(([oldRId, colVals]) => {
        const mappedRId = rowIdMap.get(oldRId) || oldRId;
        newTableData[mappedRId] = { ...colVals };
      });
    }

    const newCellOptionsMap: { [cellKey: string]: RadioOption[] } = {};
    if (block.cellOptionsMap) {
      Object.entries(block.cellOptionsMap).forEach(([oldCellKey, opts]) => {
        let mappedKey = oldCellKey;
        for (const [oldRId, newRId] of rowIdMap.entries()) {
          if (oldCellKey.startsWith(oldRId + '_')) {
            mappedKey = newRId + oldCellKey.slice(oldRId.length);
            break;
          }
        }
        newCellOptionsMap[mappedKey] = Array.isArray(opts) ? [...opts] : opts;
      });
    }

    const newCellPlaceholderMap: { [cellKey: string]: string } = {};
    if (block.cellPlaceholderMap) {
      Object.entries(block.cellPlaceholderMap).forEach(([oldCellKey, ph]) => {
        let mappedKey = oldCellKey;
        for (const [oldRId, newRId] of rowIdMap.entries()) {
          if (oldCellKey.startsWith(oldRId + '_')) {
            mappedKey = newRId + oldCellKey.slice(oldRId.length);
            break;
          }
        }
        newCellPlaceholderMap[mappedKey] = ph;
      });
    }

    const newCellUnitMap: { [cellKey: string]: string } = {};
    if (block.cellUnitMap) {
      Object.entries(block.cellUnitMap).forEach(([oldCellKey, u]) => {
        let mappedKey = oldCellKey;
        for (const [oldRId, newRId] of rowIdMap.entries()) {
          if (oldCellKey.startsWith(oldRId + '_')) {
            mappedKey = newRId + oldCellKey.slice(oldRId.length);
            break;
          }
        }
        newCellUnitMap[mappedKey] = u;
      });
    }

    return {
      ...block,
      id: newBlockId,
      fields: newFields,
      tableRows: newTableRows,
      tableData: newTableData,
      cellOptionsMap: newCellOptionsMap,
      cellPlaceholderMap: newCellPlaceholderMap,
      cellUnitMap: newCellUnitMap
    };
  });

  clonedBlocks.forEach(b => {
    if (b.visibilityCondition && b.visibilityCondition.triggerFieldId) {
      const mappedTriggerId = fieldIdMap.get(b.visibilityCondition.triggerFieldId);
      if (mappedTriggerId) {
        b.visibilityCondition = {
          ...b.visibilityCondition,
          triggerFieldId: mappedTriggerId
        };
      }
    }
  });

  return {
    formId: newFormId,
    formName: newFormId,
    formTitle: newFormTitle,
    status: 'DRAFT',
    version: 'v0.1',
    pageSize: sourceForm.page_size || sourceForm.pageSize || 'A4',
    isPublic: sourceForm.is_public ?? sourceForm.isPublic ?? false,
    defaultFocusMode: sourceForm.default_focus_mode ?? sourceForm.defaultFocusMode ?? false,
    defaultGuidanceExpanded: sourceForm.default_guidance_expanded ?? sourceForm.defaultGuidanceExpanded ?? false,
    effectiveDate: null,
    layoutBlocks: clonedBlocks,
    revisionHistory: [
      {
        version: 'v0.1',
        status: 'DRAFT',
        changeSummary: `Khởi tạo từ bản sao của biểu mẫu ${sourceForm.form_id || sourceForm.formId || ''}`,
        author: authorName,
        effectiveDate: '',
        updatedAt: new Date().toISOString()
      }
    ]
  };
}

/**
 * Trích xuất danh sách các công đoạn liên kết với một Form ID trong quy trình.
 * Tuân thủ Rule 13.8 (Pure Utility Extraction Invariant).
 */
export function extractLinkedWorkSteps(steps: ProcessStep[] | undefined, formId: string | undefined): LinkedWorkStepInfo[] {
  if (!steps || !formId) return [];
  const result: LinkedWorkStepInfo[] = [];
  steps.forEach((step, idx) => {
    const isLinked = (step.formNames && step.formNames.includes(formId)) || step.formName === formId;
    if (isLinked) {
      result.push({
        id: step.id,
        stepIndex: idx + 1,
        action: step.action || `Bước ${idx + 1}`,
        role: step.role || ''
      });
    }
  });
  return result;
}

/**
 * Hoán đổi Form ID cũ thành Form ID mới trong các công đoạn của quy trình.
 * Tuân thủ Rule 13.8 (Pure Utility Extraction Invariant).
 */
export function renameFormInSteps(
  steps: ProcessStep[] | undefined,
  oldFormId: string,
  newFormId: string
): ProcessStep[] {
  if (!steps || !oldFormId || !newFormId || oldFormId === newFormId) {
    return steps || [];
  }
  return steps.map(step => {
    let modified = false;
    let newFormName = step.formName;
    let newFormNames = step.formNames;

    if (step.formName === oldFormId) {
      newFormName = newFormId;
      modified = true;
    }

    if (step.formNames && step.formNames.includes(oldFormId)) {
      newFormNames = step.formNames.map(name => name === oldFormId ? newFormId : name);
      modified = true;
    }

    if (!modified) return step;

    return {
      ...step,
      formName: newFormName,
      formNames: newFormNames,
      producesForm: true
    };
  });
}

/**
 * Gán Form ID nhân bản vào các công đoạn đang liên kết với Form ID nguồn.
 * Tuân thủ Rule 13.8 (Pure Utility Extraction Invariant).
 */
export function linkDuplicatedFormToSteps(
  steps: ProcessStep[] | undefined,
  sourceFormId: string,
  newFormId: string
): ProcessStep[] {
  if (!steps || !sourceFormId || !newFormId) {
    return steps || [];
  }
  return steps.map(step => {
    const hasSource = (step.formNames && step.formNames.includes(sourceFormId)) || step.formName === sourceFormId;
    if (!hasSource) return step;

    const currentNames = step.formNames && step.formNames.length > 0
      ? step.formNames
      : (step.formName ? [step.formName] : []);

    const updatedNames = Array.from(new Set([...currentNames, newFormId]));

    return {
      ...step,
      producesForm: true,
      formNames: updatedNames,
      formName: step.formName || newFormId
    };
  });
}

/**
 * Trích xuất giá trị trường từ Submission formData (hỗ trợ cả dạng Object và Array snapshot)
 * Tuân thủ Rule 13.8 (Pure Utility Extraction Invariant).
 */
export function extractSubmissionValue(
  submission: Submission | null | undefined,
  fieldId: string | null | undefined
): any {
  if (!submission || !fieldId) return undefined;
  const subData = submission.formData || (submission as any).form_data;
  if (!subData) return undefined;
  if (Array.isArray(subData)) {
    const match = subData.find((item: any) => item.id === fieldId || item.fieldId === fieldId);
    return match ? match.value : undefined;
  }
  if (typeof subData === 'object') {
    return subData[fieldId];
  }
  return undefined;
}

/**
 * Kiểm tra xem giá trị Likert có khớp với Option quy định không (so khớp text hoặc index)
 * Tuân thủ Rule 13.8 (Pure Utility Extraction Invariant).
 */
export function isLikertSelected(cellVal: any, opt: string, optIndex: number): boolean {
  if (cellVal === undefined || cellVal === null || cellVal === '') return false;
  const cleanVal = String(cellVal).trim();
  const cleanOpt = String(opt).trim();
  if (cleanVal === cleanOpt) return true;
  if (cleanVal.toLowerCase() === cleanOpt.toLowerCase()) return true;
  if (cleanVal === String(optIndex) || cleanVal === String(optIndex + 1)) return true;
  return false;
}

/**
 * Kiểm tra xem option checkbox hoặc radio có được chọn không
 * Tuân thủ Rule 13.8 (Pure Utility Extraction Invariant).
 */
export function isOptionSelected(
  fieldValue: any,
  optValue: string,
  colType?: 'radio' | 'checkbox' | string
): boolean {
  if (fieldValue === undefined || fieldValue === null || fieldValue === '') return false;
  const cleanVal = String(fieldValue).trim();
  const cleanOpt = String(optValue).trim();
  if (colType === 'radio') {
    return cleanVal.toLowerCase() === cleanOpt.toLowerCase();
  }
  const parts = cleanVal.split(',').map(v => v.trim().toLowerCase());
  return parts.includes(cleanOpt.toLowerCase());
}

/**
 * Derive CHECKLIST_TABLE visible columns — shared across PrintBlankForm, PrintFilledForm, and PrintScoring.
 */
export function getChecklistColumns(block: LayoutBlockISO): TableColumnConfig[] {
  let cols: TableColumnConfig[];
  if (block.tableColumns && block.tableColumns.length > 0) {
    cols = block.tableColumns;
  } else if (block.columnLabels) {
    cols = [
      { id: 'col_stt',      label: block.columnLabels.stt      || 'STT',                          width: '40px',  type: 'static_text', locked: true },
      { id: 'col_item',     label: block.columnLabels.item     || 'Chi tiết kiểm tra',            width: 'auto',  type: 'static_text', locked: true },
      { id: 'col_target',   label: block.columnLabels.target   || 'Đạt / Không Đạt',             width: '130px', type: 'radio',        align: 'center',
        options: [{ label: 'Đ', value: 'PASS', isPass: true }, { label: 'KĐ', value: 'FAIL', isPass: false }] },
      { id: 'col_reaction', label: block.columnLabels.reaction || 'Mô tả cụ thể nếu Không đạt', width: '220px', type: 'text' }
    ];
  } else {
    cols = [
      { id: 'col_stt',      label: 'STT',                          width: '5%',   type: 'static_text', locked: true },
      { id: 'col_item',     label: 'Tiêu chí',                     width: '35%',  type: 'static_text', locked: true },
      { id: 'col_unit',     label: 'Đơn vị',                       width: '10%',  type: 'static_text', locked: true },
      { id: 'col_spec',     label: 'Tiêu chuẩn',                   width: '20%',  type: 'static_text', locked: true },
      { id: 'col_target',   label: 'Kết quả',                      width: '15%',  type: 'radio',        align: 'center', locked: true,
        options: [{ label: 'Đ', value: 'PASS', isPass: true }, { label: 'KĐ', value: 'FAIL', isPass: false }] },
      { id: 'col_reaction', label: 'Ghi chú',                      width: '15%',  type: 'text' }
    ];
  }

  if (block.hideSTT) {
    cols = cols.map(c => c.id === 'col_stt' ? { ...c, hidden: true } : c);
  }

  return cols.filter(c => !c.hidden);
}

/**
 * Group TABLE rows into tbody chunks separated by isGroupHeader rows — shared across PrintBlankForm, PrintFilledForm, and PrintScoring.
 */
export function groupTableRowsForPrint(rawRows: any[]): { groupHeaderRow?: any; rows: { row: any; rIdx: number }[] }[] {
  const groups: { groupHeaderRow?: any; rows: { row: any; rIdx: number }[] }[] = [];
  let curGroup: { groupHeaderRow?: any; rows: { row: any; rIdx: number }[] } = { rows: [] };

  (rawRows || []).forEach((row, rIdx) => {
    if (row.isGroupHeader) {
      if (curGroup.groupHeaderRow || curGroup.rows.length > 0) {
        groups.push(curGroup);
      }
      curGroup = { groupHeaderRow: row, rows: [] };
    } else {
      curGroup.rows.push({ row, rIdx });
    }
  });
  if (curGroup.groupHeaderRow || curGroup.rows.length > 0) {
    groups.push(curGroup);
  }
  return groups;
}

/**
 * Resolves an image URL or R2 storage key into an accessible URL for web display or print.
 */
export function resolveImageSrc(urlOrKey?: string, isPrintInline: boolean = false): string {
  if (!urlOrKey) return '';
  if (
    urlOrKey.startsWith('http://') ||
    urlOrKey.startsWith('https://') ||
    urlOrKey.startsWith('data:') ||
    urlOrKey.startsWith('blob:') ||
    urlOrKey.startsWith('/')
  ) {
    return urlOrKey;
  }
  if (urlOrKey.startsWith('uploads/')) {
    return isPrintInline
      ? `/api/storage/download-inline?key=${encodeURIComponent(urlOrKey)}`
      : `/api/storage/download-url?key=${encodeURIComponent(urlOrKey)}`;
  }
  return urlOrKey;
}

/**
 * Resolves the primary item/content column ID in a TABLE block
 * where row guidance should be attached.
 */
export function getTableItemColumnId(tableColumns?: TableColumnConfig[]): string | undefined {
  if (!tableColumns || tableColumns.length === 0) return undefined;

  // 1. Explicit ID matches for item / criterion / content
  const matchId = tableColumns.find(c => {
    const idLower = c.id.toLowerCase();
    return idLower.includes('item') || idLower.includes('name') || idLower.includes('content') || 
           idLower.includes('tieuchi') || idLower.includes('hangmuc') || idLower.includes('noidung');
  });
  if (matchId) return matchId.id;

  // 2. Look for static_text or text column that is NOT STT
  const nonSttTextCol = tableColumns.find(c => {
    const idLower = c.id.toLowerCase();
    const isStt = idLower.includes('stt') || idLower === 'col_stt';
    return !isStt && (c.type === 'static_text' || c.type === 'text');
  });
  if (nonSttTextCol) return nonSttTextCol.id;

  // 3. Fallback: first column that is NOT a numerical/choice result column
  const candidate = tableColumns.find(c => !['number', 'phone', 'checkbox', 'radio', 'rating', 'likert_scale', 'select', 'date', 'time'].includes(c.type));
  if (candidate) return candidate.id;

  // 4. Ultimate fallback to first column
  return tableColumns[0].id;
}


/**
 * Converts decimal degrees latitude and longitude into international DMS format (e.g. 12°35'34.6"N 107°14'33.9"E).
 */
export function formatDMS(lat: number, lng: number): string {
  const formatCoord = (deg: number, isLat: boolean) => {
    const dir = isLat ? (deg >= 0 ? 'N' : 'S') : (deg >= 0 ? 'E' : 'W');
    const abs = Math.abs(deg);
    const d = Math.floor(abs);
    const mFloat = (abs - d) * 60;
    const m = Math.floor(mFloat);
    const s = ((mFloat - m) * 60).toFixed(1);
    return `${d}°${m}'${s}"${dir}`;
  };
  return `${formatCoord(lat, true)} ${formatCoord(lng, false)}`;
}

/**
 * Parses a Google Maps link, coordinates, or URL string into coordinates and display texts.
 */
export function parseGoogleMapsUrl(rawUrl?: string): { lat?: number; lng?: number; mapsUrl: string; dmsText?: string; decimalText?: string } | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  // Direct lat,lng match: e.g. "12.5929312, 107.2427499"
  const directMatch = trimmed.match(/^(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)$/);
  if (directMatch) {
    const lat = parseFloat(directMatch[1]);
    const lng = parseFloat(directMatch[2]);
    return {
      lat,
      lng,
      mapsUrl: `https://www.google.com/maps?q=${lat},${lng}`,
      dmsText: formatDMS(lat, lng),
      decimalText: `${lat.toFixed(6)}, ${lng.toFixed(6)}`
    };
  }

  // Extract from Google Maps URL patterns
  const atMatch = trimmed.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  const dMatch = trimmed.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
  const qMatch = trimmed.match(/[?&]q=(-?\d+\.\d+),(-?\d+\.\d+)/);

  let lat: number | undefined;
  let lng: number | undefined;

  if (dMatch) {
    lat = parseFloat(dMatch[1]);
    lng = parseFloat(dMatch[2]);
  } else if (atMatch) {
    lat = parseFloat(atMatch[1]);
    lng = parseFloat(atMatch[2]);
  } else if (qMatch) {
    lat = parseFloat(qMatch[1]);
    lng = parseFloat(qMatch[2]);
  }

  if (lat !== undefined && lng !== undefined) {
    return {
      lat,
      lng,
      mapsUrl: `https://www.google.com/maps?q=${lat},${lng}`,
      dmsText: formatDMS(lat, lng),
      decimalText: `${lat.toFixed(6)}, ${lng.toFixed(6)}`
    };
  }

  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return {
      mapsUrl: trimmed
    };
  }

  return null;
}

/**
 * Formats a numeric string or number according to ISO 80000-1 / SI standard:
 * Groups integer digits into sets of three separated by a non-breaking space (\u00A0).
 * This standard is 100% neutral across both Vietnamese (which traditionally uses .)
 * and International / US (which traditionally uses ,), completely avoiding ambiguity.
 * Preserves decimal parts and negative signs if present.
 * If value is non-numeric, already spaced, or empty, returns original string safely.
 */
export function formatIsoNumber(val: string | number | undefined | null): string {
  if (val === undefined || val === null || val === '') return '';
  const str = String(val).trim();
  if (/\d\s+\d/.test(str)) return str;
  const numMatch = str.match(/^(-?)(\d+)(?:([.,])(\d+))?$/);
  if (!numMatch) {
    return str;
  }
  const [, sign, intPart, decSep, decPart] = numMatch;
  const formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0');
  return `${sign}${formattedInt}${decSep ? decSep + decPart : ''}`;
}


/**
 * Determines whether a table column should have a summary (SUM) by default.
 * Numeric columns represent quantities or monetary amounts, EXCEPT unit prices, rates, and indexes.
 */
export function isColumnSummableByDefault(col: { label?: string; type?: string }): boolean {
  if (col.type !== 'number') return false;
  const label = (col.label || '').toLowerCase();
  // Exclude unit prices, rates, indexes, percentages
  if (/(?:đơn\s*giá|đơn\s*gia|don\s*gia|unit\s*price|price|định\s*mức|dinh\s*muc|tỷ\s*lệ|ty\s*le|hệ\s*số|he\s*so|rate|ratio|percent|%)/i.test(label)) {
    return false;
  }
  return true;
}

/**
 * Calculates summary value for a column in a table (sum, percentage, sum_all).
 * Shared across FormBuilder, FormFiller, and PrintFilledForm.
 */
export function calculateTableColumnSummary(
  col: TableColumnConfig,
  row: ColumnSummaryRowConfig,
  allSummaryRows: ColumnSummaryRowConfig[],
  tableRows: TableRowConfig[],
  getValue: (rowId: string, colId: string) => string | number | undefined,
  visitedIds = new Set<string>()
): number | null {
  if (!row || !row.id || visitedIds.has(row.id)) {
    return null; // Cycle detected or invalid row, prevent infinite recursion!
  }
  const nextVisited = new Set(visitedIds);
  nextVisited.add(row.id);

  if (row.type === 'sum') {
    let sum = 0;
    let hasValue = false;
    (tableRows || []).forEach((r) => {
      if (r.isGroupHeader) return;
      const raw = getValue(r.id, col.id);
      if (raw === undefined || raw === null || String(raw).trim() === '') return;
      const num = parseFloat(String(raw).replace(/[\s\u00A0,]/g, ''));
      if (!isNaN(num)) {
        sum += num;
        hasValue = true;
      }
    });
    return hasValue ? sum : null;
  }
  if (row.type === 'manual' || row.type === 'manual_number') {
    const raw = getValue('__summary__', row.id);
    if (raw === undefined || raw === null || String(raw).trim() === '') return null;
    const num = parseFloat(String(raw).replace(/[\s\u00A0,]/g, ''));
    return isNaN(num) ? null : num;
  }
  if (row.type === 'manual_text') {
    return null;
  }
  if (row.type === 'multiply') {
    // 1. Nếu có multiplyFieldId rõ ràng (liên kết với 1 footer field, ví dụ Tỷ giá)
    if (row.multiplyFieldId) {
      const fieldValRaw = getValue('__footer_field__', row.multiplyFieldId);
      const fieldVal = typeof fieldValRaw === 'number' ? fieldValRaw : parseFloat(String(fieldValRaw || '').replace(/[\s\u00A0,]/g, '')) || 0;
      if (fieldVal <= 0) return null;
      // Must find a DIFFERENT base row, never self
      const baseRowId = row.multiplyRowIds?.[0];
      const baseRow = (baseRowId ? allSummaryRows.find(r => r.id === baseRowId && r.id !== row.id) : null)
        || allSummaryRows.find(r => r.id !== row.id);
      if (!baseRow) return null;
      const baseVal = calculateTableColumnSummary(col, baseRow, allSummaryRows, tableRows, getValue, nextVisited);
      if (baseVal === null) return null;
      return baseVal * fieldVal;
    }

    // 2. Tự động kiểm tra nếu có trường số chân bảng (footerField kiểu number) ở các dòng summary phía trên
    const currentIdx = allSummaryRows.findIndex(r => r.id === row.id);
    const priorRows = currentIdx > 0 ? allSummaryRows.slice(0, currentIdx) : [];
    const rateField = priorRows.flatMap(r => r.footerFields || []).find(f => f.type === 'number');
    
    if (rateField) {
      const fieldValRaw = getValue('__footer_field__', rateField.id);
      const fieldVal = typeof fieldValRaw === 'number' ? fieldValRaw : parseFloat(String(fieldValRaw || '').replace(/[\s\u00A0,]/g, '')) || 0;
      if (fieldVal > 0) {
        const baseRow = currentIdx > 0 ? allSummaryRows[currentIdx - 1] : null;
        if (!baseRow || baseRow.id === row.id) return null;
        const baseVal = calculateTableColumnSummary(col, baseRow, allSummaryRows, tableRows, getValue, nextVisited);
        if (baseVal === null) return null;
        return baseVal * fieldVal;
      }
      return null;
    }

    if (!row.multiplyRowIds || row.multiplyRowIds.length < 2) {
      if (currentIdx >= 2) {
        const valA = calculateTableColumnSummary(col, allSummaryRows[currentIdx - 2], allSummaryRows, tableRows, getValue, nextVisited);
        const valB = calculateTableColumnSummary(col, allSummaryRows[currentIdx - 1], allSummaryRows, tableRows, getValue, nextVisited);
        if (valA === null || valB === null) return null;
        return valA * valB;
      }
      return null;
    }
    const [idA, idB] = row.multiplyRowIds;
    if (idA === row.id || idB === row.id) return null;
    const rowA = allSummaryRows.find(r => r.id === idA && r.id !== row.id);
    const rowB = allSummaryRows.find(r => r.id === idB && r.id !== row.id);
    if (!rowA || !rowB) return null;
    const valA = calculateTableColumnSummary(col, rowA, allSummaryRows, tableRows, getValue, nextVisited);
    const valB = calculateTableColumnSummary(col, rowB, allSummaryRows, tableRows, getValue, nextVisited);
    if (valA === null || valB === null) return null;
    return valA * valB;
  }
  if (row.type === 'percentage') {
    if (!row.percentageOfId || row.percentageOfId === row.id) return null;
    const parentRow = allSummaryRows.find(r => r.id === row.percentageOfId && r.id !== row.id);
    if (!parentRow) return null;
    const parentVal = calculateTableColumnSummary(col, parentRow, allSummaryRows, tableRows, getValue, nextVisited);
    if (parentVal === null) return null;
    return parentVal * ((row.percentageValue || 0) / 100);
  }
  if (row.type === 'sum_all') {
    let sum = 0;
    let hasValue = false;
    (row.sumRowIds || []).forEach(id => {
      if (id === row.id) return;
      const targetRow = allSummaryRows.find(r => r.id === id && r.id !== row.id);
      if (targetRow) {
        const val = calculateTableColumnSummary(col, targetRow, allSummaryRows, tableRows, getValue, nextVisited);
        if (val !== null) {
          const op = (row.sumRowOperators && row.sumRowOperators[id]) === '-' ? '-' : '+';
          if (op === '-') {
            sum -= val;
          } else {
            sum += val;
          }
          hasValue = true;
        }
      }
    });
    return hasValue ? sum : null;
  }
  return null;
}

export interface TableSummaryType {
  id: string;
  label: string;
  mergeLeadingEmpty?: boolean;
  footerFields?: FormFieldISO[];
}

export interface TableSummaryExtraction {
  summaryTypes: TableSummaryType[];
  columnsWithSummaries: { col: any; colIdx: number; rowMap: Map<string, any> }[];
  fallbackColIdx: number;
}

/**
 * Pure utility to build unified summary types and column mappings across Builder, Filler, and Print components.
 */
export function buildTableSummaryTypes(
  columns: any[],
  options?: { dedupeByLabel?: boolean }
): TableSummaryExtraction {
  const totalCols = (columns || []).length;
  if (totalCols === 0) {
    return { summaryTypes: [], columnsWithSummaries: [], fallbackColIdx: 0 };
  }

  const summaryTypes: TableSummaryType[] = [];
  const columnsWithSummaries: { col: any; colIdx: number; rowMap: Map<string, any> }[] = [];

  columns.forEach((col: any, colIdx: number) => {
    if (col.type === 'number' && col.summaryRows && col.summaryRows.length > 0) {
      const rowMap = new Map<string, any>();
      col.summaryRows.forEach((row: any) => {
        rowMap.set(row.id, row);
        const exists = options?.dedupeByLabel
          ? summaryTypes.some(s => s.id === row.id || s.label === row.label)
          : summaryTypes.some(s => s.id === row.id);
        if (!exists) {
          summaryTypes.push({
            id: row.id,
            label: row.label || 'Cộng:',
            mergeLeadingEmpty: row.mergeLeadingEmpty,
            footerFields: row.footerFields,
          });
        }
      });
      columnsWithSummaries.push({ col, colIdx, rowMap });
    }
  });

  const firstNumericColIdx = columns.findIndex((c: any) => c.type === 'number');
  const fallbackColIdx = firstNumericColIdx >= 0 ? firstNumericColIdx : (columns.length > 1 ? 1 : 0);

  return { summaryTypes, columnsWithSummaries, fallbackColIdx };
}

/**
 * Calculates effective leading column span for table summary footer rows.
 */
export function getEffectiveFirstSumColIdx(
  columns: any[],
  sumType: TableSummaryType,
  fallbackColIdx: number
): number {
  const isMergeEnabled = sumType.mergeLeadingEmpty !== false;
  const firstActiveColIdx = columns.findIndex((col: any) => {
    const targetRow = (col.summaryRows || []).find((r: any) => r.id === sumType.id || r.label === sumType.label);
    return targetRow && targetRow.type !== 'none';
  });
  return (isMergeEnabled && firstActiveColIdx >= 0)
    ? firstActiveColIdx
    : fallbackColIdx;
}

/**
 * Pure helper returning a shallow-copied list of workflow steps with trashed form IDs
 * excluded from display/BPMN rendering while leaving source state intact for Restore.
 */
export function filterTrashedFormsFromSteps(
  steps: ProcessStep[],
  trashedFormIds: ReadonlySet<string>
): ProcessStep[] {
  if (!trashedFormIds || trashedFormIds.size === 0 || !Array.isArray(steps)) {
    return steps;
  }
  return steps.map((step) => {
    if (!step.producesForm) return step;
    const rawNames = step.formNames && step.formNames.length > 0
      ? step.formNames.map(n => (n || '').trim()).filter(Boolean)
      : (step.formName ? [step.formName.trim()] : []);
    const visibleNames = rawNames.filter(name => !trashedFormIds.has(name));
    if (visibleNames.length === rawNames.length) return step;
    return {
      ...step,
      formName: visibleNames[0] || '',
      formNames: visibleNames,
      producesForm: visibleNames.length > 0
    };
  });
}

/**
 * Formats a form version string into a compact lowercase `vX.Y` label for studio rows.
 */
export function normalizeCompactFormVersion(rawVersion?: string): string {
  const raw = (rawVersion || '').trim();
  if (!raw) return 'v0.1';
  let clean = raw.replace(/\s*\(draft\)/gi, '').replace(/\s*\([^)]*\)/g, '').trim();
  clean = clean.replace(/[-.\s]*(\d{4}-\d{2}-\d{2}|\d{2}\.\d{2}\.\d{4})$/, '').trim();
  if (!clean) return 'v0.1';
  const normalized = clean.replace(/^[vV]/, 'v');
  return normalized.startsWith('v') ? normalized : `v${normalized}`;
}
