/**
 * Privacy-safe client context & analytics emitter (zero PII, zero IP, zero chat).
 *
 * Persists a single random anonymous UUID (`werewolf.playerKey.v1`) so Guest
 * Trial visitors and signed-in players can be counted uniquely across visits
 * and matches without storing email, display name, or raw user-agent strings.
 *
 * Sends strictly allowlisted enum payloads to `/.netlify/functions/analytics`.
 * Never runs in tests or local dev ports (5173/4173/4174/4175), never blocks
 * gameplay, and honors the owner opt-out flag (`werewolf.analyticsOptOut.v1`).
 */

export const PLAYER_KEY_STORAGE_KEY = 'werewolf.playerKey.v1';
export const ANALYTICS_OPT_OUT_KEY = 'werewolf.analyticsOptOut.v1';
export const ANALYTICS_ENDPOINT = '/.netlify/functions/analytics';

export type DeviceType = 'mobile' | 'tablet' | 'desktop' | 'unknown';
export type OsFamily = 'ios' | 'android' | 'macos' | 'windows' | 'linux' | 'chromeos' | 'other';
export type BrowserFamily = 'chrome' | 'safari' | 'firefox' | 'edge' | 'other';
export type ScreenBucket = 'small' | 'medium' | 'large' | 'unknown';

export type AnalyticsEventName =
  | 'visit'
  | 'guest_entered'
  | 'lobby_entered'
  | 'match_started'
  | 'match_abandoned'
  | 'match_finished'
  | 'replay_opened'
  | 'share_card_exported'
  | 'voice_input_used';

export interface CoarseDeviceContext {
  deviceType: DeviceType;
  osFamily: OsFamily;
  browserFamily: BrowserFamily;
  screenBucket: ScreenBucket;
  referrerHost: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOCAL_DEV_PORTS = new Set(['5173', '4173', '4174', '4175']);

let memoryPlayerKey: string | null = null;
let memoryOptOut = false;
let memoryAuthToken: string | null = null;
let visitSentInTab = false;

/** Keeps the current signed-in access token in memory so the server can link `auth_user_id`. */
export const setAnalyticsAuthToken = (token: string | null): void => {
  memoryAuthToken = typeof token === 'string' && token.length >= 16 ? token : null;
};

const getStorage = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

const makeUuid = (): string => {
  try {
    const c = globalThis.crypto;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID().toLowerCase();
  } catch {
    // Fall through to deterministic-shape v4 fallback.
  }
  const bytes = new Uint8Array(16);
  try {
    globalThis.crypto?.getRandomValues?.(bytes);
  } catch {
    for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
};

export const getOrCreatePlayerKey = (): string => {
  const store = getStorage();
  try {
    const existing = store?.getItem(PLAYER_KEY_STORAGE_KEY)?.trim().toLowerCase();
    if (existing && UUID_RE.test(existing)) {
      memoryPlayerKey = existing;
      return existing;
    }
  } catch {
    // Ignore storage read errors.
  }
  if (memoryPlayerKey && UUID_RE.test(memoryPlayerKey)) return memoryPlayerKey;
  const fresh = makeUuid();
  memoryPlayerKey = fresh;
  try {
    store?.setItem(PLAYER_KEY_STORAGE_KEY, fresh);
  } catch {
    // Private mode / full quota: keep in memory for this tab.
  }
  return fresh;
};

export const isAnalyticsOptedOut = (): boolean => {
  try {
    const store = getStorage();
    if (!store) return memoryOptOut;
    return store.getItem(ANALYTICS_OPT_OUT_KEY) === '1';
  } catch {
    return memoryOptOut;
  }
};

export const setAnalyticsOptOut = (optOut: boolean): void => {
  memoryOptOut = optOut;
  try {
    const store = getStorage();
    if (!store) return;
    if (optOut) store.setItem(ANALYTICS_OPT_OUT_KEY, '1');
    else store.removeItem(ANALYTICS_OPT_OUT_KEY);
  } catch {
    // Ignore storage write errors.
  }
};

export const parseCoarseDeviceContext = (
  userAgent = '',
  innerWidth = 0,
  referrer = '',
  currentHost = '',
): CoarseDeviceContext => {
  const ua = userAgent.toLowerCase();

  let osFamily: OsFamily = 'other';
  if (/iphone|ipad|ipod/.test(ua)) osFamily = 'ios';
  else if (/android/.test(ua)) osFamily = 'android';
  else if (/cros/.test(ua)) osFamily = 'chromeos';
  else if (/mac os x|macintosh/.test(ua)) osFamily = 'macos';
  else if (/windows nt|win64|win32/.test(ua)) osFamily = 'windows';
  else if (/linux/.test(ua)) osFamily = 'linux';

  let browserFamily: BrowserFamily = 'other';
  if (/edg\//.test(ua)) browserFamily = 'edge';
  else if (/firefox\/|fxios\//.test(ua)) browserFamily = 'firefox';
  else if (/chrome\/|crios\//.test(ua)) browserFamily = 'chrome';
  else if (/safari\//.test(ua)) browserFamily = 'safari';

  let deviceType: DeviceType = 'unknown';
  if (/ipad|tablet|playbook|silk/.test(ua) || (osFamily === 'android' && !/mobile/.test(ua))) {
    deviceType = 'tablet';
  } else if (/iphone|ipod|android.*mobile|mobile|windows phone/.test(ua)) {
    deviceType = 'mobile';
  } else if (ua.length > 0) {
    deviceType = 'desktop';
  } else if (innerWidth > 0) {
    deviceType = innerWidth < 640 ? 'mobile' : innerWidth < 1024 ? 'tablet' : 'desktop';
  }

  let screenBucket: ScreenBucket = 'unknown';
  if (innerWidth > 0 && Number.isFinite(innerWidth)) {
    screenBucket = innerWidth < 640 ? 'small' : innerWidth < 1024 ? 'medium' : 'large';
  }

  let referrerHost = 'direct';
  if (referrer) {
    try {
      const host = new URL(referrer).hostname.toLowerCase().replace(/^www\./, '');
      const own = currentHost.toLowerCase().replace(/^www\./, '');
      if (host && host !== own) referrerHost = host.slice(0, 80);
    } catch {
      referrerHost = 'direct';
    }
  }

  return { deviceType, osFamily, browserFamily, screenBucket, referrerHost };
};

export const collectDeviceContext = (): CoarseDeviceContext => {
  try {
    const nav = typeof navigator !== 'undefined' ? navigator : undefined;
    const win = typeof window !== 'undefined' ? window : undefined;
    const doc = typeof document !== 'undefined' ? document : undefined;
    return parseCoarseDeviceContext(
      nav?.userAgent ?? '',
      win?.innerWidth ?? 0,
      doc?.referrer ?? '',
      win?.location?.hostname ?? '',
    );
  } catch {
    return {
      deviceType: 'unknown',
      osFamily: 'other',
      browserFamily: 'other',
      screenBucket: 'unknown',
      referrerHost: 'direct',
    };
  }
};

export const canEmitAnalytics = (): boolean => {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') return false;
  if (typeof import.meta !== 'undefined' && (import.meta as { env?: { MODE?: string } }).env?.MODE === 'test') {
    return false;
  }
  const port = window.location?.port ?? '';
  if (LOCAL_DEV_PORTS.has(port)) return false;
  if (!window.location?.protocol?.startsWith('http')) return false;
  if (isAnalyticsOptedOut()) return false;
  // Don't pollute player counts when the owner views /#/analytics or /#/tickets.
  const hash = window.location?.hash ?? '';
  if (/^#\/(analytics|tickets)(\/|$)/.test(hash)) return false;
  return true;
};

export interface AnalyticsPayload {
  event: AnalyticsEventName;
  isGuest?: boolean;
  matchId?: string;
  boardId?: string;
  difficulty?: string;
  language?: string;
  phase?: string;
  reason?: string;
  winner?: string;
  humanRole?: string;
  humanResult?: string;
  rounds?: number;
  durationMs?: number;
  speechSendCount?: number;
  speechPassCount?: number;
  witchPassCount?: number;
  voiceInputCount?: number;
  wasHiddenBeforeFinish?: boolean;
}

export const emitPlayerAnalytics = (payload: AnalyticsPayload): void => {
  if (!canEmitAnalytics()) return;
  try {
    const ctx = collectDeviceContext();
    const body = JSON.stringify({
      ...payload,
      playerKey: getOrCreatePlayerKey(),
      deviceType: ctx.deviceType,
      osFamily: ctx.osFamily,
      browserFamily: ctx.browserFamily,
      screenBucket: ctx.screenBucket,
      referrerHost: ctx.referrerHost,
    });
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (memoryAuthToken) headers.Authorization = `Bearer ${memoryAuthToken}`;
    void fetch(ANALYTICS_ENDPOINT, {
      method: 'POST',
      headers,
      body,
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Analytics must never interrupt gameplay.
  }
};

export const trackSiteVisit = (language = 'en', isGuest = true): void => {
  if (visitSentInTab || !canEmitAnalytics()) return;
  visitSentInTab = true;
  emitPlayerAnalytics({ event: 'visit', isGuest, language });
};

export const trackGuestEntered = (language = 'en'): void => {
  emitPlayerAnalytics({ event: 'guest_entered', isGuest: true, language });
};

export const trackLobbyEntered = (isGuest: boolean, language = 'en'): void => {
  emitPlayerAnalytics({ event: 'lobby_entered', isGuest, language });
};
