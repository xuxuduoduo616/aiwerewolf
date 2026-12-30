import {
  getAvailableExpressionModels,
  type AIExpressionModel,
} from './modelCatalog';

const PROVIDER_ADAPTER_ENDPOINT = '/.netlify/functions/provider-adapter';
const FETCH_TIMEOUT_MS = 12000;
/** Matches the server's own capability cache. */
const DISCOVERY_CACHE_MS = 60_000;

const isLocalVite = () => {
  if (typeof window === 'undefined') return false;
  return new Set(['5173', '4173', '4174', '4175']).has(window.location.port);
};

const requestCapabilities = async (): Promise<readonly AIExpressionModel[]> => {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // The race bounds the wait even where a stalled request ignores the abort.
  const timeout = new Promise<null>(resolve => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(null);
    }, FETCH_TIMEOUT_MS);
  });
  const request = (async () => {
    const res = await fetch(PROVIDER_ADAPTER_ENDPOINT, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
    });
    return res.ok ? res.json() : null;
  })().catch(() => null);
  try {
    return getAvailableExpressionModels(await Promise.race([request, timeout]));
  } finally {
    clearTimeout(timer);
  }
};

let cached: { at: number; models: readonly AIExpressionModel[] } | null = null;
let inFlight: Promise<readonly AIExpressionModel[]> | null = null;

/** The catalog when it is known without waiting, otherwise null. */
export const getKnownExpressionModels = (): readonly AIExpressionModel[] | null => {
  if (isLocalVite()) return getAvailableExpressionModels(null);
  return cached && Date.now() - cached.at < DISCOVERY_CACHE_MS ? cached.models : null;
};

/**
 * Fetch the server-verified model catalog. The parser intentionally treats any
 * malformed response as a conservative default. Verified partial pools remain
 * usable without accidentally unlocking an unverified route.
 *
 * Concurrent callers share one request, and a catalog with verified models is
 * reused briefly. A failed or empty answer is not kept, so the next call retries.
 */
export const fetchAvailableExpressionModels = async (): Promise<readonly AIExpressionModel[]> => {
  const known = getKnownExpressionModels();
  if (known) return known;
  inFlight ??= requestCapabilities().then(models => {
    inFlight = null;
    if (models.some(model => model.available)) cached = { at: Date.now(), models };
    return models;
  });
  return inFlight;
};
