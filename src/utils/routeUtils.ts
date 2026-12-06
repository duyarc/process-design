/**
 * Pure URL & routing helpers for consistent SPA navigation and open-redirect protection.
 */

export function sanitizeRedirectPath(
  raw: string | null | undefined,
  fallback = '/processes'
): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/login')) {
    return fallback;
  }
  return trimmed;
}

export function buildLoginUrl(pathname: string, search = ''): string {
  const fullPath = `${pathname}${search}`;
  if (!pathname || pathname === '/' || pathname.startsWith('/login')) {
    return '/login';
  }
  return `/login?redirect=${encodeURIComponent(fullPath)}`;
}

export function buildFormFillPath(formId: string, processId?: string | null): string {
  const base = `/forms/${encodeURIComponent(formId)}/fill`;
  if (processId && processId !== 'unlinked') {
    return `${base}?processId=${encodeURIComponent(processId)}`;
  }
  return base;
}

export function buildFormEditPath(formId: string, processId?: string | null): string {
  const base = `/forms/${encodeURIComponent(formId)}/edit`;
  if (processId && processId !== 'unlinked') {
    return `${base}?processId=${encodeURIComponent(processId)}`;
  }
  return base;
}
