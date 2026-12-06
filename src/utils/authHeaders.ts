/**
 * Builds request headers attaching the stored JWT Bearer token for authenticated API calls.
 */
export function getAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  let token = '';
  try {
    token = sessionStorage.getItem('demo_jwt_token') || localStorage.getItem('jwt_token') || '';
  } catch {
    token = '';
  }
  return {
    ...(extra || {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {})
  };
}
