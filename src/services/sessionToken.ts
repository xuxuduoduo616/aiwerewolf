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
let cacheGeneration = 0;

const isLocalViteOrNonBrowser = (): boolean => {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') return true;
  const port = window.location?.port ?? '';
  return new Set(['5173', '4173', '4174', '4175']).has(port);
};

export const isSessionTokenAvailableInRuntime = (): boolean => !isLocalViteOrNonBrowser();

export const waitForRequest = async <T>(promise: Promise<T>, signal: AbortSignal): Promise<T> => {
  let abort: (() => void) | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        abort = () => reject(signal.reason);
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
      }),
    ]);
  } finally {
    if (abort) signal.removeEventListener('abort', abort);
  }
};

export const getSessionToken = async (forceRefresh = false): Promise<string | null> => {
  if (isLocalViteOrNonBrowser()) return null;
  if (!forceRefresh && cachedToken && cachedToken.expiresAtMs - Date.now() > REFRESH_MARGIN_MS) {
    return cachedToken.token;
  }
  if (inflight) return inflight;

  const generation = cacheGeneration;
  inflight = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await waitForRequest(fetch(SESSION_TOKEN_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        signal: controller.signal,
      }), controller.signal);
      if (!res.ok) return null;
      const data = await waitForRequest(res.json(), controller.signal) as { token?: unknown; expiresAt?: unknown };
      if (typeof data?.token !== 'string' || !data.token) return null;
      const parsedExp = typeof data.expiresAt === 'string' ? Date.parse(data.expiresAt) : NaN;
      const expiresAtMs = Number.isFinite(parsedExp) ? parsedExp : Date.now() + 90 * 60 * 1000;
      if (expiresAtMs <= Date.now() || generation !== cacheGeneration) return null;
      cachedToken = { token: data.token, expiresAtMs };
      return data.token;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      if (generation === cacheGeneration) inflight = null;
    }
  })();

  return inflight;
};

const refreshRejectedToken = (rejected: string | null): Promise<string | null> => {
  if (inflight) return inflight;
  if (cachedToken && cachedToken.token !== rejected) return getSessionToken();
  cachedToken = null;
  return getSessionToken(true);
};

export const requestWithSessionToken = async (
  send: (token: string | null) => Promise<Response>,
  signal: AbortSignal,
): Promise<Response> => {
  if (!isSessionTokenAvailableInRuntime()) return send(null);
  const token = await waitForRequest(getSessionToken(), signal);
  signal.throwIfAborted();
  const response = await waitForRequest(send(token), signal);
  if (response.status !== 401) return response;

  let code: unknown;
  try {
    code = (await waitForRequest(response.json(), signal))?.code;
  } catch {
    signal.throwIfAborted();
  }
  if (code !== 'SESSION_TOKEN_REQUIRED') return response;
  const refreshed = await waitForRequest(refreshRejectedToken(token), signal);
  signal.throwIfAborted();
  return refreshed ? waitForRequest(send(refreshed), signal) : response;
};

export const clearSessionTokenCache = (): void => {
  cacheGeneration += 1;
  cachedToken = null;
  inflight = null;
};
