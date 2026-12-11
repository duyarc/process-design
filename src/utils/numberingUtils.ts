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
 * Returns true if the pattern contains a sequential counter token ({SEQ} or {SEQ:N}).
 */
export function usesSeqToken(pattern?: string | null): boolean {
  return /\{SEQ(?::\d+)?\}/i.test(String(pattern || ''));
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

export interface NumberingDynamicToken {
  raw: string;
  kind: 'master' | 'field';
  listCode?: string;
  fieldKey: string;
}

const BUILTIN_NUMBERING_TOKEN_RE = /^(?:SEQ(?::\d+)?|YYYY|YY|MM|DD|PARENT_NO)$/i;
const DYNAMIC_NUMBERING_TOKEN_RE = /\{([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)?)\}/g;

/**
 * Strips line breaks/tabs and trims whitespace for values interpolated into a document number.
 */
export function sanitizeNumberingTokenValue(raw?: string | null): string {
  return String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
}

/**
 * Converts a snake_case or camelCase token key (e.g. "partner_code") into a readable label ("Partner Code").
 */
export function formatDynamicTokenLabel(fieldKey: string): string {
  const spaced = String(fieldKey || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
  if (!spaced) return 'Value';
  return spaced.replace(/\b\w/g, ch => ch.toUpperCase());
}

/**
 * Extracts unique non-built-in dynamic field tokens ({field_key} or {listCode.fieldKey}) from a numbering pattern.
 */
export function extractNumberingDynamicTokens(pattern?: string | null): NumberingDynamicToken[] {
  const src = String(pattern || '');
  const seen = new Set<string>();
  const tokens: NumberingDynamicToken[] = [];
  for (const match of src.matchAll(DYNAMIC_NUMBERING_TOKEN_RE)) {
    const raw = (match[1] || '').trim();
    if (!raw || BUILTIN_NUMBERING_TOKEN_RE.test(raw)) continue;
    const dedupKey = raw.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    const dotIdx = raw.indexOf('.');
    if (dotIdx > 0) {
      tokens.push({
        raw,
        kind: 'master',
        listCode: raw.slice(0, dotIdx).toLowerCase(),
        fieldKey: raw.slice(dotIdx + 1)
      });
    } else {
      tokens.push({
        raw,
        kind: 'field',
        fieldKey: raw
      });
    }
  }
  return tokens;
}

/**
 * Formats a document number using tokens: {SEQ:N}, {SEQ}, {YYYY}, {YY}, {MM}, {DD}, {PARENT_NO}, and dynamic {field} / {list.field} tokens.
 */
export function formatDocumentNumber(
  rule: NumberingRule | undefined,
  seq?: number,
  date: Date = new Date(),
  opts?: { parentDocumentNumber?: string | null; tokenValues?: Record<string, string> }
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
  const tokenValues = opts?.tokenValues;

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
    .replace(/\{PARENT_NO\}/gi, parentNo)
    .replace(DYNAMIC_NUMBERING_TOKEN_RE, (full, rawToken: string) => {
      if (BUILTIN_NUMBERING_TOKEN_RE.test(rawToken)) return full;
      const candidate =
        tokenValues?.[rawToken] ??
        tokenValues?.[rawToken.toLowerCase()];
      const clean = sanitizeNumberingTokenValue(candidate);
      return clean || '___';
    });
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
