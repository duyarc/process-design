import type { NumberingResetCycle, NumberingRule } from '../types';

export const DEFAULT_NUMBERING_RULE: NumberingRule = {
  pattern: '{SEQ:3}/{YYYY}/HD',
  resetCycle: 'yearly',
  nextSeq: 1
};

/**
 * Computes the sequence period key for atomic document counter partitioning.
 */
export function getPeriodKey(resetCycle: NumberingResetCycle, date: Date = new Date()): string {
  const yyyy = String(date.getFullYear());
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  if (resetCycle === 'yearly') return yyyy;
  if (resetCycle === 'monthly') return `${yyyy}-${mm}`;
  return 'all';
}

/**
 * Formats a document number using tokens: {SEQ:N}, {SEQ}, {YYYY}, {YY}, {MM}, {DD}.
 */
export function formatDocumentNumber(
  rule: NumberingRule | undefined,
  seq?: number,
  date: Date = new Date()
): string {
  const effective = rule && rule.pattern ? rule : DEFAULT_NUMBERING_RULE;
  const effectiveSeq = Number.isFinite(seq) && (seq as number) > 0
    ? Number(seq)
    : (Number.isFinite(effective.nextSeq) && (effective.nextSeq as number) > 0 ? Number(effective.nextSeq) : 1);

  const yyyy = String(date.getFullYear());
  const yy = yyyy.slice(-2);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');

  return effective.pattern
    .replace(/\{SEQ:(\d+)\}/gi, (_, widthStr) => {
      const width = Math.max(1, Math.min(8, parseInt(widthStr, 10) || 3));
      return String(effectiveSeq).padStart(width, '0');
    })
    .replace(/\{SEQ\}/gi, String(effectiveSeq))
    .replace(/\{YYYY\}/gi, yyyy)
    .replace(/\{YY\}/gi, yy)
    .replace(/\{MM\}/gi, mm)
    .replace(/\{DD\}/gi, dd);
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
