/**
 * In-app mailbox for signed-in players.
 *
 * The welcome mail is derived from the account's registration date, so every
 * account has one, including accounts older than this feature. Quota notices
 * and read marks belong to the account: useMailbox merges them with the copy on
 * the server, and this browser keeps a local copy for when that fails.
 */
import type { UsageSignal, UsageSignalKind } from './usageSignal';

export const MAIL_STORAGE_PREFIX = 'aiwerewolf:mail:v1:';
export const WELCOME_MAIL_ID = 'welcome';
const MAX_NOTICES = 30;

export type MailAction = 'daily-check-in' | 'help' | 'about';

export interface MailItem {
  id: string;
  subject: string;
  receivedAt: string;
  read: boolean;
  paragraphs: string[];
  action?: { id: MailAction; label: string };
}

interface StoredNotice {
  id: string;
  kind: UsageSignalKind;
  receivedAt: string;
  resetsAt: string | null;
}

export interface MailboxState {
  notices: StoredNotice[];
  readIds: string[];
}

export const EMPTY_MAILBOX: MailboxState = { notices: [], readIds: [] };

type MailStorage = Pick<Storage, 'getItem' | 'setItem'>;

const NOTICE_KINDS: ReadonlySet<unknown> = new Set<UsageSignalKind>([
  'network_daily', 'site_daily', 'site_daily_exhausted', 'rate_limited',
]);

const isDate = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value));

const isNotice = (value: unknown): value is StoredNotice => {
  if (!value || typeof value !== 'object') return false;
  const notice = value as Partial<StoredNotice>;
  return typeof notice.id === 'string' && NOTICE_KINDS.has(notice.kind)
    && isDate(notice.receivedAt) && (notice.resetsAt === null || isDate(notice.resetsAt));
};

export const normalizeMailbox = (value: unknown): MailboxState => {
  const parsed = (value && typeof value === 'object' ? value : {}) as Partial<Record<keyof MailboxState, unknown>>;
  return {
    notices: Array.isArray(parsed.notices) ? parsed.notices.filter(isNotice) : [],
    readIds: Array.isArray(parsed.readIds) ? parsed.readIds.filter((id): id is string => typeof id === 'string') : [],
  };
};

export const loadMailbox = (storage: MailStorage, userId: string): MailboxState => {
  try {
    return normalizeMailbox(JSON.parse(storage.getItem(MAIL_STORAGE_PREFIX + userId) ?? 'null'));
  } catch {
    return EMPTY_MAILBOX;
  }
};

export const saveMailbox = (storage: MailStorage, userId: string, state: MailboxState): void => {
  storage.setItem(MAIL_STORAGE_PREFIX + userId, JSON.stringify(state));
};

/** Limits reset at 00:00 UTC, so notices are counted per UTC day. */
const usageDay = (signal: UsageSignal, now: Date): string =>
  (signal.resetsAt ? new Date(Date.parse(signal.resetsAt) - 1) : now).toISOString().slice(0, 10);

/**
 * Both "backup model" limits read the same to a player, so they share one
 * notice a day. Losing remote dialogue entirely is a separate event.
 */
const noticeId = (signal: UsageSignal, now: Date): string => {
  const family = signal.kind === 'rate_limited' ? 'pace'
    : signal.kind === 'site_daily_exhausted' ? 'built-in' : 'backup';
  return `${family}:${usageDay(signal, now)}`;
};

/** Returns the same state object when this event already has its mail. */
export const addUsageNotice = (state: MailboxState, signal: UsageSignal, now = new Date()): MailboxState => {
  const id = noticeId(signal, now);
  if (state.notices.some(notice => notice.id === id)) return state;
  const notices = [
    { id, kind: signal.kind, receivedAt: now.toISOString(), resetsAt: signal.resetsAt },
    ...state.notices,
  ].slice(0, MAX_NOTICES);
  const kept = new Set([WELCOME_MAIL_ID, ...notices.map(notice => notice.id)]);
  return { notices, readIds: state.readIds.filter(readId => kept.has(readId)) };
};

/**
 * Same rule as netlify/functions/mailbox.cjs: notices and read marks are only
 * ever added, and the earliest copy of a notice wins.
 */
export const mergeMailboxes = (a: MailboxState, b: MailboxState): MailboxState => {
  const byId = new Map<string, StoredNotice>();
  for (const notice of [...a.notices, ...b.notices]) {
    const known = byId.get(notice.id);
    if (!known || notice.receivedAt < known.receivedAt) byId.set(notice.id, notice);
  }
  const notices = [...byId.values()].sort((x, y) => y.receivedAt.localeCompare(x.receivedAt)).slice(0, MAX_NOTICES);
  const kept = new Set([WELCOME_MAIL_ID, ...notices.map(notice => notice.id)]);
  return { notices, readIds: [...new Set([...a.readIds, ...b.readIds])].filter(id => kept.has(id)).sort() };
};

export const markMailRead = (state: MailboxState, id: string): MailboxState =>
  state.readIds.includes(id) ? state : { ...state, readIds: [...state.readIds, id] };

export const formatMailDate = (iso: string): string =>
  new Intl.DateTimeFormat('en', { year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(iso));

export const formatMailTime = (iso: string): string =>
  new Intl.DateTimeFormat('en', {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short',
  }).format(new Date(iso));

const BACKUP_PARAGRAPH = 'You can still play. Dialogue switches to a lighter online model, and to the built-in dialogue in your browser if that model is unavailable. Rules, suspicion scores, and votes work as usual.';

/** The first 00:00 UTC after a moment: when every daily limit and the check-in day roll over. */
const nextUtcMidnight = (after: number): string => new Date((Math.floor(after / 86_400_000) + 1) * 86_400_000).toISOString();

const localClock = (iso: string): string =>
  new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' }).format(new Date(iso));

const welcomeMail = (joinedAt: string, now: Date): Omit<MailItem, 'read'> => ({
  id: WELCOME_MAIL_ID,
  subject: 'Welcome to the village',
  receivedAt: joinedAt,
  paragraphs: [
    `You joined AI Werewolf on ${formatMailDate(joinedAt)}.`,
    'With an account, your finished matches are saved to your records, and your Coins, Crystals, skins, and check-in streak stay with you when you sign in on another device. Guest matches are not saved to records.',
    `Daily check-in: open User Center, then Daily Check-In. Seven days in a row pay 30, 40, 50, 60, 70, 100, and 250 Coins, and then the cycle repeats. A new day starts at ${localClock(nextUtcMidnight(now.getTime()))}. Missing a day restarts the streak.`,
    'Come by when you have time for a match. The village will be here tomorrow too.',
  ],
  action: { id: 'daily-check-in', label: 'Open Daily Check-In' },
});

/** When it resets, on the player's own clock, and what happens until then. */
const untilReset = (notice: StoredNotice, now: Date, meanwhile: string): string[] => {
  const resetsAt = notice.resetsAt ?? nextUtcMidnight(Date.parse(notice.receivedAt));
  return Date.parse(resetsAt) > now.getTime()
    ? [`The quota resets on ${formatMailTime(resetsAt)}, your local time.`, meanwhile]
    : [`The quota has since reset, on ${formatMailTime(resetsAt)}, your local time. This notice no longer applies.`];
};

const noticeMail = (notice: StoredNotice, now: Date): Omit<MailItem, 'read'> => {
  const base = { id: notice.id, receivedAt: notice.receivedAt };
  switch (notice.kind) {
    case 'rate_limited':
      return {
        ...base,
        subject: 'Some AI requests were declined',
        paragraphs: [
          'More than 30 AI dialogue requests came from your network within one minute. That is the most the game accepts, so it declined the rest.',
          'Several games open at once, or several players on the same connection, can cause this. The limit clears within about a minute. It does not affect your account.',
          'Your match continues. Any AI player that could not reach a model used a line from the built-in dialogue instead.',
          'If only one game was open on your connection, please tell us through Help.',
        ],
        action: { id: 'help', label: 'Report a problem' },
      };
    case 'site_daily_exhausted':
      return {
        ...base,
        subject: 'Online AI dialogue is used up for the day',
        paragraphs: [
          'The whole site shares one daily quota for AI dialogue, and it is used up. Every player is affected. It is not a limit on your account or your connection.',
          ...untilReset(notice, now, 'You can still play. AI players speak from the built-in dialogue in your browser: prewritten lines filled in with the seats in your match. Expect more repetition. Rules, suspicion scores, and votes work as usual.'),
        ],
        action: { id: 'about', label: 'How the fallback works' },
      };
    case 'site_daily':
      return {
        ...base,
        subject: 'The site’s standard AI quota is used up for the day',
        paragraphs: [
          'The whole site shares one daily quota for the standard AI models, and it is used up. Every player is affected. It is not a limit on your account or your connection.',
          ...untilReset(notice, now, BACKUP_PARAGRAPH),
        ],
        action: { id: 'about', label: 'How the fallback works' },
      };
    default:
      return {
        ...base,
        subject: 'Your network’s standard AI quota is used up for the day',
        paragraphs: [
          'Each network has a daily quota for the standard AI models, and the network you were playing on has used its share. Everyone on the same connection draws from it, so it may not have been only you. It is not a limit on your account.',
          ...untilReset(notice, now, BACKUP_PARAGRAPH),
        ],
        action: { id: 'about', label: 'How the fallback works' },
      };
  }
};

/** Newest first. */
export const buildInbox = (state: MailboxState, joinedAt: string, now = new Date()): MailItem[] => {
  const mails = [
    ...state.notices.map(notice => noticeMail(notice, now)),
    ...(isDate(joinedAt) ? [welcomeMail(joinedAt, now)] : []),
  ];
  return mails
    .map(mail => ({ ...mail, read: state.readIds.includes(mail.id) }))
    .sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt));
};
