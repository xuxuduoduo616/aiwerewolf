/** Client for the owner's analytics page (`/#/analytics`). Session lives in an HttpOnly cookie. */

export type ExcludeReason = 'owner' | 'test' | 'bot' | null;

export interface CountBucket {
  key: string;
  count: number;
}

export interface PassCohort {
  label: string;
  matches: number;
  matchesWithPass: number;
  matchPassRate: number;
  turnPassRate: number;
  totalPass: number;
  totalTurns: number;
}

export interface RoleWinRate {
  role: string;
  games: number;
  wins: number;
  winRate: number;
}

export interface AnalyticsSummarySlice {
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  uniquePlayers: number;
  guestPlayers: number;
  accountPlayers: number;
  uniqueNetworks: number;
  activeToday: number;
  active7d: number;
  totalVisits: number;
  neverPlayedPlayers: number;
  playersWithFinish: number;
  returningPlayersUtc: number;
  returningPlayersCn: number;
  matchesStarted: number;
  matchesFinished: number;
  matchesAbandoned: number;
  matchesOpen: number;
  hiddenBeforeFinish: number;
  completionRate: number;
  avgRounds: number;
  avgDurationMs: number;
  medianDurationMs: number;
  wins: number;
  losses: number;
  winRate: number;
  roleWinRates: RoleWinRate[];
  replaysOpened: number;
  shareCardsExported: number;
  voiceInputs: number;
  funnel: {
    visits: number;
    enteredLobby: number;
    startedMatches: number;
    finishedMatches: number;
  };
  passCohorts: PassCohort[];
}

export interface TrendBucket {
  key: string;
  visits: number;
  started: number;
  finished: number;
  abandoned: number;
  uniquePlayers: number;
}

export interface AnalyticsBreakdowns {
  byDevice: CountBucket[];
  byOs: CountBucket[];
  byBrowser: CountBucket[];
  byScreen: CountBucket[];
  byCountry: CountBucket[];
  byReferrer: CountBucket[];
  byBoard: CountBucket[];
  byDifficulty: CountBucket[];
  byLanguage: CountBucket[];
  byAbandonPhase: CountBucket[];
  byAbandonReason: CountBucket[];
  byRole: CountBucket[];
  byWinner: CountBucket[];
}

export interface AnalyticsPlayerRow {
  player_key: string;
  is_guest: boolean;
  auth_user_id: string | null;
  account_email: string | null;
  account_username: string | null;
  ip_hash: string | null;
  first_seen_at: string;
  last_seen_at: string;
  visit_count: number;
  first_country: string | null;
  last_country: string | null;
  last_region: string | null;
  last_device_type: string | null;
  last_os_family: string | null;
  last_browser_family: string | null;
  last_screen_bucket: string | null;
  last_language: string | null;
  last_referrer_host: string | null;
  matches_started: number;
  matches_finished: number;
  matches_abandoned: number;
  is_excluded: boolean;
  exclude_reason: ExcludeReason;
  owner_note: string | null;
}

export interface AnalyticsMatchRow {
  match_id: string;
  player_key: string;
  is_guest: boolean;
  account_email: string | null;
  account_username: string | null;
  ip_hash: string | null;
  board_id: string;
  difficulty: string;
  language: string;
  status: 'started' | 'abandoned' | 'finished';
  started_at: string;
  abandoned_at: string | null;
  finished_at: string | null;
  last_phase: string | null;
  abandon_phase: string | null;
  abandon_reason: string | null;
  was_hidden_before_finish: boolean;
  winner: string | null;
  human_role: string | null;
  human_result: string | null;
  rounds: number;
  duration_ms: number;
  speech_send_count: number;
  speech_pass_count: number;
  witch_pass_count: number;
  voice_input_count: number;
  replay_opened_count: number;
  share_card_count: number;
  device_type: string | null;
  os_family: string | null;
  browser_family: string | null;
  country_code: string | null;
  is_excluded: boolean;
}

export interface LegacyGameRecordRow {
  id: string;
  userId: string;
  username: string;
  email: string;
  boardId: string;
  role: string;
  result: 'WIN' | 'LOSE';
  rounds: number;
  createdAt: string;
}

export interface LegacyProfileRow {
  id: string;
  username: string;
  displayName: string;
  email: string;
  createdAt: string;
}

export interface LegacyBlobDay {
  day: string;
  updatedAt: string | null;
  counters: Record<string, number>;
}

export interface AnalyticsDashboardData {
  configured: boolean;
  message?: string;
  generatedAt: string;
  summary?: { all: AnalyticsSummarySlice; realOnly: AnalyticsSummarySlice };
  trends?: {
    all: { daily: TrendBucket[]; weekly: TrendBucket[] };
    realOnly: { daily: TrendBucket[]; weekly: TrendBucket[] };
  };
  breakdowns?: { all: AnalyticsBreakdowns; realOnly: AnalyticsBreakdowns };
  players?: AnalyticsPlayerRow[];
  matches?: AnalyticsMatchRow[];
  legacyGameRecords: LegacyGameRecordRow[];
  legacyProfiles: LegacyProfileRow[];
  legacyBlobs: LegacyBlobDay[];
}

const ENDPOINT = '/.netlify/functions/analytics';
const TIMEOUT_MS = 25_000;

export class AnalyticsAdminError extends Error {
  constructor(readonly code: string) {
    super(MESSAGES[code] ?? 'Request failed.');
  }
}

const MESSAGES: Record<string, string> = {
  UNAUTHORIZED: 'Session expired.',
  WRONG_SECRET: 'Wrong secret.',
  RATE_LIMITED: 'Too many tries. Wait an hour.',
  ANALYTICS_ADMIN_NOT_CONFIGURED: 'ADMIN_TELEMETRY_SECRET is not set.',
  ANALYTICS_DB_NOT_CONFIGURED: 'SUPABASE_SERVICE_ROLE_KEY is not set.',
  OFFLINE: 'Network error.',
};

const request = async <T,>(query: string, body?: object): Promise<T> => {
  let response: Response;
  try {
    response = await fetch(ENDPOINT + query, {
      ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
      credentials: 'same-origin',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new AnalyticsAdminError('OFFLINE');
  }
  const data = await response.json().catch(() => null) as ({ code?: string } & T) | null;
  if (!response.ok || !data) throw new AnalyticsAdminError(data?.code ?? 'UNKNOWN');
  return data;
};

export const fetchDashboard = () => request<AnalyticsDashboardData>('');
export const signInAnalytics = (secret: string) => request<{ ok: true }>('', { action: 'sign-in', secret });
export const signOutAnalytics = () => request<{ ok: true }>('', { action: 'sign-out' });
export const updateAnalyticsPlayer = (
  playerKey: string,
  patch: { isExcluded: boolean; excludeReason: ExcludeReason; ownerNote: string | null },
) => request<{ ok: true }>('', { action: 'update-player', playerKey, ...patch });

export const downloadCsvUrl = (scope: 'matches' | 'players', includeExcluded: boolean) =>
  `${ENDPOINT}?format=csv&scope=${scope}&includeExcluded=${includeExcluded ? '1' : '0'}`;
