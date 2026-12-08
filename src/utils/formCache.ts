/**
 * SWR Cache & Hover Prefetch utilities for FormBuilder templates and chunks.
 * Uses an LRU-capped in-memory Map backed by sessionStorage to enable instant
 * zero-spinner renders when revisiting forms or hovering Edit triggers.
 */

export interface CachedFormRecord {
  form_id?: string;
  form_name?: string;
  form_title?: string;
  version?: string;
  status?: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  effective_date?: string | null;
  page_size?: string;
  pageSize?: string;
  is_public?: boolean;
  isPublic?: boolean;
  public_permission?: 'fill' | 'view';
  publicPermission?: 'fill' | 'view';
  default_focus_mode?: boolean;
  defaultFocusMode?: boolean;
  default_guidance_expanded?: boolean;
  defaultGuidanceExpanded?: boolean;
  layout_blocks?: any;
  layoutBlocks?: any;
  updated_at?: string;
  [key: string]: any;
}

export interface PrefetchFormResult {
  ok: boolean;
  status: number;
  data: CachedFormRecord | null;
}

const STORAGE_PREFIX = 'swr_form_detail:';
const MAX_MEMORY_ENTRIES = 20;

const memoryCache = new Map<string, { data: CachedFormRecord; cachedAt: number }>();
const inFlightRequests = new Map<string, Promise<PrefetchFormResult>>();
let chunkPrefetchPromise: Promise<unknown> | null = null;

function normalizeKey(formId: string): string {
  return (formId || '').trim();
}

export function getCachedForm(formId: string): CachedFormRecord | null {
  const key = normalizeKey(formId);
  if (!key) return null;

  const mem = memoryCache.get(key);
  if (mem) {
    // Refresh insertion order for LRU eviction
    memoryCache.delete(key);
    memoryCache.set(key, mem);
    return mem.data;
  }

  try {
    const raw = sessionStorage.getItem(`${STORAGE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedFormRecord;
    if (parsed && typeof parsed === 'object') {
      memoryCache.set(key, { data: parsed, cachedAt: Date.now() });
      return parsed;
    }
  } catch {
    // Ignore storage read/parse failures
  }
  return null;
}

export function setCachedForm(formId: string, data: CachedFormRecord): void {
  const key = normalizeKey(formId);
  if (!key || !data) return;

  if (memoryCache.has(key)) {
    memoryCache.delete(key);
  } else if (memoryCache.size >= MAX_MEMORY_ENTRIES) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey) memoryCache.delete(oldestKey);
  }
  memoryCache.set(key, { data, cachedAt: Date.now() });

  try {
    // Exclude revision_history from detail cache to stay well under sessionStorage quota
    const { revision_history: _rh, revisionHistory: _rh2, ...leanRecord } = data;
    sessionStorage.setItem(`${STORAGE_PREFIX}${key}`, JSON.stringify(leanRecord));
  } catch {
    // Ignore QuotaExceededError gracefully
  }
}

export function invalidateCachedForm(formId: string): void {
  const key = normalizeKey(formId);
  if (!key) return;
  memoryCache.delete(key);
  inFlightRequests.delete(key);
  try {
    sessionStorage.removeItem(`${STORAGE_PREFIX}${key}`);
  } catch {
    // Ignore storage failures
  }
}

export function prefetchFormTemplate(
  formId: string,
  opts?: { force?: boolean }
): Promise<PrefetchFormResult> {
  const key = normalizeKey(formId);
  if (!key) {
    return Promise.resolve({ ok: false, status: 400, data: null });
  }

  if (!opts?.force) {
    const existingInFlight = inFlightRequests.get(key);
    if (existingInFlight) return existingInFlight;
  }

  const reqPromise = fetch(`/api/forms/${encodeURIComponent(key)}?excludeHistory=1`)
    .then(async (res): Promise<PrefetchFormResult> => {
      if (res.ok) {
        const data = (await res.json()) as CachedFormRecord;
        setCachedForm(key, data);
        return { ok: true, status: res.status, data };
      }
      if (res.status === 404) {
        invalidateCachedForm(key);
      }
      return { ok: false, status: res.status, data: null };
    })
    .catch((): PrefetchFormResult => ({ ok: false, status: 0, data: null }))
    .finally(() => {
      if (inFlightRequests.get(key) === reqPromise) {
        inFlightRequests.delete(key);
      }
    });

  inFlightRequests.set(key, reqPromise);
  return reqPromise;
}

export function prefetchFormBuilderChunk(): void {
  if (!chunkPrefetchPromise) {
    chunkPrefetchPromise = import('../components/FormBuilder').catch(() => {
      chunkPrefetchPromise = null;
    });
  }
}
