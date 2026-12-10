const AUTH_PUBLIC_ENDPOINTS = new Set([
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/google',
  '/api/auth/check-email',
  '/api/auth/demo-session'
]);

let authInterceptorInstalled = false;

function getStoredJwtToken(): string {
  try {
    return sessionStorage.getItem('demo_jwt_token') || localStorage.getItem('jwt_token') || '';
  } catch {
    return '';
  }
}

function resolveSameOriginApiPath(input: RequestInfo | URL): string | null {
  try {
    const rawUrl = typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;
    if (!rawUrl) return null;
    if (rawUrl.startsWith('/api/')) {
      return rawUrl.split('?')[0];
    }
    const parsed = new URL(rawUrl, window.location.origin);
    if (parsed.origin === window.location.origin && parsed.pathname.startsWith('/api/')) {
      return parsed.pathname;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Builds request headers attaching the stored JWT Bearer token for authenticated API calls.
 */
export function getAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const token = getStoredJwtToken();
  return {
    ...(extra || {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {})
  };
}

/**
 * Wraps window.fetch globally so all same-origin /api/* calls automatically attach the stored JWT
 * without attaching credentials to cross-origin presigned R2 URLs or external requests.
 */
export function installAuthFetchInterceptor(): void {
  if (authInterceptorInstalled || typeof window === 'undefined' || typeof window.fetch !== 'function') {
    return;
  }
  authInterceptorInstalled = true;
  const originalFetch = window.fetch.bind(window);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const apiPath = resolveSameOriginApiPath(input);
    if (!apiPath || AUTH_PUBLIC_ENDPOINTS.has(apiPath)) {
      return originalFetch(input, init);
    }

    const token = getStoredJwtToken();
    if (!token) {
      return originalFetch(input, init);
    }

    let attachedToken = false;
    let nextInput: RequestInfo | URL = input;
    let nextInit: RequestInit | undefined = init;

    if (input instanceof Request) {
      const headers = new Headers(input.headers);
      if (init?.headers) {
        new Headers(init.headers).forEach((value, key) => headers.set(key, value));
      }
      if (!headers.has('Authorization')) {
        headers.set('Authorization', `Bearer ${token}`);
        attachedToken = true;
      }
      nextInput = new Request(input, { ...init, headers });
      nextInit = undefined;
    } else {
      const headers = new Headers(init?.headers);
      if (!headers.has('Authorization')) {
        headers.set('Authorization', `Bearer ${token}`);
        attachedToken = true;
      }
      nextInit = { ...(init || {}), headers };
    }

    const response = await originalFetch(nextInput, nextInit);

    if (attachedToken && response.status === 401) {
      try {
        const body = await response.clone().json();
        const code = body?.code;
        if (code === 'TOKEN_EXPIRED' || code === 'INVALID_TOKEN' || code === 'ACCOUNT_INACTIVE') {
          window.dispatchEvent(new CustomEvent('auth:session-expired', { detail: { code } }));
        }
      } catch {
        // Ignore non-JSON 401 bodies
      }
    }

    return response;
  };
}
