/**
 * Usage signals: the moment a server limit changed how AI dialogue was made.
 *
 * The AI adapter reports them; the mailbox turns them into at most one mail
 * per event per day. Provider outages and timeouts are not limits and must
 * not be reported here.
 */

export type UsageSignalKind =
  /** Daily allowance for this network is used up; a lighter backup model answers. */
  | 'network_daily'
  /** The site-wide daily allowance is used up; a lighter backup model answers. */
  | 'site_daily'
  /** The whole daily budget is gone; only built-in dialogue is left. */
  | 'site_daily_exhausted'
  /** Too many requests from one network within a minute. */
  | 'rate_limited';

export interface UsageSignal {
  kind: UsageSignalKind;
  /** ISO time the limit resets, when the server said so. */
  resetsAt: string | null;
}

const DAILY_KINDS: ReadonlySet<unknown> = new Set<UsageSignalKind>([
  'network_daily', 'site_daily', 'site_daily_exhausted',
]);

type Listener = (signal: UsageSignal) => void;
const listeners = new Set<Listener>();

export const subscribeToUsageSignals = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export const reportUsageSignal = (signal: UsageSignal): void => {
  listeners.forEach(listener => {
    // A mailbox problem must never interrupt the match that reported it.
    try { listener(signal); } catch { /* Notices are best effort. */ }
  });
};

/** Read the adapter's optional `quota` field; anything malformed is ignored. */
export const parseQuotaField = (value: unknown): UsageSignal | null => {
  if (!value || typeof value !== 'object') return null;
  const { kind, resets_at: resetsAt } = value as { kind?: unknown; resets_at?: unknown };
  if (!DAILY_KINDS.has(kind)) return null;
  return {
    kind: kind as UsageSignalKind,
    resetsAt: typeof resetsAt === 'string' && Number.isFinite(Date.parse(resetsAt)) ? resetsAt : null,
  };
};
