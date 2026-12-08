import type { NumberingResetCycle, NumberingRule } from '../types';

export const DEFAULT_NUMBERING_RULE: NumberingRule = {
  pattern: '{SEQ:3}/{YYYY}/HD',
  resetCycle: 'yearly',
  nextSeq: 1
};

const CHILD_MINUTES_SERIES_RE =
  /(\bbien\s*ban\b|\bbbnt\b|\bbbbg\b|\bnghiem\s*thu\b|\bban\s*giao\b|\bthanh\s*ly\b|\bminutes\b|\bacceptance\b|\bhandover\b)/i;

/**
 * Normalizes a numbering series key into uppercase A-Z0-9_- (max 12 chars).
 */
export function sanitizeSeriesKey(raw?: string | null): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'D')
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 12);
}

/**
 * Infers a default child numbering series ('BB' for minutes/acceptance, otherwise 'PL') from a template/file name hint.
 */
export function inferChildSeriesKey(nameHint?: string | null): 'PL' | 'BB' {
  const normalized = String(nameHint || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase();
  return CHILD_MINUTES_SERIES_RE.test(normalized) ? 'BB' : 'PL';
}

/**
 * Creates the default per-parent numbering rule for child contract templates (1, 2, ...).
 */
export function createDefaultChildNumberingRule(nameHint?: string | null): NumberingRule {
  return {
    pattern: '{SEQ}',
    resetCycle: 'per_parent',
    nextSeq: 1,
    seriesKey: inferChildSeriesKey(nameHint)
  };
}

/**
 * Returns true if the pattern embeds the parent contract number via {PARENT_NO}.
 */
export function usesParentNumberToken(pattern?: string | null): boolean {
  return /\{PARENT_NO\}/i.test(pattern || '');
}

/**
 * Computes the sequence period key for atomic document counter partitioning.
 */
export function getPeriodKey(
  resetCycle: NumberingResetCycle,
  date: Date = new Date(),
  opts?: { parentRecordId?: string | null; parentDocumentNumber?: string | null }
): string {
  const yyyy = String(date.getFullYear());
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  if (resetCycle === 'per_parent') {
    const pid = String(opts?.parentRecordId || '').trim();
    if (pid && pid !== '__external__') return `parent:${pid}`;
    const extNo = String(opts?.parentDocumentNumber || '').trim().toUpperCase();
    if (extNo) return `ext:${extNo}`;
    return yyyy;
  }
  if (resetCycle === 'yearly') return yyyy;
  if (resetCycle === 'monthly') return `${yyyy}-${mm}`;
  return 'all';
}

/**
 * Formats a document number using tokens: {SEQ:N}, {SEQ}, {YYYY}, {YY}, {MM}, {DD}, {PARENT_NO}.
 */
export function formatDocumentNumber(
  rule: NumberingRule | undefined,
  seq?: number,
  date: Date = new Date(),
  opts?: { parentDocumentNumber?: string | null }
): string {
  const effective = rule && rule.pattern ? rule : DEFAULT_NUMBERING_RULE;
  const effectiveSeq = Number.isFinite(seq) && (seq as number) > 0
    ? Number(seq)
    : (Number.isFinite(effective.nextSeq) && (effective.nextSeq as number) > 0 ? Number(effective.nextSeq) : 1);

  const yyyy = String(date.getFullYear());
  const yy = yyyy.slice(-2);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const parentNo = (opts?.parentDocumentNumber || '').trim() || '___';

  return effective.pattern
    .replace(/\{SEQ:(\d+)\}/gi, (_, widthStr) => {
      const width = Math.max(1, Math.min(8, parseInt(widthStr, 10) || 3));
      return String(effectiveSeq).padStart(width, '0');
    })
    .replace(/\{SEQ\}/gi, String(effectiveSeq))
    .replace(/\{YYYY\}/gi, yyyy)
    .replace(/\{YY\}/gi, yy)
    .replace(/\{MM\}/gi, mm)
    .replace(/\{DD\}/gi, dd)
    .replace(/\{PARENT_NO\}/gi, parentNo);
}

/**
 * Validates an auto-numbering pattern string.
 */
export function validateNumberingPattern(pattern: string): string | null {
  const trimmed = (pattern || '').trim();
  if (!trimmed) return 'Numbering pattern is required.';
  if (!/\{SEQ(?::\d+)?\}/i.test(trimmed)) {
    return 'Pattern must contain {SEQ} or {SEQ:3} so each contract gets a unique sequence.';
  }
  return null;
}
