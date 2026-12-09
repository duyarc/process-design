import type {
  ContractAutoFieldDef,
  ContractFieldDef,
   ContractMasterSlot,
  ContractPageSetup,
  ContractPreviewData,
  ContractSlotRoleScope,
  ContractTemplate,
  DateDisplayFormat,
  MasterList,
  MasterRecord,
  MergeFieldSource,
  NumberingRule,
  TextTransformMode
} from '../types';
import {
  extractNumberingDynamicTokens,
  formatDocumentNumber,
  sanitizeNumberingTokenValue,
  usesParentNumberToken,
  type NumberingDynamicToken
} from './numberingUtils';
import { formatIsoNumber, isValidPhoneNumber } from './formUtils';
import { formatDateBySetting } from './dateFormatUtils';

export interface ExtractedMergeChip {
  chipId: string;
  source: MergeFieldSource;
  slotId?: string;
  fieldKey: string;
  label: string;
  textTransform?: TextTransformMode;
  dateFormat?: DateDisplayFormat;
}

/**
 * Strips Vietnamese diacritics and lowercases text for accent-insensitive search.
 */
export function normalizeSearchText(input: string): string {
  return (input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .trim();
}

/**
 * Converts a label into a safe snake_case ASCII key.
 */
export function slugifyContractKey(input: string): string {
  return normalizeSearchText(input)
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');
}

const RESERVED_CONTRACT_FIELD_KEYS = new Set([
  'document_number',
  'document_date',
  'expiry_date',
  'parent_document_number',
  'parent_document_date'
]);

/**
 * Generates a unique Formula-safe ASCII snake_case key from a label while avoiding collisions and reserved keys.
 */
export function generateUniqueContractKey(
  label: string,
  existingKeys: Iterable<string>,
  currentKey?: string
): string {
  let base = slugifyContractKey(label);
  if (!base) {
    return currentKey || `field_${Date.now().toString().slice(-4)}`;
  }
  if (/^[0-9]/.test(base)) {
    base = `f_${base}`;
  }

  const occupied = new Set<string>(existingKeys);
  if (currentKey) occupied.delete(currentKey);
  for (const r of RESERVED_CONTRACT_FIELD_KEYS) occupied.add(r);

  if (!occupied.has(base)) return base;
  let suffix = 2;
  while (occupied.has(`${base}_${suffix}`)) {
    suffix += 1;
  }
  return `${base}_${suffix}`;
}

/**
 * Replaces whole-identifier occurrences of `oldKey` with `newKey` inside a formula expression.
 */
export function renameIdentifierInFormula(
  expression: string,
  oldKey: string,
  newKey: string
): string {
  if (!expression || !oldKey || !newKey || oldKey === newKey) return expression;
  return expression.replace(/\b([a-zA-Z_][a-zA-Z0-9_]*)\b/g, (id) => (id === oldKey ? newKey : id));
}

/**
 * Computes an atomic key + label rename across local fields, formula expressions, and currency_words sources.
 */
export function renameContractFieldCascade(params: {
  source: 'field' | 'formula' | 'currency_words';
  oldKey: string;
  newLabel: string;
  fields: ContractFieldDef[];
  autoFields: ContractAutoFieldDef[];
}): {
  newKey: string;
  cleanLabel: string;
  fields: ContractFieldDef[];
  autoFields: ContractAutoFieldDef[];
} {
  const cleanLabel = params.newLabel.trim();
  const allKeys = [...params.fields.map(f => f.key), ...params.autoFields.map(a => a.key)];
  const newKey = generateUniqueContractKey(cleanLabel, allKeys, params.oldKey);

  const nextFields =
    params.source === 'field'
      ? params.fields.map(f => (f.key === params.oldKey ? { ...f, key: newKey, label: cleanLabel } : f))
      : params.fields;

  const nextAutoFields = params.autoFields.map(af => {
    let next = af;
    if ((params.source === 'formula' || params.source === 'currency_words') && af.key === params.oldKey) {
      next = { ...next, key: newKey, label: cleanLabel };
    }
    if (next.kind === 'formula' && next.expression) {
      const updatedExpr = renameIdentifierInFormula(next.expression, params.oldKey, newKey);
      if (updatedExpr !== next.expression) {
        next = { ...next, expression: updatedExpr };
      }
    }
    if (next.kind === 'currency_words' && next.sourceKey === params.oldKey) {
      next = { ...next, sourceKey: newKey };
    }
    return next;
  });

  return { newKey, cleanLabel, fields: nextFields, autoFields: nextAutoFields };
}

function rewriteChipKeyInTree(
  node: any,
  source: 'field' | 'formula' | 'currency_words',
  oldKey: string,
  newKey: string,
  cleanLabel: string
) {
  if (!node || typeof node !== 'object') return;
  if (
    node.type === 'mergeField' &&
    node.attrs &&
    node.attrs.source === source &&
    node.attrs.fieldKey === oldKey
  ) {
    node.attrs.fieldKey = newKey;
    node.attrs.label = cleanLabel;
  }
  if (Array.isArray(node.content)) {
    for (const child of node.content) {
      rewriteChipKeyInTree(child, source, oldKey, newKey, cleanLabel);
    }
  }
}

/**
 * Reconciles drifted custom field / auto-field keys with their labels on Draft load,
 * cascading updates across fields, autoFields, Formula expressions, currency_words sources, and chips.
 */
export function reconcileStaleFieldKeys(params: {
  fields: ContractFieldDef[];
  autoFields: ContractAutoFieldDef[];
  contentJson: Record<string, any> | undefined;
}): {
  changed: boolean;
  fields: ContractFieldDef[];
  autoFields: ContractAutoFieldDef[];
  contentJson: Record<string, any> | undefined;
} {
  let curFields = [...params.fields];
  let curAutoFields = [...params.autoFields];
  let curContent = params.contentJson;
  let contentCloned = false;
  let changed = false;

  const ensureClonedContent = () => {
    if (!contentCloned && curContent && typeof curContent === 'object') {
      curContent = JSON.parse(JSON.stringify(curContent));
      contentCloned = true;
    }
  };

  for (const f of params.fields) {
    const cleanLabel = (f.label || '').trim();
    if (!cleanLabel || RESERVED_CONTRACT_FIELD_KEYS.has(f.key)) continue;
    const expectedKey = generateUniqueContractKey(
      cleanLabel,
      [...curFields.map(x => x.key), ...curAutoFields.map(x => x.key)],
      f.key
    );
    if (expectedKey !== f.key) {
      ensureClonedContent();
      const cascaded = renameContractFieldCascade({
        source: 'field',
        oldKey: f.key,
        newLabel: cleanLabel,
        fields: curFields,
        autoFields: curAutoFields
      });
      curFields = cascaded.fields;
      curAutoFields = cascaded.autoFields;
      if (curContent) {
        rewriteChipKeyInTree(curContent, 'field', f.key, cascaded.newKey, cascaded.cleanLabel);
      }
      changed = true;
    }
  }

  for (const af of params.autoFields) {
    if (af.kind !== 'formula' && af.kind !== 'currency_words') continue;
    const cleanLabel = (af.label || '').trim();
    if (!cleanLabel || RESERVED_CONTRACT_FIELD_KEYS.has(af.key)) continue;
    const expectedKey = generateUniqueContractKey(
      cleanLabel,
      [...curFields.map(x => x.key), ...curAutoFields.map(x => x.key)],
      af.key
    );
    if (expectedKey !== af.key) {
      ensureClonedContent();
      const cascaded = renameContractFieldCascade({
        source: af.kind,
        oldKey: af.key,
        newLabel: cleanLabel,
        fields: curFields,
        autoFields: curAutoFields
      });
      curFields = cascaded.fields;
      curAutoFields = cascaded.autoFields;
      if (curContent) {
        rewriteChipKeyInTree(curContent, af.kind, af.key, cascaded.newKey, cascaded.cleanLabel);
      }
      changed = true;
    }
  }

  return {
    changed,
    fields: curFields,
    autoFields: curAutoFields,
    contentJson: curContent
  };
}

/**
 * Converts a .docx File into Word-faithful HTML + detected page setup using OOXML parsing (with mammoth fallback).
 */
export async function importDocxToHtml(file: File): Promise<{
  html: string;
  warnings: string[];
  pageSetupPatch: Partial<ContractPageSetup>;
  arrayBuffer: ArrayBuffer;
}> {
  const [arrayBuffer, { parseDocxToFidelityHtml }] = await Promise.all([
    file.arrayBuffer(),
    import('./docxFidelityUtils')
  ]);
  const parsed = await parseDocxToFidelityHtml(arrayBuffer);
  return {
    html: parsed.html,
    warnings: parsed.warnings,
    pageSetupPatch: parsed.pageSetupPatch,
    arrayBuffer
  };
}

/**
 * Converts a numeric amount (VND) into natural Vietnamese legal words ending with "đồng chẵn".
 */
export function numberToVietnameseWords(amountInput: number | string | null | undefined): string {
  if (amountInput === null || amountInput === undefined || amountInput === '') return '';
  const cleaned = String(amountInput).replace(/[\s\u00A0.,](?=\d{3}(?:\D|$))/g, '').replace(',', '.');
  const num = Math.round(Number(cleaned));
  if (!Number.isFinite(num)) return '';
  if (num === 0) return 'Không đồng';

  const isNegative = num < 0;
  let absVal = Math.abs(num);

  const DIGITS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
  const SCALES = ['', 'nghìn', 'triệu', 'tỷ', 'nghìn tỷ', 'triệu tỷ'];

  const readThreeDigits = (n: number, showZeroHundreds: boolean): string => {
    const hundreds = Math.floor(n / 100);
    const tens = Math.floor((n % 100) / 10);
    const units = n % 10;
    const parts: string[] = [];

    if (hundreds > 0 || showZeroHundreds) {
      parts.push(`${DIGITS[hundreds]} trăm`);
    }

    if (tens === 0) {
      if (units > 0 && (hundreds > 0 || showZeroHundreds)) {
        parts.push(`lẻ ${DIGITS[units]}`);
      } else if (units > 0) {
        parts.push(DIGITS[units]);
      }
    } else if (tens === 1) {
      parts.push('mười');
      if (units === 5) parts.push('lăm');
      else if (units > 0) parts.push(DIGITS[units]);
    } else {
      parts.push(`${DIGITS[tens]} mươi`);
      if (units === 1) parts.push('mốt');
      else if (units === 4) parts.push('tư');
      else if (units === 5) parts.push('lăm');
      else if (units > 0) parts.push(DIGITS[units]);
    }

    return parts.join(' ');
  };

  const groups: number[] = [];
  while (absVal > 0) {
    groups.push(absVal % 1000);
    absVal = Math.floor(absVal / 1000);
  }

  const chunkWords: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i];
    if (g === 0) continue;
    const showZeroHundreds = i < groups.length - 1;
    const groupText = readThreeDigits(g, showZeroHundreds);
    const scale = SCALES[i] || '';
    chunkWords.push(scale ? `${groupText} ${scale}` : groupText);
  }

  const joined = chunkWords.join(' ').replace(/\s+/g, ' ').trim();
  const prefixed = isNegative ? `Âm ${joined}` : joined;
  const capitalized = prefixed.charAt(0).toUpperCase() + prefixed.slice(1);
  return `${capitalized} đồng chẵn`;
}

/**
 * Pure recursive-descent arithmetic evaluator supporting +, -, *, /, parentheses, and numeric variables.
 * Never uses eval() or new Function().
 */
export function evaluateSafeFormula(
  expression: string,
  numericVars: Record<string, number>
): number | null {
  const src = (expression || '').trim();
  if (!src) return null;

  type Token =
    | { kind: 'num'; val: number }
    | { kind: 'id'; val: string }
    | { kind: 'op'; val: '+' | '-' | '*' | '/' | '(' | ')' };

  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if ('+-*/()'.includes(ch)) {
      tokens.push({ kind: 'op', val: ch as any });
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let start = i;
      while (i < src.length && /[0-9.]/.test(src[i])) i++;
      const numVal = Number(src.slice(start, i));
      if (!Number.isFinite(numVal)) return null;
      tokens.push({ kind: 'num', val: numVal });
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let start = i;
      while (i < src.length && /[a-zA-Z0-9_]/.test(src[i])) i++;
      tokens.push({ kind: 'id', val: src.slice(start, i) });
      continue;
    }
    return null;
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const parseExpr = (): number | null => {
    let left = parseTerm();
    if (left === null) return null;
    while (peek()?.kind === 'op' && (peek()!.val === '+' || peek()!.val === '-')) {
      const op = (consume() as { kind: 'op'; val: '+' | '-' }).val;
      const right = parseTerm();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number | null => {
    let left = parseFactor();
    if (left === null) return null;
    while (peek()?.kind === 'op' && (peek()!.val === '*' || peek()!.val === '/')) {
      const op = (consume() as { kind: 'op'; val: '*' | '/' }).val;
      const right = parseFactor();
      if (right === null) return null;
      if (op === '/' && right === 0) return null;
      left = op === '*' ? left * right : left / right;
    }
    return left;
  };

  const parseFactor = (): number | null => {
    const tok = peek();
    if (!tok) return null;
    if (tok.kind === 'op' && (tok.val === '+' || tok.val === '-')) {
      consume();
      const inner = parseFactor();
      if (inner === null) return null;
      return tok.val === '-' ? -inner : inner;
    }
    if (tok.kind === 'op' && tok.val === '(') {
      consume();
      const inner = parseExpr();
      if (inner === null) return null;
      const closing = peek();
      if (!closing || closing.kind !== 'op' || closing.val !== ')') return null;
      consume();
      return inner;
    }
    if (tok.kind === 'num') {
      consume();
      return tok.val;
    }
    if (tok.kind === 'id') {
      consume();
      const val = numericVars[tok.val];
      return Number.isFinite(val) ? val : 0;
    }
    return null;
  };

  const result = parseExpr();
  if (result === null || pos !== tokens.length || !Number.isFinite(result)) return null;
  return result;
}

/**
 * Validates formula syntax and identifier references against the available numeric/formula keys.
 */
export function validateFormulaExpression(
  expression: string,
  allowedKeys: Iterable<string>
): string | null {
  const trimmed = (expression || '').trim();
  if (!trimmed) return null;
  const allowedSet = new Set(allowedKeys);
  const ids = trimmed.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) || [];
  for (const id of ids) {
    if (!allowedSet.has(id)) return `Unknown field: ${id}`;
  }
  const probeVars: Record<string, number> = {};
  for (const k of allowedSet) probeVars[k] = 1;
  return evaluateSafeFormula(trimmed, probeVars) === null ? 'Invalid expression' : null;
}

/**
 * Inserts a field key or operator into a formula expression at the active selection with clean spacing.
 */
export function insertFormulaTokenAtCursor(
  current: string,
  token: string,
  selStart: number | null,
  selEnd: number | null
): { value: string; cursorPos: number } {
  const src = current || '';
  const start = Math.max(0, Math.min(src.length, selStart ?? src.length));
  const end = Math.max(start, Math.min(src.length, selEnd ?? start));
  const before = src.slice(0, start);
  const after = src.slice(end);

  const isBinaryOp = token === '+' || token === '-' || token === '*' || token === '/';
  let needLeft = false;
  let needRight = false;

  if (isBinaryOp) {
    needLeft = before.length > 0 && !/\s$/.test(before);
    needRight = after.length === 0 || !/^\s/.test(after);
  } else if (token === '(') {
    needLeft = before.length > 0 && /[a-zA-Z0-9_)]$/.test(before);
  } else {
    needLeft = before.length > 0 && /[a-zA-Z0-9_)]$/.test(before);
    needRight = after.length > 0 && /^[a-zA-Z0-9_(]/.test(after);
  }

  const inserted = `${needLeft ? ' ' : ''}${token}${needRight ? ' ' : ''}`;
  return {
    value: `${before}${inserted}${after}`,
    cursorPos: before.length + inserted.length
  };
}

/**
 * Evaluates all formula auto-fields using dependency-safe multi-pass iteration so chained
 * formulas resolve regardless of list order while cyclic formulas stay null.
 */
export function evaluateFormulaMap(
  autoFields: Array<{ kind: string; key: string; expression?: string }>,
  baseNumericVars: Record<string, number>
): { numericVars: Record<string, number>; formulaValues: Record<string, number | null> } {
  const numericVars: Record<string, number> = { ...baseNumericVars };
  const formulaValues: Record<string, number | null> = {};
  const formulas = autoFields.filter(af => af.kind === 'formula');
  const formulaKeySet = new Set(formulas.map(f => f.key));

  const maxPasses = Math.max(1, formulas.length);
  for (let pass = 0; pass < maxPasses; pass++) {
    let resolvedInPass = false;
    for (const af of formulas) {
      if (af.key in formulaValues) continue;
      const expr = af.expression || '';
      const ids = expr.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) || [];
      const waitingOnFormulaDep = ids.some(id => id !== af.key && formulaKeySet.has(id) && !(id in numericVars));
      if (waitingOnFormulaDep) continue;

      const val = evaluateSafeFormula(expr, numericVars);
      if (val !== null && Number.isFinite(val)) {
        formulaValues[af.key] = val;
        numericVars[af.key] = val;
        resolvedInPass = true;
      }
    }
    if (!resolvedInPass) break;
  }

  for (const af of formulas) {
    if (!(af.key in formulaValues)) {
      formulaValues[af.key] = null;
    }
  }

  return { numericVars, formulaValues };
}

/**
 * Applies text case transform for contract merge field rendering.
 */
export function applyTextTransform(val: string, mode: TextTransformMode = 'normal'): string {
  if (!val) return '';
  if (mode === 'uppercase') return val.toLocaleUpperCase('vi-VN');
  if (mode === 'title') {
    return val
      .toLocaleLowerCase('vi-VN')
      .replace(/(^|\s)\S/g, m => m.toLocaleUpperCase('vi-VN'));
  }
  return val;
}

const EN_MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

/**
 * Formats an ISO date string (YYYY-MM-DD) into numeric, short/long Vietnamese, or English legal date text.
 */
export function formatContractDate(isoDate: string, format: DateDisplayFormat = 'dd/mm/yyyy'): string {
  const trimmed = (isoDate || '').trim();
  if (!trimmed) return '';
  const m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  let dd = '';
  let mm = '';
  let yyyy = '';
  if (m) {
    yyyy = m[1];
    mm = m[2];
    dd = m[3];
  } else {
    const d = new Date(trimmed);
    if (isNaN(d.getTime())) return trimmed;
    dd = String(d.getDate()).padStart(2, '0');
    mm = String(d.getMonth() + 1).padStart(2, '0');
    yyyy = String(d.getFullYear());
  }
  if (format === 'vn_short') {
    return `${dd} tháng ${mm} năm ${yyyy}`;
  }
  if (format === 'vn_long') {
    return `ngày ${dd} tháng ${mm} năm ${yyyy}`;
  }
  if (format === 'en_long') {
    const monthName = EN_MONTH_NAMES[Math.max(0, Math.min(11, parseInt(mm, 10) - 1))] || mm;
    return `${monthName} ${dd}, ${yyyy}`;
  }
  return formatDateBySetting(trimmed) || trimmed;
}

/**
 * Traverses Tiptap JSON to extract all inserted mergeField chip occurrences.
 */
export function extractMergeChipsFromDoc(contentJson: Record<string, any> | undefined): ExtractedMergeChip[] {
  const results: ExtractedMergeChip[] = [];
  if (!contentJson || typeof contentJson !== 'object') return results;

  const walk = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'mergeField' && node.attrs) {
      results.push({
        chipId: String(node.attrs.chipId || ''),
        source: node.attrs.source || 'field',
        slotId: node.attrs.slotId || undefined,
        fieldKey: String(node.attrs.fieldKey || ''),
        label: String(node.attrs.label || node.attrs.fieldKey || ''),
        textTransform: node.attrs.textTransform || 'normal',
        dateFormat: node.attrs.dateFormat || 'dd/mm/yyyy'
      });
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) walk(child);
    }
  };

  walk(contentJson);
  return results;
}

/**
 * Finds all non-empty [...] placeholder substrings in plain text.
 */
export function findBracketPlaceholdersInText(text: string): string[] {
  if (!text) return [];
  const matches = text.match(/\[[^\[\]\r\n]{1,80}\]/g);
  return matches ? matches : [];
}

/**
 * Parses a template version string (e.g. "v1.2") into numeric major/minor parts.
 */
export function parseTemplateVersion(version: string): { major: number; minor: number } {
  const clean = (version || '').replace(/^[vV]/, '').trim();
  if (!clean) return { major: 0, minor: 1 };
  const parts = clean.split('.');
  const mRaw = parseInt(parts[0], 10);
  const nRaw = parseInt(parts[1], 10);
  const major = Number.isFinite(mRaw) && mRaw >= 0 ? mRaw : 0;
  const minor = Number.isFinite(nRaw) && nRaw >= 0 ? nRaw : 0;
  return { major, minor };
}

/**
 * Descending semver comparator (returns negative when version `a` is newer than `b`).
 */
export function compareTemplateVersions(a: string, b: string): number {
  const pa = parseTemplateVersion(a);
  const pb = parseTemplateVersion(b);
  if (pa.major !== pb.major) return pb.major - pa.major;
  return pb.minor - pa.minor;
}

/**
 * Allocates the next collision-free contract template version for either a new draft or publish bump.
 */
export function computeNextTemplateVersion(params: {
  currentVersion: string;
  existingVersions: string[];
  mode: 'draft' | 'publish';
  bumpType?: 'minor' | 'major';
}): string {
  const { currentVersion, existingVersions, mode, bumpType = 'minor' } = params;
  const norm = (v: string) => {
    const p = parseTemplateVersion(v);
    return `v${p.major}.${p.minor}`;
  };

  const allParsed = [...existingVersions, currentVersion].map(parseTemplateVersion);
  const usedSet = new Set(
    existingVersions
      .filter(v => mode !== 'publish' || norm(v) !== norm(currentVersion))
      .map(norm)
  );

  if (mode === 'publish') {
    const publishedParsed = existingVersions
      .filter(v => norm(v) !== norm(currentVersion))
      .map(parseTemplateVersion)
      .filter(p => p.major >= 1);

    const maxPublished = publishedParsed.reduce(
      (best, cur) => (cur.major > best.major || (cur.major === best.major && cur.minor > best.minor) ? cur : best),
      { major: 0, minor: 0 }
    );

    const curParsed = parseTemplateVersion(currentVersion);
    if (curParsed.major === 0 && maxPublished.major === 0) {
      let minor = 0;
      while (usedSet.has(`v1.${minor}`)) minor += 1;
      return `v1.${minor}`;
    }
    if (bumpType === 'major') {
      let major = Math.max(1, maxPublished.major + 1);
      while (usedSet.has(`v${major}.0`)) major += 1;
      return `v${major}.0`;
    }
    const baseMajor = Math.max(1, maxPublished.major);
    let minor = maxPublished.major >= 1 ? maxPublished.minor + 1 : 0;
    while (usedSet.has(`v${baseMajor}.${minor}`)) minor += 1;
    return `v${baseMajor}.${minor}`;
  }

  const maxAll = allParsed.reduce(
    (best, cur) => (cur.major > best.major || (cur.major === best.major && cur.minor > best.minor) ? cur : best),
    { major: 0, minor: 0 }
  );
  let draftMinor = maxAll.minor + 1;
  while (usedSet.has(`v${maxAll.major}.${draftMinor}`)) draftMinor += 1;
  return `v${maxAll.major}.${draftMinor}`;
}

/**
 * Computes next template version string.
 */
export function bumpTemplateVersion(currentVersion: string, publish = false): string {
  const clean = (currentVersion || 'v0.1').replace(/^[vV]/, '').trim();
  const parts = clean.split('.');
  const major = parseInt(parts[0], 10) || 0;
  const minor = parseInt(parts[1], 10) || 0;
  if (publish) {
    if (major === 0) return 'v1.0';
    return `v${major}.${minor}`;
  }
  return `v${major}.${minor + 1}`;
}

export const DEFAULT_TEMPLATE_PREFIX = 'HD';

/**
 * Normalizes raw user input into an uppercase A-Z template prefix (max 3 characters).
 */
export function sanitizeTemplatePrefix(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'D')
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, 3);
}

/**
 * Returns true when `prefix` is a valid 2- or 3-letter uppercase template prefix.
 */
export function isValidTemplatePrefix(prefix: string): boolean {
  return /^[A-Z]{2,3}$/.test(prefix);
}

/**
 * Extracts the leading alphabetic prefix from a Contract Template ID (e.g. "HD-01" -> "HD", "CT-01" -> "CT").
 */
export function extractTemplatePrefix(templateId: string): string {
  const head = String(templateId || '').trim().split('-')[0] || '';
  const clean = sanitizeTemplatePrefix(head);
  return clean || DEFAULT_TEMPLATE_PREFIX;
}

/**
 * Generates the next sequential child Contract Template ID under a parent (e.g. HD-01-01, HD-01-02).
 */
export function generateNextChildTemplateId(parentTemplateId: string, existingIds: string[]): string {
  const cleanParent = (parentTemplateId || `${DEFAULT_TEMPLATE_PREFIX}-01`).trim();
  const escaped = cleanParent.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`^${escaped}-(\\d+)$`, 'i');
  let maxNum = 0;
  for (const id of existingIds) {
    const m = (id || '').trim().match(regex);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return `${cleanParent}-${String(maxNum + 1).padStart(2, '0')}`;
}

/**
 * Organizes flat contract template items into a strict 2-level parent-child tree, preserving root order
 * and treating orphaned children safely as roots.
 */
export function buildContractTemplateTree<
  T extends { templateId: string; parentTemplateId?: string | null; sortOrder?: number }
>(items: T[]): Array<{ parent: T; children: T[] }> {
  const byId = new Map(items.map(i => [i.templateId, i]));
  const rootIds = new Set<string>();
  const childrenMap = new Map<string, T[]>();

  for (const item of items) {
    const pid = item.parentTemplateId || null;
    if (!pid || pid === item.templateId || !byId.has(pid)) {
      rootIds.add(item.templateId);
    }
  }

  for (const item of items) {
    const pid = item.parentTemplateId || null;
    if (pid && rootIds.has(pid) && item.templateId !== pid) {
      if (!childrenMap.has(pid)) childrenMap.set(pid, []);
      childrenMap.get(pid)!.push(item);
    } else if (!rootIds.has(item.templateId)) {
      // Defensive fallback in case of unexpected parent chain
      rootIds.add(item.templateId);
    }
  }

  const result: Array<{ parent: T; children: T[] }> = [];
  for (const item of items) {
    if (!rootIds.has(item.templateId)) continue;
    const children = (childrenMap.get(item.templateId) || []).slice().sort((a, b) => {
      const oDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
      return oDiff !== 0 ? oDiff : a.templateId.localeCompare(b.templateId);
    });
    result.push({ parent: item, children });
  }
  return result;
}

export type ContractTemplateSortKey = 'id' | 'title';
export type ContractTemplateSortDir = 'asc' | 'desc';
export interface ContractTemplateSortState {
  key: ContractTemplateSortKey;
  dir: ContractTemplateSortDir;
}

const compareNaturalVi = (a: string, b: string) =>
  a.localeCompare(b, 'vi', { numeric: true, sensitivity: 'base' });

/**
 * Sorts 2-level contract template kit branches either by latest group activity
 * (bubbling parents to the top when a child is updated) or by clicking ID / Title headers,
 * preserving each branch's internal child sort order.
 */
export function sortContractTemplateBranches<
  T extends { templateId: string; title: string; latestUpdatedMs: number }
>(
  branches: Array<{ parent: T; children: T[] }>,
  sort: ContractTemplateSortState | null
): Array<{ parent: T; children: T[] }> {
  const getBranchLatestMs = (b: { parent: T; children: T[] }) =>
    b.children.reduce((max, c) => (c.latestUpdatedMs > max ? c.latestUpdatedMs : max), b.parent.latestUpdatedMs);

  return branches.slice().sort((a, b) => {
    if (!sort) {
      const latestDiff = getBranchLatestMs(b) - getBranchLatestMs(a);
      if (latestDiff !== 0) return latestDiff;
      const parentDiff = b.parent.latestUpdatedMs - a.parent.latestUpdatedMs;
      if (parentDiff !== 0) return parentDiff;
      return compareNaturalVi(a.parent.templateId, b.parent.templateId);
    }

    const dirSign = sort.dir === 'asc' ? 1 : -1;
    if (sort.key === 'id') {
      return compareNaturalVi(a.parent.templateId, b.parent.templateId) * dirSign;
    }

    const titleDiff = compareNaturalVi(a.parent.title || '', b.parent.title || '');
    if (titleDiff !== 0) return titleDiff * dirSign;
    return compareNaturalVi(a.parent.templateId, b.parent.templateId);
  });
}

/**
 * Generates the next sequential Contract Template ID for the given 2-3 letter prefix (e.g. HD-01, NDA-02).
 */
export function generateNextTemplateId(existingIds: string[], prefix: string = DEFAULT_TEMPLATE_PREFIX): string {
  const sanitized = sanitizeTemplatePrefix(prefix);
  const cleanPrefix = isValidTemplatePrefix(sanitized) ? sanitized : DEFAULT_TEMPLATE_PREFIX;
  const regex = new RegExp(`^${cleanPrefix}-(\\d+)$`, 'i');
  let maxNum = 0;
  for (const id of existingIds) {
    const m = (id || '').trim().match(regex);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return `${cleanPrefix}-${String(maxNum + 1).padStart(2, '0')}`;
}

const CONTRACT_FIELD_ALIAS_MAP: Record<string, string[]> = {
  company_name: ['ten cong ty', 'ten doanh nghiep', 'ten don vi', 'ten ben', 'company', 'organization', 'chu tai khoan', 'ten tai khoan', 'nguoi thu huong', 'account holder', 'beneficiary'],
  partner_name: ['ten khach hang', 'ten doi tac', 'ten cong ty', 'ten ben b', 'ten don vi', 'customer', 'client', 'partner'],
  name: ['ten', 'ten goi', 'ten cong ty', 'ten dich vu', 'name'],
  short_name: ['ten viet tat', 'viet tat', 'goi tat', 'ky hieu', 'ma viet tat', 'abbreviation', 'short name'],
  tax_code: ['mst', 'ma so thue', 'giay chung nhan dang ky doanh nghiep', 'giay phep kinh doanh', 'dkdn', 'gpkd', 'tax id', 'tin'],
  tax_id: ['mst', 'ma so thue', 'dkdn', 'gpkd', 'tax code'],
  issued_by: ['noi cap', 'co quan cap', 'don vi cap', 'cap boi', 'so khdt', 'so ke hoach', 'issued by'],
  issued_date: ['ngay cap', 'cap ngay', 'ngay dang ky', 'issued date'],
  address: ['dia chi', 'tru so', 'dia chi dang ky', 'dia chi tru so', 'noi cu tru', 'address'],
  salutation: ['ong ba', 'danh xung', 'ong/ba', 'gioi tinh', 'salutation'],
  representative: ['nguoi dai dien', 'dai dien', 'dai dien theo phap luat', 'ho va ten', 'ten nguoi ky', 'representative'],
  full_name: ['ho va ten', 'ho ten', 'nguoi dai dien', 'dai dien', 'nguoi ky', 'ten ca nhan', 'ca nhan', 'full name', 'representative', 'nguoi thu huong', 'ten nguoi thu huong', 'chu tai khoan', 'beneficiary'],
  position: ['chuc vu', 'chuc danh', 'vai tro', 'title', 'position', 'role'],
  organization: ['to chuc', 'cong ty', 'doanh nghiep', 'don vi', 'organization', 'company'],
  id_number: ['cccd', 'cmnd', 'can cuoc', 'chung minh', 'ho chieu', 'so giay to', 'id number', 'passport'],
  id_issued_date: ['ngay cap cccd', 'ngay cap cmnd', 'ngay cap', 'id issue date'],
  id_issued_by: ['noi cap cccd', 'noi cap cmnd', 'noi cap', 'id issued by'],
  date_of_birth: ['ngay sinh', 'sinh ngay', 'nam sinh', 'dob', 'birthday', 'date of birth'],
  phone: ['sdt', 'so dien thoai', 'dien thoai', 'di dong', 'hotline', 'tel', 'phone'],
  email: ['email', 'thu dien tu', 'hop thu', 'mail'],
  bank_account: ['stk', 'so tai khoan', 'tai khoan ngan hang', 'tai khoan so', 'bank account', 'bank account no', 'account number'],
  bank_name: ['ngan hang', 'tai ngan hang', 'ten ngan hang', 'bank', 'bank name'],
  bank_branch: ['chi nhanh', 'phong giao dich', 'chi nhanh ngan hang', 'branch'],
  org_type: ['loai to chuc', 'loai doi tac', 'phan loai', 'nhom doi tac', 'type'],
  partner_type: ['loai doi tac', 'phan loai', 'nhom doi tac'],
  service_name: ['ten dich vu', 'dich vu', 'ten goi', 'hang muc', 'san pham', 'phan mem', 'module'],
  unit_price: ['don gia', 'gia', 'phi', 'chi phi', 'muc phi', 'thanh tien', 'gia tri'],
  unit: ['don vi tinh', 'dvt', 'don vi'],
  document_number: ['so hop dong', 'ma hop dong', 'so phu luc', 'so bien ban', 'so van ban', 'so hieu', 'so chung tu', 'contract no'],
  document_date: ['ngay ky', 'ngay lap', 'ngay hop dong', 'chon ngay', 'ngay thang nam', 'ngay hieu luc', 'document date', 'signing date', 'contract date'],
  expiry_date: ['ngay het han', 'het han', 'den ngay', 'ngay ket thuc', 'thoi han ket thuc', 'hieu luc den', 'ngay cham dut', 'expiry date', 'expiration date', 'end date', 'valid until'],
  parent_document_number: ['so hop dong chinh', 'so hop dong goc', 'can cu hop dong so', 'theo hop dong so', 'hop dong so', 'parent contract number'],
  parent_document_date: ['ngay hop dong chinh', 'ngay ky hop dong goc', 'hop dong ky ngay', 'parent contract date'],
  currency_words: ['bang chu', 'viet bang chu', 'so tien bang chu', 'amount in words']
};

/**
 * Returns pipe-separated normalized bilingual search aliases for a contract field.
 */
export function getContractFieldAliases(fieldKey: string, fieldLabel: string): string {
  const normKey = normalizeSearchText(fieldKey).replace(/[^a-z0-9]+/g, '_');
  const normLabel = normalizeSearchText(fieldLabel);
  const collected = new Set<string>();

  for (const [aliasKey, phrases] of Object.entries(CONTRACT_FIELD_ALIAS_MAP)) {
    if (normKey === aliasKey || normKey.includes(aliasKey) || normLabel.includes(aliasKey.replace(/_/g, ' '))) {
      for (const p of phrases) collected.add(p);
    }
  }

  return Array.from(collected).join('|');
}

export interface MasterScopeMeta {
  key: string;
  code: string;
  label: string;
  isExistingSlot: boolean;
}

/**
 * Dynamically ranks Master Data scopes based on cursor context, nearest chip, and sticky session choice.
 */
export function rankMasterScopesByContext<T extends MasterScopeMeta>(params: {
  sectionContext: string;
  nearestPrecedingScopeKey?: string | null;
  lastUsedScopeKey?: string | null;
  scopes: T[];
}): { rankedScopes: T[]; preferredScopeKey: string | null } {
  const { sectionContext, nearestPrecedingScopeKey, lastUsedScopeKey, scopes } = params;
  const normCtx = normalizeSearchText(sectionContext);

  const cueScoreForScope = (scope: T): number => {
    if (!normCtx) return 0;
    const normCode = normalizeSearchText(scope.code);
    const normLabel = normalizeSearchText(scope.label);
    const cues: string[] = [normLabel, normCode];
    if (normCode.endsWith('ies')) cues.push(`${normCode.slice(0, -3)}y`);
    else if (normCode.endsWith('s')) cues.push(normCode.slice(0, -1));

    if (normCode.includes('partner') || normLabel.includes('partner') || normLabel.includes('individual') || normLabel.includes('ben b')) {
      cues.push('ben b', 'ben mua', 'ben thue', 'khach hang', 'doi tac', 'nha cung cap', 'ca nhan', 'customer', 'client', 'vendor', 'supplier');
    } else if (normCode.includes('compan') || normLabel.includes('our ') || normLabel.includes('compan') || normLabel.includes('ben a')) {
      cues.push('ben a', 'ben ban', 'ben cung cap', 'ben cho thue', 'cong ty', 'chu dau tu');
    } else if (normCode.includes('service') || normLabel.includes('service')) {
      cues.push('dich vu', 'san pham', 'phan mem', 'module', 'goi dich vu', 'hang muc', 'phu luc');
    }

    let latestPos = -1;
    for (const cue of cues) {
      if (!cue || cue.length < 3) continue;
      const idx = normCtx.lastIndexOf(cue);
      if (idx > latestPos) latestPos = idx;
    }
    if (latestPos < 0) return 0;
    const recencyRatio = latestPos / Math.max(1, normCtx.length);
    return Math.round(40 + recencyRatio * 40);
  };

  const scored = scopes.map((scope, origIdx) => {
    let score = 0;
    if (nearestPrecedingScopeKey && scope.key === nearestPrecedingScopeKey) score += 100;
    score += cueScoreForScope(scope);
    if (lastUsedScopeKey && scope.key === lastUsedScopeKey) score += 45;
    if (scope.isExistingSlot) score += 15;
    return { scope, score, origIdx };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.origIdx - b.origIdx;
  });

  const top = scored[0];
  const hasRealSignal = top && (
    (nearestPrecedingScopeKey && top.scope.key === nearestPrecedingScopeKey) ||
    (lastUsedScopeKey && top.scope.key === lastUsedScopeKey) ||
    cueScoreForScope(top.scope) > 0
  );

  return {
    rankedScopes: scored.map(s => s.scope),
    preferredScopeKey: hasRealSignal ? top.scope.key : null
  };
}

/**
 * Scores a candidate picker item using active search query or surrounding cursor context
 * (contextScore is used for scope selection and row auto-focus without reordering fixed schemas).
 */
export function scorePickerCandidate(params: {
  fieldKey: string;
  fieldLabel: string;
  scopeKey?: string;
  scopeLabel?: string;
  aliases: string;
  isUsed: boolean;
  selectedText: string;
  immediateContext: string;
  query: string;
  preferredScopeKey?: string | null;
}): { matched: boolean; score: number; contextScore: number } {
  const {
    fieldKey,
    fieldLabel,
    scopeKey,
    scopeLabel,
    aliases,
    isUsed,
    selectedText,
    immediateContext,
    query,
    preferredScopeKey
  } = params;

  const normLabel = normalizeSearchText(fieldLabel);
  const normKey = normalizeSearchText(fieldKey).replace(/_/g, ' ');
  const normScope = normalizeSearchText(scopeLabel || '');
  const aliasList = aliases ? aliases.split('|').filter(Boolean) : [];
  const combinedBlob = `${normScope} ${normLabel} ${normKey} ${fieldKey.toLowerCase()} ${aliasList.join(' ')}`;

  const normQuery = normalizeSearchText(query);
  if (normQuery) {
    const terms = normQuery.split(/\s+/).filter(Boolean);
    if (!terms.every(t => combinedBlob.includes(t))) {
      return { matched: false, score: 0, contextScore: 0 };
    }
    let score = 0;
    if (normLabel === normQuery || normKey === normQuery) score += 120;
    else if (normLabel.startsWith(normQuery) || normKey.startsWith(normQuery)) score += 85;
    else if (normLabel.includes(normQuery) || normKey.includes(normQuery)) score += 60;
    else if (aliasList.some(a => a === normQuery || a.includes(normQuery))) score += 48;
    else score += 25;

    if (preferredScopeKey && scopeKey === preferredScopeKey) score += 25;
    if (!isUsed) score += 12;
    return { matched: true, score, contextScore: 0 };
  }

  // Context score from selectedText & immediateContext (no active search query)
  const cleanSelected = normalizeSearchText(selectedText.replace(/[\[\](){}:._-]+/g, ' '));
  const normImm = normalizeSearchText(immediateContext.replace(/[\[\](){}._-]+/g, ' '));
  const normTail = normImm.slice(-40);
  let contextScore = 0;

  if (cleanSelected && cleanSelected.length >= 2) {
    if (normLabel === cleanSelected || normKey === cleanSelected || aliasList.includes(cleanSelected)) {
      contextScore += 140;
    } else if (
      normLabel.includes(cleanSelected) ||
      cleanSelected.includes(normLabel) ||
      aliasList.some(a => a.length >= 3 && (cleanSelected.includes(a) || a.includes(cleanSelected)))
    ) {
      contextScore += 95;
    } else {
      const selTokens = cleanSelected.split(/\s+/).filter(t => t.length >= 2);
      const targetTokens = new Set(`${normLabel} ${normKey} ${aliasList.join(' ')}`.split(/\s+/));
      const hits = selTokens.filter(t => targetTokens.has(t)).length;
      if (hits > 0) contextScore += Math.min(75, hits * 32);
    }
  }

  // Trailing cursor / table row context matching (useful when placeholder is generic like "[...]" or "/")
  const immPhrases = [normLabel, normKey, ...aliasList].filter(p => p.length >= 3);
  let bestTailHit = 0;
  for (const phrase of immPhrases) {
    if (normTail.includes(phrase)) {
      bestTailHit = Math.max(bestTailHit, phrase.length >= 6 ? 75 : 55);
    } else if (normImm.includes(phrase)) {
      bestTailHit = Math.max(bestTailHit, 32);
    }
  }
  contextScore += bestTailHit;

  if (contextScore > 0 && preferredScopeKey && scopeKey === preferredScopeKey) {
    contextScore += 35;
  }

  return {
    matched: true,
    score: contextScore,
    contextScore
  };
}

function escapePlainFooterText(text: string): string {
  return (text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Ensures any legacy flat Tiptap document JSON (`content: block[]`) is cleanly wrapped
 * in a default `docSection` node so older saved templates open seamlessly under `docSection+` schema.
 */
export function ensureDocSectionContent(
  contentJson: Record<string, any> | undefined,
  pageSetup?: Partial<ContractPageSetup>
): Record<string, any> {
  const mt = Number(pageSetup?.marginTopMm) || 20;
  const mb = Number(pageSetup?.marginBottomMm) || 20;
  const ml = Number(pageSetup?.marginLeftMm) || 20;
  const mr = Number(pageSetup?.marginRightMm) || 20;
  const footerText = (pageSetup?.footerText || '').trim();
  const footerDefaultHtml = footerText
    ? `<p style="margin:0;text-align:center;">${escapePlainFooterText(footerText)}</p>`
    : '';

  const defaultSectionAttrs = {
    orientation: 'portrait',
    widthMm: 210,
    heightMm: 297,
    marginTopMm: mt,
    marginBottomMm: mb,
    marginLeftMm: ml,
    marginRightMm: mr,
    headerMm: Math.min(12.7, Math.max(4, mt - 4)),
    footerMm: Math.min(12.7, Math.max(4, mb - 4)),
    breakType: 'nextPage',
    differentFirstPage: false,
    pageNumberStart: null,
    headerDefaultHtml: '',
    headerFirstHtml: '',
    footerDefaultHtml,
    footerFirstHtml: ''
  };

  if (!contentJson || typeof contentJson !== 'object' || !Array.isArray(contentJson.content) || contentJson.content.length === 0) {
    return {
      type: 'doc',
      content: [
        {
          type: 'docSection',
          attrs: defaultSectionAttrs,
          content: [{ type: 'paragraph' }]
        }
      ]
    };
  }

  const allAreSections = contentJson.content.every((node: any) => node && node.type === 'docSection');
  if (allAreSections) {
    return contentJson;
  }

  const wrappedSections: any[] = [];
  let looseBlocks: any[] = [];
  const flushLoose = () => {
    if (looseBlocks.length === 0) return;
    wrappedSections.push({
      type: 'docSection',
      attrs: defaultSectionAttrs,
      content: looseBlocks
    });
    looseBlocks = [];
  };

  for (const node of contentJson.content) {
    if (node && node.type === 'docSection') {
      flushLoose();
      wrappedSections.push(node);
    } else if (node) {
      looseBlocks.push(node);
    }
  }
  flushLoose();

  return {
    type: 'doc',
    content: wrappedSections.length > 0 ? wrappedSections : [{ type: 'docSection', attrs: defaultSectionAttrs, content: [{ type: 'paragraph' }] }]
  };
}

export interface ContractNumericContext {
  manualValues: Record<string, string>;
  numericVars: Record<string, number>;
  formulaValues: Record<string, number | null>;
}

/**
 * Builds computed numeric variables and dependency-sorted formula values for a contract
 * template given optional user-entered field values (falling back to field defaults).
 */
export function computeContractNumericContext(
  fields: ContractFieldDef[],
  autoFields: ContractAutoFieldDef[],
  rawFieldValues?: Record<string, string>,
  documentDateIso?: string
): ContractNumericContext {
  const manualValues: Record<string, string> = {};
  const numericVars: Record<string, number> = {};
  const fallbackToday = new Date().toISOString().slice(0, 10);
  const dateRef = documentDateIso || fallbackToday;

  for (const f of fields) {
    const provided = rawFieldValues && rawFieldValues[f.key] !== undefined ? String(rawFieldValues[f.key]) : undefined;
    const raw = provided !== undefined
      ? provided
      : (f.type === 'date' && f.defaultToday ? dateRef : (f.defaultValue || ''));
    manualValues[f.key] = raw;
    if (f.type === 'number' || f.type === 'currency') {
      const clean = raw.replace(/[\s\u00A0.,](?=\d{3}(?:\D|$))/g, '').replace(',', '.');
      numericVars[f.key] = Number.isFinite(Number(clean)) && clean !== '' ? Number(clean) : 0;
    }
  }

  if (rawFieldValues) {
    for (const key of ['parent_document_number', 'parent_document_date']) {
      if (rawFieldValues[key] !== undefined) {
        manualValues[key] = String(rawFieldValues[key]);
      }
    }
  }

  const { numericVars: resolvedNumericVars, formulaValues } = evaluateFormulaMap(autoFields, numericVars);
  return { manualValues, numericVars: resolvedNumericVars, formulaValues };
}

export interface ResolveContractChipContext {
  numberingRule?: NumberingRule;
  documentNumber?: string;
  documentDateIso: string;
  refDate?: Date;
  masterSlots: ContractMasterSlot[];
  masterLists: MasterList[];
  recordsByListCode: Record<string, MasterRecord[]>;
  slotSelections?: Record<string, string>;
  fields: ContractFieldDef[];
  autoFields: ContractAutoFieldDef[];
  numericContext: ContractNumericContext;
  parentDocumentNumber?: string;
  parentDocumentDate?: string;
  parentNumberingRule?: NumberingRule;
  previewSeq?: number;
  allowSampleFallback?: boolean;
}

/**
 * Resolves dynamic {field_key} and {listCode.fieldKey} tokens embedded inside NumberingRule.pattern.
 */
export function resolveNumberingTokenValues(
  pattern: string | undefined | null,
  ctx: {
    masterSlots: ContractMasterSlot[];
    recordsByListCode: Record<string, MasterRecord[]>;
    slotSelections?: Record<string, string>;
    fields: ContractFieldDef[];
    fieldValues?: Record<string, string>;
    allowSampleFallback?: boolean;
  }
): { tokenValues: Record<string, string>; missingTokens: NumberingDynamicToken[] } {
  const tokens = extractNumberingDynamicTokens(pattern);
  const tokenValues: Record<string, string> = {};
  const missingTokens: NumberingDynamicToken[] = [];

  for (const tok of tokens) {
    let rawVal = '';
    if (tok.kind === 'master' && tok.listCode) {
      const slot = ctx.masterSlots.find(s => s.listCode.toLowerCase() === tok.listCode);
      const recs = slot ? (ctx.recordsByListCode[slot.listCode.toLowerCase()] || []) : [];
      const chosenId = slot && ctx.slotSelections ? ctx.slotSelections[slot.id] : undefined;
      const explicitRec = chosenId ? recs.find(r => r.id === chosenId) : null;
      const defaultRec = slot?.defaultRecordId ? recs.find(r => r.id === slot.defaultRecordId) : null;
      const rec = explicitRec || defaultRec || (ctx.allowSampleFallback ? recs[0] : null);
      rawVal = rec?.data?.[tok.fieldKey] || '';
    } else {
      const explicit = ctx.fieldValues?.[tok.fieldKey];
      const def = ctx.fields.find(f => f.key === tok.fieldKey);
      rawVal = explicit !== undefined ? String(explicit) : (def?.defaultValue || '');
    }

    const clean = sanitizeNumberingTokenValue(rawVal);
    if (clean) {
      tokenValues[tok.raw] = clean;
      tokenValues[tok.raw.toLowerCase()] = clean;
    } else if (ctx.allowSampleFallback) {
      const sample = tok.fieldKey.toUpperCase().slice(0, 10) || 'CODE';
      tokenValues[tok.raw] = sample;
      tokenValues[tok.raw.toLowerCase()] = sample;
    } else {
      missingTokens.push(tok);
    }
  }

  return { tokenValues, missingTokens };
}

/**
 * Shared pure resolver turning any mergeField chip into display/export prose text.
 * Used identically across ContractBuilder Preview, ContractFiller Live Preview, and .docx export.
 */
export function resolveContractChipValue(
  attrs: {
    source: MergeFieldSource;
    slotId?: string;
    fieldKey: string;
    label: string;
    textTransform?: TextTransformMode;
    dateFormat?: DateDisplayFormat;
  },
  ctx: ResolveContractChipContext
): { text: string; isMissing?: boolean } {
  const refNow = ctx.refDate || new Date();

  if (attrs.source === 'auto_number') {
    const explicit = (ctx.documentNumber || '').trim();
    if (explicit) return { text: applyTextTransform(explicit, attrs.textTransform) };
    const explicitParentNo = (
      ctx.parentDocumentNumber ||
      ctx.numericContext.manualValues['parent_document_number'] ||
      ''
    ).trim();
    const effectiveParentNo =
      explicitParentNo ||
      (ctx.allowSampleFallback
        ? (ctx.parentNumberingRule
            ? formatDocumentNumber(ctx.parentNumberingRule, undefined, refNow)
            : '001/2026/HD')
        : '');
    const { tokenValues, missingTokens } = resolveNumberingTokenValues(ctx.numberingRule?.pattern, {
      masterSlots: ctx.masterSlots,
      recordsByListCode: ctx.recordsByListCode,
      slotSelections: ctx.slotSelections,
      fields: ctx.fields,
      fieldValues: ctx.numericContext.manualValues,
      allowSampleFallback: ctx.allowSampleFallback
    });
    const formatted = formatDocumentNumber(ctx.numberingRule, ctx.previewSeq, refNow, {
      parentDocumentNumber: effectiveParentNo,
      tokenValues
    });
    const text = applyTextTransform(formatted, attrs.textTransform);
    if ((usesParentNumberToken(ctx.numberingRule?.pattern) && !effectiveParentNo) || missingTokens.length > 0) {
      return { text, isMissing: true };
    }
    return { text };
  }

  if (attrs.source === 'auto_date') {
    return { text: formatContractDate(ctx.documentDateIso, attrs.dateFormat) };
  }

  if (attrs.source === 'master') {
    const slot = ctx.masterSlots.find(s => s.id === attrs.slotId);
    const recs = slot ? (ctx.recordsByListCode[slot.listCode.toLowerCase()] || []) : [];
    const chosenId = slot && ctx.slotSelections ? ctx.slotSelections[slot.id] : undefined;
    const explicitRec = chosenId ? recs.find(r => r.id === chosenId) : null;
    const defaultRec = slot?.defaultRecordId ? recs.find(r => r.id === slot.defaultRecordId) : null;
    let sampleRec: MasterRecord | null = null;
    if (!explicitRec && !defaultRec && ctx.allowSampleFallback && slot) {
      const scopedRecs = recs.filter(r =>
        matchesSlotRoleScope(r, slot.listCode, slot.roleScope, ctx.recordsByListCode)
      );
      sampleRec = scopedRecs[0] || recs[0] || null;
    }
    const rec = explicitRec || defaultRec || sampleRec;
    const list = slot ? ctx.masterLists.find(l => l.code.toLowerCase() === slot.listCode.toLowerCase()) : undefined;
    const mField = list?.fields.find(f => f.key === attrs.fieldKey);
    const raw = rec?.data?.[attrs.fieldKey] || '';
    if (!raw) {
      if (rec && !ctx.allowSampleFallback && mField && !mField.required) {
        return { text: '', isMissing: false };
      }
      return { text: `[${attrs.label}]`, isMissing: true };
    }
    if (mField?.type === 'date') return { text: formatContractDate(raw, attrs.dateFormat) };
    if (mField?.type === 'currency' || mField?.type === 'number') {
      return { text: formatIsoNumber(raw) };
    }
    if (mField?.type === 'relation' && mField.targetListCode) {
      const targetRecs = ctx.recordsByListCode[mField.targetListCode.toLowerCase()] || [];
      const targetTitle = targetRecs.find(r => r.id === raw)?.title || raw;
      return { text: applyTextTransform(targetTitle, attrs.textTransform) };
    }
    return { text: applyTextTransform(raw, attrs.textTransform) };
  }

  if (attrs.source === 'field') {
    if (attrs.fieldKey === 'parent_document_number') {
      const explicitParentNo = (ctx.parentDocumentNumber || ctx.numericContext.manualValues['parent_document_number'] || '').trim();
      if (explicitParentNo) return { text: applyTextTransform(explicitParentNo, attrs.textTransform) };
      if (ctx.allowSampleFallback && ctx.parentNumberingRule) {
        return { text: formatDocumentNumber(ctx.parentNumberingRule, undefined, refNow) };
      }
      return { text: `[${attrs.label}]`, isMissing: true };
    }
    if (attrs.fieldKey === 'parent_document_date') {
      const explicitParentDate = (ctx.parentDocumentDate || ctx.numericContext.manualValues['parent_document_date'] || '').trim();
      if (explicitParentDate) return { text: formatContractDate(explicitParentDate, attrs.dateFormat) };
      if (ctx.allowSampleFallback) {
        return { text: formatContractDate(ctx.documentDateIso, attrs.dateFormat) };
      }
      return { text: `[${attrs.label}]`, isMissing: true };
    }
    const f = ctx.fields.find(x => x.key === attrs.fieldKey);
    const raw = ctx.numericContext.manualValues[attrs.fieldKey] || '';
    if (!raw) return { text: `[${attrs.label}]`, isMissing: true };
    if (f?.type === 'date') return { text: formatContractDate(raw, attrs.dateFormat) };
    if (f?.type === 'number' || f?.type === 'currency') return { text: formatIsoNumber(raw) };
    return { text: applyTextTransform(raw, attrs.textTransform) };
  }

  if (attrs.source === 'formula') {
    const val = ctx.numericContext.formulaValues[attrs.fieldKey];
    if (val === null || val === undefined) return { text: `[=${attrs.label}]`, isMissing: true };
    return { text: formatIsoNumber(String(Math.round(val))) };
  }

  if (attrs.source === 'currency_words') {
    const af = ctx.autoFields.find(a => a.key === attrs.fieldKey);
    const numVal = af?.sourceKey ? ctx.numericContext.numericVars[af.sourceKey] : undefined;
    if (numVal === undefined || !Number.isFinite(numVal)) {
      return { text: `[${attrs.label}]`, isMissing: true };
    }
    const words = numberToVietnameseWords(numVal);
    return { text: applyTextTransform(words, attrs.textTransform) };
  }

  return { text: `[${attrs.label}]`, isMissing: true };
}

/**
 * Orders Master Data slots top-to-bottom by earliest `mergeField` appearance in the document,
 * pinning child `relation` slots directly beneath their parent slot (cycle-safe; unmapped slots last).
 */
export function sortContractMasterSlots(
  slots: ContractMasterSlot[],
  chips: ExtractedMergeChip[],
  masterLists?: (Pick<MasterList, 'code'> & { fields?: MasterList['fields'] })[]
): ContractMasterSlot[] {
  if (slots.length <= 1) return [...slots];

  const origIndex = new Map<string, number>(slots.map((s, idx) => [s.id, idx]));
  const firstDocPos = new Map<string, number>();
  for (let i = 0; i < chips.length; i++) {
    const chip = chips[i];
    if (chip.source === 'master' && chip.slotId && !firstDocPos.has(chip.slotId)) {
      firstDocPos.set(chip.slotId, i);
    }
  }

  const getDocPos = (id: string) => firstDocPos.get(id) ?? Number.MAX_SAFE_INTEGER;
  const getOrigIdx = (id: string) => origIndex.get(id) ?? 0;

  const docSorted = [...slots].sort((a, b) => {
    const diff = getDocPos(a.id) - getDocPos(b.id);
    return diff !== 0 ? diff : getOrigIdx(a.id) - getOrigIdx(b.id);
  });

  if (!masterLists || masterLists.length === 0) return docSorted;

  const parentOf = new Map<string, string>();
  const childrenOf = new Map<string, ContractMasterSlot[]>();

  for (const slot of docSorted) {
    const rel = findSlotParentRelation(slot, docSorted, masterLists);
    if (!rel) continue;
    const parentId = rel.parentSlot.id;
    let createsCycle = false;
    let cur: string | undefined = parentId;
    const walkSeen = new Set<string>();
    while (cur) {
      if (cur === slot.id || walkSeen.has(cur)) {
        createsCycle = true;
        break;
      }
      walkSeen.add(cur);
      cur = parentOf.get(cur);
    }
    if (createsCycle) continue;
    parentOf.set(slot.id, parentId);
    const list = childrenOf.get(parentId) || [];
    list.push(slot);
    childrenOf.set(parentId, list);
  }

  const effCache = new Map<string, number>();
  const getEffectivePos = (id: string, seen = new Set<string>()): number => {
    if (effCache.has(id)) return effCache.get(id)!;
    let best = getDocPos(id);
    if (seen.has(id)) return best;
    const nextSeen = new Set(seen);
    nextSeen.add(id);
    for (const child of childrenOf.get(id) || []) {
      best = Math.min(best, getEffectivePos(child.id, nextSeen));
    }
    effCache.set(id, best);
    return best;
  };

  const compareSlots = (a: ContractMasterSlot, b: ContractMasterSlot) => {
    const effDiff = getEffectivePos(a.id) - getEffectivePos(b.id);
    if (effDiff !== 0) return effDiff;
    const docDiff = getDocPos(a.id) - getDocPos(b.id);
    if (docDiff !== 0) return docDiff;
    return getOrigIdx(a.id) - getOrigIdx(b.id);
  };

  const roots = docSorted.filter(s => !parentOf.has(s.id)).sort(compareSlots);
  for (const children of childrenOf.values()) {
    children.sort(compareSlots);
  }

  const result: ContractMasterSlot[] = [];
  const visited = new Set<string>();
  const emit = (node: ContractMasterSlot) => {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    result.push(node);
    for (const child of childrenOf.get(node.id) || []) {
      emit(child);
    }
  };
  for (const root of roots) emit(root);
  for (const slot of docSorted) emit(slot);

  return result;
}

/**
 * Derives the subset of Master Data slots and manual local Fields actively referenced by
 * `mergeField` chips in `template.contentJson` (transitively including numeric fields used inside
 * active Formulas / Amount-in-Words chips, and excluding deleted Master Lists).
 */
export function getActiveContractInputs(
  template: Pick<ContractTemplate, 'contentJson' | 'masterSlots' | 'fields' | 'autoFields' | 'parentTemplateId'> & {
    numberingRule?: NumberingRule;
  },
  masterLists?: (Pick<MasterList, 'code'> & { fields?: MasterList['fields'] })[]
): {
  activeMasterSlots: ContractMasterSlot[];
  activeFields: ContractFieldDef[];
  usedSlotIds: Set<string>;
  usedFieldKeys: Set<string>;
} {
  const chips = extractMergeChipsFromDoc(template.contentJson);
  const usedSlotIds = new Set<string>();
  const usedFieldKeys = new Set<string>();
  const activeAutoKeys = new Set<string>();

  for (const tok of extractNumberingDynamicTokens(template.numberingRule?.pattern)) {
    if (tok.kind === 'master' && tok.listCode) {
      for (const slot of template.masterSlots || []) {
        if (slot.listCode.toLowerCase() === tok.listCode) {
          usedSlotIds.add(slot.id);
        }
      }
    } else if (tok.kind === 'field') {
      usedFieldKeys.add(tok.fieldKey);
    }
  }

  for (const chip of chips) {
    if (chip.source === 'master' && chip.slotId) {
      usedSlotIds.add(chip.slotId);
    } else if (chip.source === 'field' && chip.fieldKey) {
      usedFieldKeys.add(chip.fieldKey);
    } else if ((chip.source === 'formula' || chip.source === 'currency_words') && chip.fieldKey) {
      activeAutoKeys.add(chip.fieldKey);
    }
  }

  // Transitively include manual numeric fields (and nested auto formulas) backing active auto chips
  const autoByKey = new Map((template.autoFields || []).map(a => [a.key, a]));
  const queue = Array.from(activeAutoKeys);
  const visitedAuto = new Set<string>(queue);
  while (queue.length > 0) {
    const curKey = queue.shift()!;
    const af = autoByKey.get(curKey);
    if (!af) continue;
    if (af.sourceKey) {
      usedFieldKeys.add(af.sourceKey);
      if (autoByKey.has(af.sourceKey) && !visitedAuto.has(af.sourceKey)) {
        visitedAuto.add(af.sourceKey);
        queue.push(af.sourceKey);
      }
    }
    if (af.expression) {
      const tokens = af.expression.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) || [];
      for (const tok of tokens) {
        usedFieldKeys.add(tok);
        if (autoByKey.has(tok) && !visitedAuto.has(tok)) {
          visitedAuto.add(tok);
          queue.push(tok);
        }
      }
    }
  }

  const activeListCodes = masterLists ? new Set(masterLists.map(l => l.code.toLowerCase())) : null;
  const filteredActiveSlots = (template.masterSlots || []).filter(slot => {
    if (!usedSlotIds.has(slot.id)) return false;
    if (activeListCodes && !activeListCodes.has(slot.listCode.toLowerCase())) return false;
    return true;
  });
  const activeMasterSlots = sortContractMasterSlots(filteredActiveSlots, chips, masterLists);

  const activeFields = (template.fields || []).filter(f => {
    if (
      template.parentTemplateId &&
      (f.key === 'parent_document_number' || f.key === 'parent_document_date')
    ) {
      return false;
    }
    return usedFieldKeys.has(f.key);
  });

  return { activeMasterSlots, activeFields, usedSlotIds, usedFieldKeys };
}

/**
 * Validates required active Master Data slots and local Fields before issuing a contract.
 */
export function validateRequiredContractInputs(
  template: Pick<ContractTemplate, 'contentJson' | 'masterSlots' | 'fields' | 'autoFields' | 'parentTemplateId'> & {
    numberingRule?: NumberingRule;
  },
  slotSelections: Record<string, string>,
  fieldValues: Record<string, string>,
  options?: {
    requireParentContract?: boolean;
    hasParentSelection?: boolean;
    masterLists?: (Pick<MasterList, 'code'> & { fields?: MasterList['fields'] })[];
  }
): {
  valid: boolean;
  missingSlotIds: string[];
  missingFieldKeys: string[];
  invalidFieldKeys: string[];
  missingParent: boolean;
} {
  const { activeMasterSlots, activeFields } = getActiveContractInputs(template, options?.masterLists);

  const missingSlotIds: string[] = [];
  for (const slot of activeMasterSlots) {
    const selected = (slotSelections[slot.id] || slot.defaultRecordId || '').trim();
    if (!selected) missingSlotIds.push(slot.id);
  }

  const missingFieldKeys: string[] = [];
  const invalidFieldKeys: string[] = [];
  for (const f of activeFields) {
    const raw = fieldValues[f.key] !== undefined ? String(fieldValues[f.key]) : (f.defaultValue || '');
    if (f.type === 'phone' && raw.trim() && !isValidPhoneNumber(raw)) {
      invalidFieldKeys.push(f.key);
    }
    if (!f.required) continue;
    if (f.type === 'date' && f.defaultToday && !raw.trim()) continue;
    if (!raw.trim()) missingFieldKeys.push(f.key);
  }

  const missingParent = Boolean(
    options?.requireParentContract && template.parentTemplateId && !options?.hasParentSelection
  );

  return {
    valid: missingSlotIds.length === 0 && missingFieldKeys.length === 0 && invalidFieldKeys.length === 0 && !missingParent,
    missingSlotIds,
    missingFieldKeys,
    invalidFieldKeys,
    missingParent
  };
}

/**
 * Groups contract records into a strict 2-level Parent -> Child tree sorted newest-updated first.
 */
export function buildContractRecordTree<
  T extends { id: string; parentRecordId?: string | null; updatedAt?: string | null; createdAt?: string | null }
>(items: T[]): Array<{ parent: T; children: T[] }> {
  const byId = new Map(items.map(r => [r.id, r]));
  const childrenByParent = new Map<string, T[]>();
  const roots: T[] = [];

  for (const item of items) {
    const pid = item.parentRecordId || null;
    if (pid && pid !== item.id && byId.has(pid)) {
      const list = childrenByParent.get(pid) || [];
      list.push(item);
      childrenByParent.set(pid, list);
    } else {
      roots.push(item);
    }
  }

  const sortTimeDesc = (a: T, b: T) => {
    const ta = new Date(a.updatedAt || a.createdAt || 0).getTime();
    const tb = new Date(b.updatedAt || b.createdAt || 0).getTime();
    return tb - ta;
  };

  roots.sort(sortTimeDesc);
  return roots.map(parent => ({
    parent,
    children: (childrenByParent.get(parent.id) || []).sort(sortTimeDesc)
  }));
}

const LEGACY_INTERNAL_LIST_CODES = new Set(['companies', 'signatories']);

/**
 * Determines whether a MasterRecord represents an internal Party A entity/person
 * solely from organization `org_type === 'Internal'` or a linked `people.organization`.
 */
export function isRecordInternal(
  record: MasterRecord,
  listCode: string,
  recordsByListCode: Record<string, MasterRecord[]>
): boolean {
  const code = (listCode || '').toLowerCase();
  if (LEGACY_INTERNAL_LIST_CODES.has(code)) return true;
  if (code === 'organizations') {
    return (record.data?.org_type || '').trim().toLowerCase() === 'internal';
  }
  if (code === 'people') {
    const orgId = (record.data?.organization || '').trim();
    if (!orgId) return false;
    const orgs = recordsByListCode['organizations'] || [];
    const orgRec = orgs.find(r => r.id === orgId);
    return (orgRec?.data?.org_type || '').trim().toLowerCase() === 'internal';
  }
  return false;
}

/**
 * Checks whether a MasterRecord satisfies a slot's `roleScope` ('all' | 'internal' | 'external').
 */
export function matchesSlotRoleScope(
  record: MasterRecord,
  listCode: string,
  roleScope: ContractSlotRoleScope | undefined,
  recordsByListCode: Record<string, MasterRecord[]>
): boolean {
  if (!roleScope || roleScope === 'all') return true;
  const internal = isRecordInternal(record, listCode, recordsByListCode);
  return roleScope === 'internal' ? internal : !internal;
}

/**
 * Extracts a human-readable counterparty display title from external Master Data slots
 * (excluding internal `org_type === 'Internal'` entities/people and legacy `companies` / `signatories`),
 * falling back to counterparty manual fields (e.g. individual NDAs using `name` / `person_name`).
 */
export function extractCounterpartyName(
  masterSlots: ContractMasterSlot[],
  slotSelections: Record<string, string>,
  recordsByListCode: Record<string, MasterRecord[]>,
  fields?: ContractFieldDef[],
  fieldValues?: Record<string, string>
): string {
  const candidateSlots = masterSlots.filter(
    s => s.roleScope !== 'internal' && !LEGACY_INTERNAL_LIST_CODES.has(s.listCode.toLowerCase())
  );
  const orgSlots = candidateSlots.filter(s => {
    const c = s.listCode.toLowerCase();
    return c === 'organizations' || c === 'partners';
  });
  const peopleSlots = candidateSlots.filter(s => s.listCode.toLowerCase() === 'people');
  const otherSlots = candidateSlots.filter(s => {
    const c = s.listCode.toLowerCase();
    return c !== 'organizations' && c !== 'partners' && c !== 'people';
  });
  const ordered = [...orgSlots, ...peopleSlots, ...otherSlots];
  for (const slot of ordered) {
    const recs = recordsByListCode[slot.listCode.toLowerCase()] || [];
    const chosenId = (slotSelections[slot.id] || slot.defaultRecordId || '').trim();
    const rec = recs.find(r => r.id === chosenId);
    if (rec?.title && !isRecordInternal(rec, slot.listCode, recordsByListCode)) {
      return rec.title;
    }
  }

  if (fields && fields.length > 0 && fieldValues) {
    let bestRank = 99;
    let bestVal = '';
    for (const f of fields) {
      if (f.type !== 'text' && f.type !== 'textarea') continue;
      const val = String(fieldValues[f.key] ?? '').trim();
      if (!val) continue;
      const keyNorm = f.key.toLowerCase();
      const labelNorm = normalizeSearchText(f.label || '');
      if (
        /^(a_|party_a|ben_a|company_|signator|en_signator|parent_|expiry_)/.test(keyNorm) ||
        /\b(party a|ben a|notices|notice|thong bao)\b/.test(labelNorm) ||
        /(^|_)(id|tax|mst|cccd|cmnd|phone|tel|sdt|email|address|dia_chi|date|ngay|position|chuc_vu|issued|noi_cap|ma|code)($|_)/.test(keyNorm)
      ) {
        continue;
      }
      let rank = 99;
      if (
        /(counterparty|partner|party_b|ben_b|customer|vendor|supplier|khach_hang|doi_tac)/.test(keyNorm) ||
        /\b(counterparty|partner|party b|ben b|customer|vendor|supplier|khach hang|doi tac)\b/.test(labelNorm)
      ) {
        rank = 1;
      } else if (
        /^(person_name|individual_name|full_name|ho_ten|ho_va_ten|ten_ca_nhan|name)$/.test(keyNorm) ||
        /^(name|full name|person name|individual name|ho ten|ho va ten|ten ca nhan)$/.test(labelNorm)
      ) {
        rank = 2;
      } else if (/(name|ho_ten|ten)/.test(keyNorm) || /\b(name|ho ten|ten)\b/.test(labelNorm)) {
        rank = 3;
      }
      if (rank < bestRank) {
        bestRank = rank;
        bestVal = val;
        if (rank === 1) break;
      }
    }
    if (bestVal) return bestVal;
  }

  return '';
}

/**
 * Finds the parent Master Data slot in `activeMasterSlots` referenced via `slot.parentSlotId`
 * (when explicitly configured) or an implicit same-scope `relation` field fallback.
 */
export function findSlotParentRelation(
  slot: ContractMasterSlot,
  activeMasterSlots: ContractMasterSlot[],
  masterLists: (Pick<MasterList, 'code'> & { fields?: MasterList['fields'] })[]
): { parentSlot: ContractMasterSlot; relationFieldKey: string } | null {
  if (slot.parentSlotId === null) return null;
  const list = masterLists.find(l => l.code.toLowerCase() === slot.listCode.toLowerCase());
  if (!list) return null;
  const relationFields = (list.fields || []).filter(f => f.type === 'relation' && f.targetListCode);
  if (relationFields.length === 0) return null;

  if (slot.parentSlotId) {
    const explicitParent = activeMasterSlots.find(
      s => s.id === slot.parentSlotId && s.id !== slot.id
    );
    if (explicitParent) {
      const matchedField = relationFields.find(
        f => f.targetListCode!.toLowerCase() === explicitParent.listCode.toLowerCase()
      );
      if (matchedField) {
        return { parentSlot: explicitParent, relationFieldKey: matchedField.key };
      }
    }
    return null;
  }

  for (const field of relationFields) {
    const targetCode = field.targetListCode!.toLowerCase();
    const candidates = activeMasterSlots.filter(
      s => s.id !== slot.id && s.listCode.toLowerCase() === targetCode
    );
    if (candidates.length === 0) continue;
    if (slot.roleScope && slot.roleScope !== 'all') {
      const exactScope = candidates.find(s => s.roleScope === slot.roleScope);
      if (exactScope) return { parentSlot: exactScope, relationFieldKey: field.key };
      const allScope = candidates.find(s => !s.roleScope || s.roleScope === 'all');
      if (allScope) return { parentSlot: allScope, relationFieldKey: field.key };
      continue;
    }
    if (candidates.length === 1) {
      return { parentSlot: candidates[0], relationFieldKey: field.key };
    }
  }
  return null;
}

/**
 * Filters a slot's candidate MasterRecords by its `roleScope` and parent slot's current selection when linked via a `relation` field.
 */
export function filterSlotRecordsByRelation(
  slot: ContractMasterSlot,
  activeMasterSlots: ContractMasterSlot[],
  slotSelections: Record<string, string>,
  masterLists: MasterList[],
  recordsByListCode: Record<string, MasterRecord[]>
): {
  records: MasterRecord[];
  parentSlot: ContractMasterSlot | null;
  relationFieldKey: string | null;
  parentSelectedId: string;
} {
  const allSlotRecs = (recordsByListCode[slot.listCode.toLowerCase()] || []).filter(r =>
    matchesSlotRoleScope(r, slot.listCode, slot.roleScope, recordsByListCode)
  );
  const rel = findSlotParentRelation(slot, activeMasterSlots, masterLists);
  if (!rel) {
    return { records: allSlotRecs, parentSlot: null, relationFieldKey: null, parentSelectedId: '' };
  }
  const parentSelectedId = (slotSelections[rel.parentSlot.id] || rel.parentSlot.defaultRecordId || '').trim();
  if (!parentSelectedId) {
    return {
      records: [],
      parentSlot: rel.parentSlot,
      relationFieldKey: rel.relationFieldKey,
      parentSelectedId: ''
    };
  }
  return {
    records: allSlotRecs.filter(r => (r.data?.[rel.relationFieldKey] || '').trim() === parentSelectedId),
    parentSlot: rel.parentSlot,
    relationFieldKey: rel.relationFieldKey,
    parentSelectedId
  };
}

/**
 * Formats a MasterRecord dropdown option label, appending `position` when available as a non-title field.
 */
export function formatSlotRecordOptionLabel(
  record: MasterRecord,
  list: MasterList | null | undefined
): string {
  const hasPositionField = Boolean(list?.fields?.some(f => f.key === 'position' && !f.isTitleField));
  const pos = hasPositionField ? (record.data?.position || '').trim() : '';
  return pos ? `${record.title} — ${pos}` : record.title;
}

/**
 * Updates `changedSlotId` selection and cascades updates (auto-select sole match or clear stale choice) to dependent relation slots.
 */
export function cascadeDependentSlotSelections(
  changedSlotId: string,
  newRecordId: string,
  activeMasterSlots: ContractMasterSlot[],
  currentSelections: Record<string, string>,
  masterLists: MasterList[],
  recordsByListCode: Record<string, MasterRecord[]>
): Record<string, string> {
  const next: Record<string, string> = { ...currentSelections, [changedSlotId]: newRecordId };
  for (const slot of activeMasterSlots) {
    if (slot.id === changedSlotId) continue;
    const rel = findSlotParentRelation(slot, activeMasterSlots, masterLists);
    if (!rel || rel.parentSlot.id !== changedSlotId) continue;
    if (!newRecordId) {
      next[slot.id] = '';
      continue;
    }
    const allSlotRecs = recordsByListCode[slot.listCode.toLowerCase()] || [];
    const matching = allSlotRecs.filter(
      r =>
        (r.data?.[rel.relationFieldKey] || '').trim() === newRecordId &&
        matchesSlotRoleScope(r, slot.listCode, slot.roleScope, recordsByListCode)
    );
    const curVal = (next[slot.id] || '').trim();
    if (curVal && matching.some(r => r.id === curVal)) continue;
    next[slot.id] = matching.length === 1 ? matching[0].id : '';
  }
  return next;
}

/**
 * Resolves all mergeField chips inside a document into a frozen `{ chipId -> text }` map
 * for immutable Issued snapshot storage.
 */
export function buildResolvedChipValuesMap(
  contentJson: Record<string, any> | undefined,
  resolveChip: (attrs: {
    chipId: string;
    source: MergeFieldSource;
    slotId?: string;
    fieldKey: string;
    label: string;
    textTransform?: TextTransformMode;
    dateFormat?: DateDisplayFormat;
  }) => { text: string; isMissing?: boolean }
): Record<string, string> {
  const map: Record<string, string> = {};
  if (!contentJson || typeof contentJson !== 'object') return map;

  const walk = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'mergeField' && node.attrs) {
      const chipId = String(node.attrs.chipId || '');
      if (chipId) {
        const res = resolveChip({
          chipId,
          source: (node.attrs.source || 'field') as MergeFieldSource,
          slotId: node.attrs.slotId ? String(node.attrs.slotId) : undefined,
          fieldKey: String(node.attrs.fieldKey || ''),
          label: String(node.attrs.label || node.attrs.fieldKey || ''),
          textTransform: node.attrs.textTransform || 'normal',
          dateFormat: node.attrs.dateFormat || 'dd/mm/yyyy'
        });
        map[chipId] = res.text;
      }
      return;
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) walk(child);
    }
  };

  walk(contentJson);
  return map;
}

export interface SanitizedDocxTextStyleAttrs {
  fontSize: string | null;
  fontFamily: string | null;
  color: string | null;
  backgroundColor: null;
}

/**
 * Extracts sanitized Word run typography (`fontSize`, `fontFamily`, and non-highlighted `color`)
 * from ProseMirror or JSON mark arrays, always stripping placeholder `backgroundColor` highlights
 * and highlighted placeholder text colors.
 */
export function extractSanitizedDocxTextStyle(
  marksLists: Array<Array<{ type?: string | { name?: string }; attrs?: Record<string, any> }> | readonly any[] | undefined | null>
): SanitizedDocxTextStyleAttrs | null {
  let fontSize: string | null = null;
  let fontFamily: string | null = null;
  let color: string | null = null;

  for (const list of marksLists) {
    if (!list) continue;
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (!m) continue;
      const typeName = typeof m.type === 'string' ? m.type : m.type?.name;
      if (typeName !== 'docxTextStyle' || !m.attrs) continue;
      const rawSize = typeof m.attrs.fontSize === 'string' ? m.attrs.fontSize.trim() : '';
      const rawFamily = typeof m.attrs.fontFamily === 'string' ? m.attrs.fontFamily.trim() : '';
      const rawColor = typeof m.attrs.color === 'string' ? m.attrs.color.trim() : '';
      const hasHighlight = Boolean(
        typeof m.attrs.backgroundColor === 'string' && m.attrs.backgroundColor.trim()
      );
      if (!fontSize && rawSize) fontSize = rawSize;
      if (!fontFamily && rawFamily) fontFamily = rawFamily;
      if (!color && !hasHighlight && rawColor) color = rawColor;
    }
  }

  if (!fontSize && !fontFamily && !color) return null;
  return { fontSize, fontFamily, color, backgroundColor: null };
}

/**
 * Formats normalized standardized footer label `<templateId> · v<version>` without duplicating leading `v`.
 */
export function formatStandardFooterCode(templateId: string, version?: string): string {
  const cleanId = String(templateId || '').trim();
  const rawVer = String(version || '').trim();
  const cleanVer = rawVer ? (rawVer.toLowerCase().startsWith('v') ? `v${rawVer.slice(1)}` : `v${rawVer}`) : '';
  return [cleanId, cleanVer].filter(Boolean).join(' · ');
}

export type MasterChipRolePreset = 'company' | 'partner' | 'individual' | 'all';

/**
 * Infers the semantic role preset (`company` | `partner` | `individual` | `all`)
 * for an `organizations` or `people` ContractMasterSlot.
 */
export function getSlotRolePreset(
  slot: ContractMasterSlot,
  allSlots: ContractMasterSlot[]
): MasterChipRolePreset {
  const code = (slot.listCode || '').toLowerCase();
  if (code === 'organizations') {
    if (slot.roleScope === 'internal') return 'company';
    if (slot.roleScope === 'external') return 'partner';
    return 'all';
  }
  if (code === 'people') {
    if (slot.parentSlotId) {
      const parent = allSlots.find(s => s.id === slot.parentSlotId);
      if (parent?.roleScope === 'internal') return 'company';
      if (parent?.roleScope === 'external') return 'partner';
    }
    if (slot.roleScope === 'internal') return 'company';
    if (slot.roleScope === 'external') {
      if (slot.parentSlotId === null) {
        const hasExternalOrgSlot = allSlots.some(
          s => s.listCode.toLowerCase() === 'organizations' && s.roleScope === 'external'
        );
        if (hasExternalOrgSlot) return 'individual';
        const normLabel = normalizeSearchText(slot.label || '');
        return /\b(partner|doi tac|signatory|rep|dai dien)\b/.test(normLabel) ? 'partner' : 'individual';
      }
      return 'partner';
    }
    return 'all';
  }
  return 'all';
}

/**
 * Partitions external `People` records for a detached `Individual` slot,
 * placing org-less individuals first while preserving relative order in each group.
 */
export function sortPeopleForIndividualSlot(records: MasterRecord[]): {
  independent: MasterRecord[];
  externalOrg: MasterRecord[];
  ordered: MasterRecord[];
} {
  const independent: MasterRecord[] = [];
  const externalOrg: MasterRecord[] = [];
  for (const r of records) {
    if (!(r.data?.organization || '').trim()) {
      independent.push(r);
    } else {
      externalOrg.push(r);
    }
  }
  return {
    independent,
    externalOrg,
    ordered: [...independent, ...externalOrg]
  };
}

export interface NavigatorChipItem {
  chip: ExtractedMergeChip;
  navKey: string;
  selector: string;
  highlightKey: string;
  fieldLabel: string;
  fullLabel: string;
}

export type NavigatorRun =
  | { kind: 'standalone'; item: NavigatorChipItem }
  | {
      kind: 'slot_group';
      runKey: string;
      slotId: string;
      groupLabel: string;
      items: NavigatorChipItem[];
    };

/**
 * Groups placed contract chips into contiguous Master Slot runs preserving exact top-to-bottom document order.
 */
export function groupChipsIntoNavigatorRuns(
  usedChips: ExtractedMergeChip[],
  masterSlots: ContractMasterSlot[],
  masterLists: MasterList[],
  fields: ContractFieldDef[],
  autoFields: ContractAutoFieldDef[]
): NavigatorRun[] {
  const runs: NavigatorRun[] = [];
  const escapeCss = (val: string) =>
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(val)
      : val.replace(/["\\]/g, '\\$&');

  usedChips.forEach((chip, idx) => {
    const fallbackMatchKey = `${chip.source}:${chip.slotId || ''}:${chip.fieldKey}`;
    const navKey = chip.chipId ? `chip:${chip.chipId}` : `chip_idx:${idx}:${fallbackMatchKey}`;
    const selector = chip.chipId
      ? `[data-chip-id="${escapeCss(chip.chipId)}"]`
      : `[data-field-key="${escapeCss(fallbackMatchKey)}"]`;
    const highlightKey = chip.chipId ? `chip:${chip.chipId}` : fallbackMatchKey;

    if (chip.source === 'master') {
      const slot = masterSlots.find(s => s.id === chip.slotId);
      const list = slot
        ? masterLists.find(l => l.code.toLowerCase() === slot.listCode.toLowerCase())
        : undefined;
      const mField = list?.fields.find(f => f.key === chip.fieldKey);
      const rawChipLabel = chip.label || chip.fieldKey;
      const groupLabel =
        slot?.label ||
        (rawChipLabel.includes('·') ? rawChipLabel.split('·')[0].trim() : list?.name || 'Master Data');
      const fieldLabel =
        mField?.label ||
        (rawChipLabel.includes('·')
          ? rawChipLabel.split('·').slice(1).join('·').trim()
          : rawChipLabel);
      const item: NavigatorChipItem = {
        chip,
        navKey,
        selector,
        highlightKey,
        fieldLabel,
        fullLabel: `${groupLabel} · ${fieldLabel}`
      };
      const slotGroupId = chip.slotId || groupLabel;
      const prevRun = runs[runs.length - 1];
      if (prevRun && prevRun.kind === 'slot_group' && prevRun.slotId === slotGroupId) {
        prevRun.items.push(item);
      } else {
        runs.push({
          kind: 'slot_group',
          runKey: `run_${idx}_${slotGroupId}`,
          slotId: slotGroupId,
          groupLabel,
          items: [item]
        });
      }
    } else {
      const liveLabel =
        chip.source === 'field'
          ? fields.find(f => f.key === chip.fieldKey)?.label
          : autoFields.find(a => a.key === chip.fieldKey)?.label;
      const fieldLabel = liveLabel || chip.label || chip.fieldKey;
      runs.push({
        kind: 'standalone',
        item: {
          chip,
          navKey,
          selector,
          highlightKey,
          fieldLabel,
          fullLabel: fieldLabel
        }
      });
    }
  });

  return runs;
}

/**
 * Strips empty entries from ContractPreviewData so empty drafts normalize deterministically to `{}`.
 */
export function normalizeContractPreviewData(raw?: ContractPreviewData | null): ContractPreviewData {
  if (!raw || typeof raw !== 'object') return {};
  const out: ContractPreviewData = {};
  const docNum = typeof raw.documentNumber === 'string' ? raw.documentNumber.trim() : '';
  if (docNum) out.documentNumber = docNum;
  if (raw.manualDocumentNumber === true) out.manualDocumentNumber = true;
  const docDate = typeof raw.documentDate === 'string' ? raw.documentDate.trim() : '';
  if (docDate) out.documentDate = docDate;

  if (raw.slotSelections && typeof raw.slotSelections === 'object') {
    const cleanSlots: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw.slotSelections)) {
      const val = typeof v === 'string' ? v.trim() : '';
      if (k && val) cleanSlots[k] = val;
    }
    if (Object.keys(cleanSlots).length > 0) out.slotSelections = cleanSlots;
  }

  if (raw.fieldValues && typeof raw.fieldValues === 'object') {
    const cleanFields: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw.fieldValues)) {
      const val = v !== undefined && v !== null ? String(v) : '';
      if (k && val !== '') cleanFields[k] = val;
    }
    if (Object.keys(cleanFields).length > 0) out.fieldValues = cleanFields;
  }

  return out;
}

/**
 * Returns true if ContractPreviewData holds at least one non-empty user test-fill entry.
 */
export function hasContractPreviewData(data?: ContractPreviewData | null): boolean {
  const norm = normalizeContractPreviewData(data);
  return Boolean(
    norm.documentNumber ||
      norm.manualDocumentNumber ||
      norm.documentDate ||
      (norm.slotSelections && Object.keys(norm.slotSelections).length > 0) ||
      (norm.fieldValues && Object.keys(norm.fieldValues).length > 0)
  );
}

/**
 * Canonical structural equality check for two ContractPreviewData payloads.
 */
export function areContractPreviewDataEqual(
  a?: ContractPreviewData | null,
  b?: ContractPreviewData | null
): boolean {
  const na = normalizeContractPreviewData(a);
  const nb = normalizeContractPreviewData(b);
  if ((na.documentNumber || '') !== (nb.documentNumber || '')) return false;
  if (Boolean(na.manualDocumentNumber) !== Boolean(nb.manualDocumentNumber)) return false;
  if ((na.documentDate || '') !== (nb.documentDate || '')) return false;

  const sameMap = (m1?: Record<string, string>, m2?: Record<string, string>) => {
    const k1 = Object.keys(m1 || {});
    const k2 = Object.keys(m2 || {});
    if (k1.length !== k2.length) return false;
    return k1.every(k => (m1?.[k] ?? '') === (m2?.[k] ?? ''));
  };

  return sameMap(na.slotSelections, nb.slotSelections) && sameMap(na.fieldValues, nb.fieldValues);
}
