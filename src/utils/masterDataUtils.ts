import type { MasterFieldDef } from '../types';
import { formatIsoNumber } from './formUtils';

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
  relationTitleMap?: Record<string, string>
): string {
  if (rawValue === undefined || rawValue === null) return '—';
  const trimmed = String(rawValue).trim();
  if (!trimmed) return '—';

  if (field.type === 'currency' || field.type === 'number') {
    const cleanNum = trimmed.replace(/[\s\u00A0]/g, '');
    return formatIsoNumber(cleanNum) || trimmed;
  }

  if (field.type === 'date') {
    const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) {
      return `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`;
    }
    const parsed = new Date(trimmed);
    if (!isNaN(parsed.getTime())) {
      const dd = String(parsed.getDate()).padStart(2, '0');
      const mm = String(parsed.getMonth() + 1).padStart(2, '0');
      const yyyy = parsed.getFullYear();
      return `${dd}/${mm}/${yyyy}`;
    }
    return trimmed;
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
    if (raw && (field.type === 'number' || field.type === 'currency')) {
      const normalized = raw.replace(/[\s\u00A0]/g, '').replace(',', '.');
      if (isNaN(Number(normalized))) {
        errors[field.key] = 'Must be a valid number.';
      }
    }
  }
  return errors;
}
