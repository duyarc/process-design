import type { MasterFieldDef, MasterList, MasterRecord } from '../types';
import { formatIsoNumber, isValidPhoneNumber } from './formUtils';
import { formatDateBySetting, type SystemDateFormat } from './dateFormatUtils';

/**
 * Converts a label (including Vietnamese diacritics) into a clean snake_case ASCII slug.
 */
export function slugifyMasterKey(input: string): string {
  return (input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');
}

/**
 * Returns the primary title field definition for a MasterList, falling back to the first field.
 */
export function getTitleFieldDef(fields: MasterFieldDef[]): MasterFieldDef | undefined {
  if (!Array.isArray(fields) || fields.length === 0) return undefined;
  return fields.find(f => f.isTitleField) || fields[0];
}

/**
 * Derives a record's display title from its data using the list's title field.
 */
export function extractRecordTitle(fields: MasterFieldDef[], data: Record<string, string>): string {
  const titleField = getTitleFieldDef(fields);
  if (!titleField) return 'Untitled';
  const val = data?.[titleField.key];
  const trimmed = typeof val === 'string' ? val.trim() : String(val ?? '').trim();
  return trimmed || 'Untitled';
}

/**
 * Selects up to maxCols fields for table display, placing the title field first.
 */
export function getVisibleTableFields(fields: MasterFieldDef[], maxCols = 4): MasterFieldDef[] {
  if (!Array.isArray(fields) || fields.length === 0) return [];
  const titleField = getTitleFieldDef(fields);
  const rest = fields.filter(f => f.id !== titleField?.id);
  const explicitlyShown = rest.filter(f => f.showInTable);
  const picked = explicitlyShown.length > 0 ? explicitlyShown : rest;
  const result: MasterFieldDef[] = [];
  if (titleField) result.push(titleField);
  for (const f of picked) {
    if (result.length >= maxCols) break;
    result.push(f);
  }
  return result;
}

/**
 * Formats a MasterRecord field value for clean table/display rendering.
 */
export function formatMasterFieldValue(
  field: MasterFieldDef,
  rawValue: string | undefined,
  relationTitleMap?: Record<string, string>,
  dateFormat?: SystemDateFormat
): string {
  if (rawValue === undefined || rawValue === null) return '—';
  const trimmed = String(rawValue).trim();
  if (!trimmed) return '—';

  if (field.type === 'currency' || field.type === 'number') {
    const cleanNum = trimmed.replace(/[\s\u00A0]/g, '');
    return formatIsoNumber(cleanNum) || trimmed;
  }

  if (field.type === 'date') {
    return formatDateBySetting(trimmed, dateFormat) || trimmed;
  }

  if (field.type === 'relation') {
    return relationTitleMap?.[trimmed] || trimmed;
  }

  return trimmed;
}

/**
 * Validates MasterList schema inputs before saving. Returns an error message or null if valid.
 */
export function validateMasterListSchema(
  name: string,
  code: string,
  fields: MasterFieldDef[]
): string | null {
  if (!name.trim()) return 'List name is required.';
  if (!code.trim()) return 'List code is required.';
  if (!/^[a-z0-9_]+$/.test(code.trim())) {
    return 'List code must contain only lowercase letters, numbers, and underscores.';
  }
  if (!Array.isArray(fields) || fields.length === 0) {
    return 'At least one field is required.';
  }
  const seenKeys = new Set<string>();
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    if (!f.label.trim()) return `Field #${i + 1} requires a label.`;
    if (!f.key.trim()) return `Field "${f.label}" requires a key.`;
    if (!/^[a-z0-9_]+$/.test(f.key.trim())) {
      return `Key "${f.key}" must use only lowercase letters, numbers, and underscores.`;
    }
    if (seenKeys.has(f.key.trim())) {
      return `Duplicate field key "${f.key}".`;
    }
    seenKeys.add(f.key.trim());
    if (f.type === 'relation' && !f.targetListCode) {
      return `Relation field "${f.label}" must specify a target list.`;
    }
  }
  return null;
}

/**
 * Validates MasterRecord field values against field definitions.
 * Returns a map of field.key -> error message.
 */
export function validateMasterRecord(
  fields: MasterFieldDef[],
  data: Record<string, string>
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const raw = (data?.[field.key] ?? '').trim();
    if (field.required && !raw) {
      errors[field.key] = `${field.label} is required.`;
      continue;
    }
    if (raw && field.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) {
      errors[field.key] = 'Invalid email address.';
    }
    if (raw && field.type === 'phone' && !isValidPhoneNumber(raw)) {
      errors[field.key] = 'Invalid phone number (7–15 digits).';
    }
    if (raw && (field.type === 'number' || field.type === 'currency')) {
      const normalized = raw.replace(/[\s\u00A0]/g, '').replace(',', '.');
      if (isNaN(Number(normalized))) {
        errors[field.key] = 'Must be a valid number.';
      }
    }
  }
  return errors;
}

function getCoreListPriority(code: string): number {
  const norm = code.toLowerCase();
  if (norm === 'organizations' || norm === 'partners') return 0;
  if (norm === 'people' || norm === 'companies') return 1;
  return 2;
}

function comparePeerLists(a: MasterList, b: MasterList): number {
  const countDiff = (b.recordCount ?? 0) - (a.recordCount ?? 0);
  if (countDiff !== 0) return countDiff;
  const coreDiff = getCoreListPriority(a.code) - getCoreListPriority(b.code);
  if (coreDiff !== 0) return coreDiff;
  const orderDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
  if (orderDiff !== 0) return orderDiff;
  return a.name.localeCompare(b.name);
}

/**
 * Sorts MasterLists by active record volume descending (Partners -> Companies tie-breaker),
 * pinning child relation lists immediately after their parent list and avoiding cycles.
 */
export function sortMasterListsSmart(lists: MasterList[]): MasterList[] {
  if (!Array.isArray(lists) || lists.length <= 1) return Array.isArray(lists) ? [...lists] : [];

  const byCode = new Map<string, MasterList>();
  for (const l of lists) {
    byCode.set(l.code.toLowerCase(), l);
  }

  const parentById = new Map<string, string>();
  const isAncestor = (candidateAncestorId: string, nodeId: string): boolean => {
    let cur: string | undefined = nodeId;
    const seen = new Set<string>();
    while (cur && !seen.has(cur)) {
      if (cur === candidateAncestorId) return true;
      seen.add(cur);
      cur = parentById.get(cur);
    }
    return false;
  };

  for (const l of lists) {
    const relField = (l.fields || []).find(
      f => f.type === 'relation' && f.targetListCode && byCode.has(f.targetListCode.toLowerCase())
    );
    if (!relField?.targetListCode) continue;
    const parent = byCode.get(relField.targetListCode.toLowerCase());
    if (!parent || parent.id === l.id) continue;
    if (!isAncestor(l.id, parent.id)) {
      parentById.set(l.id, parent.id);
    }
  }

  const roots: MasterList[] = [];
  const childrenByParentId = new Map<string, MasterList[]>();
  for (const l of lists) {
    const pid = parentById.get(l.id);
    if (!pid) {
      roots.push(l);
    } else {
      const bucket = childrenByParentId.get(pid) || [];
      bucket.push(l);
      childrenByParentId.set(pid, bucket);
    }
  }

  roots.sort(comparePeerLists);
  for (const children of childrenByParentId.values()) {
    children.sort(comparePeerLists);
  }

  const result: MasterList[] = [];
  const visited = new Set<string>();
  const appendBranch = (node: MasterList) => {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    result.push(node);
    const children = childrenByParentId.get(node.id) || [];
    for (const child of children) {
      appendBranch(child);
    }
  };

  for (const root of roots) {
    appendBranch(root);
  }
  for (const l of lists) {
    appendBranch(l);
  }

  return result;
}

export type PersonRoleFilterValue = 'COMPANY' | 'PARTNER' | 'INDIVIDUAL';

export interface MasterFilterMeta {
  label: string;
  allLabel: string;
  options: Array<{ value: string; label: string }>;
}

/**
 * Classifies a People record by its linked Organization's org_type:
 * Internal -> 'COMPANY', other active org -> 'PARTNER', unlinked -> 'INDIVIDUAL'.
 */
export function classifyPersonRole(
  record: MasterRecord,
  orgRelationKey: string,
  orgRecordsById: Map<string, MasterRecord>
): PersonRoleFilterValue {
  const orgId = (record.data?.[orgRelationKey] || '').trim();
  if (!orgId) return 'INDIVIDUAL';
  const orgRec = orgRecordsById.get(orgId);
  if (!orgRec) return 'INDIVIDUAL';
  return (orgRec.data?.org_type || '').trim().toLowerCase() === 'internal'
    ? 'COMPANY'
    : 'PARTNER';
}
