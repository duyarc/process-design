export type SystemDateFormat = 'dd/mm/yyyy' | 'mm/dd/yyyy' | 'yyyy-mm-dd' | 'dd-mm-yyyy';

export const DEFAULT_SYSTEM_DATE_FORMAT: SystemDateFormat = 'dd/mm/yyyy';

export const VALID_SYSTEM_DATE_FORMATS: readonly SystemDateFormat[] = [
  'dd/mm/yyyy',
  'mm/dd/yyyy',
  'yyyy-mm-dd',
  'dd-mm-yyyy'
] as const;

export const DATE_FORMAT_STORAGE_KEY = 'workspace_date_format';

function readInitialDateFormat(): SystemDateFormat {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return normalizeSystemDateFormat(window.localStorage.getItem(DATE_FORMAT_STORAGE_KEY));
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_SYSTEM_DATE_FORMAT;
}

let activeSystemDateFormat: SystemDateFormat = readInitialDateFormat();

/**
 * Normalizes an unknown date format value into a supported `SystemDateFormat`.
 */
export function normalizeSystemDateFormat(raw?: unknown): SystemDateFormat {
  const val = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if ((VALID_SYSTEM_DATE_FORMATS as readonly string[]).includes(val)) {
    return val as SystemDateFormat;
  }
  return DEFAULT_SYSTEM_DATE_FORMAT;
}

/**
 * Returns the active workspace date format hydrated from `localStorage` or API settings.
 */
export function getActiveSystemDateFormat(): SystemDateFormat {
  return activeSystemDateFormat;
}

/**
 * Updates the module-level active date format and persists it to `localStorage`.
 */
export function setActiveSystemDateFormat(format: unknown): SystemDateFormat {
  const next = normalizeSystemDateFormat(format);
  activeSystemDateFormat = next;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(DATE_FORMAT_STORAGE_KEY, next);
    }
  } catch {
    // ignore storage quota errors
  }
  return next;
}

function isValidCalendarYmd(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(year, month - 1, day);
  return dt.getFullYear() === year && dt.getMonth() === month - 1 && dt.getDate() === day;
}

function extractYmdParts(input?: string | number | Date | null): { yyyy: string; mm: string; dd: string } | null {
  if (input === undefined || input === null || input === '') return null;
  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) return null;
    return {
      yyyy: String(input.getFullYear()),
      mm: String(input.getMonth() + 1).padStart(2, '0'),
      dd: String(input.getDate()).padStart(2, '0')
    };
  }
  if (typeof input === 'number') {
    const d = new Date(input);
    if (Number.isNaN(d.getTime())) return null;
    return {
      yyyy: String(d.getFullYear()),
      mm: String(d.getMonth() + 1).padStart(2, '0'),
      dd: String(d.getDate()).padStart(2, '0')
    };
  }
  const trimmed = String(input).trim();
  if (!trimmed) return null;

  // Handle date-only ISO YYYY-MM-DD directly to avoid UTC midnight timezone shifts
  const dateOnlyMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnlyMatch) {
    return { yyyy: dateOnlyMatch[1], mm: dateOnlyMatch[2], dd: dateOnlyMatch[3] };
  }

  // Handle timestamp / ISO datetime in local calendar time
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return {
      yyyy: String(parsed.getFullYear()),
      mm: String(parsed.getMonth() + 1).padStart(2, '0'),
      dd: String(parsed.getDate()).padStart(2, '0')
    };
  }
  return null;
}

/**
 * Formats an ISO date, timestamp, epoch ms, or Date object according to the configured `SystemDateFormat`.
 * Returns an empty string when empty or unparseable.
 */
export function formatDateBySetting(
  input?: string | number | Date | null,
  format: SystemDateFormat = activeSystemDateFormat
): string {
  const parts = extractYmdParts(input);
  if (!parts) return '';
  const { yyyy, mm, dd } = parts;
  if (format === 'mm/dd/yyyy') return `${mm}/${dd}/${yyyy}`;
  if (format === 'yyyy-mm-dd') return `${yyyy}-${mm}-${dd}`;
  if (format === 'dd-mm-yyyy') return `${dd}-${mm}-${yyyy}`;
  return `${dd}/${mm}/${yyyy}`;
}

/**
 * Parses a user-typed display date string (formatted with `/` or `-`, or compact 8 digits)
 * according to `format`, validating actual calendar dates and returning ISO `YYYY-MM-DD` or `null`.
 */
export function parseDisplayDateToIso(
  display: string,
  format: SystemDateFormat = activeSystemDateFormat
): string | null {
  const clean = String(display || '').trim();
  if (!clean) return null;

  let yearNum = 0;
  let monthNum = 0;
  let dayNum = 0;

  const sepMatch = clean.match(/^(\d{1,4})[/\-](\d{1,2})[/\-](\d{1,4})$/);
  if (sepMatch) {
    const [, p1, p2, p3] = sepMatch;
    if (format === 'yyyy-mm-dd') {
      if (p1.length !== 4) return null;
      yearNum = parseInt(p1, 10);
      monthNum = parseInt(p2, 10);
      dayNum = parseInt(p3, 10);
    } else if (format === 'mm/dd/yyyy') {
      if (p3.length !== 4) return null;
      monthNum = parseInt(p1, 10);
      dayNum = parseInt(p2, 10);
      yearNum = parseInt(p3, 10);
    } else {
      if (p3.length !== 4) return null;
      dayNum = parseInt(p1, 10);
      monthNum = parseInt(p2, 10);
      yearNum = parseInt(p3, 10);
    }
  } else if (/^\d{8}$/.test(clean)) {
    if (format === 'yyyy-mm-dd') {
      yearNum = parseInt(clean.slice(0, 4), 10);
      monthNum = parseInt(clean.slice(4, 6), 10);
      dayNum = parseInt(clean.slice(6, 8), 10);
    } else if (format === 'mm/dd/yyyy') {
      monthNum = parseInt(clean.slice(0, 2), 10);
      dayNum = parseInt(clean.slice(2, 4), 10);
      yearNum = parseInt(clean.slice(4, 8), 10);
    } else {
      dayNum = parseInt(clean.slice(0, 2), 10);
      monthNum = parseInt(clean.slice(2, 4), 10);
      yearNum = parseInt(clean.slice(4, 8), 10);
    }
  } else {
    return null;
  }

  if (!isValidCalendarYmd(yearNum, monthNum, dayNum)) return null;
  return `${String(yearNum).padStart(4, '0')}-${String(monthNum).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
}

/**
 * Progressively masks digits typed into a date text box according to `format`, capping at 10 characters.
 */
export function autoMaskDateInput(
  raw: string,
  format: SystemDateFormat = activeSystemDateFormat
): string {
  const sep = format === 'yyyy-mm-dd' || format === 'dd-mm-yyyy' ? '-' : '/';
  const digits = String(raw || '').replace(/\D/g, '').slice(0, 8);
  if (digits.length === 0) return '';

  if (format === 'yyyy-mm-dd') {
    if (digits.length <= 4) return digits;
    if (digits.length <= 6) return `${digits.slice(0, 4)}${sep}${digits.slice(4)}`;
    return `${digits.slice(0, 4)}${sep}${digits.slice(4, 6)}${sep}${digits.slice(6)}`;
  }

  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}${sep}${digits.slice(2)}`;
  return `${digits.slice(0, 2)}${sep}${digits.slice(2, 4)}${sep}${digits.slice(4)}`;
}
