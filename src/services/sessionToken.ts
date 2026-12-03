/**
 * Client-side short-lived HMAC session token cache.
 *
 * Works seamlessly for Guest Trial and signed-in accounts alike without any
 * login prompt. In local Vite dev or non-browser test runtimes, returns `null`
 * immediately so local/unit execution makes zero network requests.
 */

const SESSION_TOKEN_ENDPOINT = '/.netlify/functions/session-token';
const REFRESH_MARGIN_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 4_000;

let cachedToken: { token: string; expiresAtMs: number } | null = null;
let inflight: Promise<string | null> | null = null;

const isLocalViteOrNonBrowser = (): boolean => {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') return true;
  const port = window.location?.port ?? '';
  return new Set(['5173', '4173', '4174', '4175']).has(port);
};

export const isSessionTokenAvailableInRuntime = (): boolean => !isLocalViteOrNonBrowser();

export const getSessionToken = async (forceRefresh = false): Promise<string | null> => {
  if (isLocalViteOrNonBrowser()) return null;
  if (!forceRefresh && cachedToken && cachedToken.expiresAtMs - Date.now() > REFRESH_MARGIN_MS) {
    return cachedToken.token;
  }
  if (inflight) return inflight;

  inflight = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(SESSION_TOKEN_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const data = await res.json() as { token?: unknown; expiresAt?: unknown };
      if (typeof data?.token !== 'string' || !data.token) return null;
      const parsedExp = typeof data.expiresAt === 'string' ? Date.parse(data.expiresAt) : NaN;
      const expiresAtMs = Number.isFinite(parsedExp) ? parsedExp : Date.now() + 90 * 60 * 1000;
      cachedToken = { token: data.token, expiresAtMs };
      return data.token;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      inflight = null;
    }
  })();

  return inflight;
};

export const clearSessionTokenCache = (): void => {
  cachedToken = null;
  inflight = null;
};
