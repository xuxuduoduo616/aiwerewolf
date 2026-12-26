'use strict';

// Privacy-safe player & match analytics API + owner console backend (/#/analytics).
// - Stores anonymous player_key (UUID), salted one-way ip_hash (never raw IP),
//   verified auth_user_id for signed-in players (never client-claimed), coarse
//   device/OS/browser/country, match lifecycle, and pass counts. Zero chat text.
// - Owner GET/POST (`sign-in`, `sign-out`, `update-player`) requires
//   ADMIN_TELEMETRY_SECRET (exchanged for an HttpOnly cookie, or Bearer header).
//   Profiles email/username are joined strictly inside the authenticated GET.

const crypto = require('node:crypto');
const {
  dayKey,
  getHeader,
  resolveAllowedOrigin,
  clientIpFromHeaders,
  timingSafeEqualString,
  checkRateLimit,
  readDailyTelemetry,
} = require('./_shared/guardStore.cjs');
const {
  createDeadline,
  createV2Handler,
  HttpBodyError,
  jsonResult,
  methodHeaders,
  rateLimitRefusal,
  readEventBody,
} = require('./_shared/http.cjs');
const { bearerToken, supabaseConfig, verifySupabaseToken } = require('./_shared/supabaseAuth.cjs');
const supabaseAdmin = require('./supabase-admin.cjs');

const REQUEST_TIMEOUT_MS = 20_000;
const MAX_BODY_BYTES = 2 * 1024;
const COOKIE = '__Host-aw-analytics';
const SESSION_SECONDS = 30 * 86_400;
const SIGN_IN_LIMIT = 10;
const SIGN_IN_WINDOW_MS = 60 * 60_000;
const POST_LIMIT = 120;
const POST_WINDOW_MS = 60_000;
const LEGACY_BLOB_DAYS = 31;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COUNTRY_RE = /^[A-Z]{2}$/;
const REGION_RE = /^[A-Z0-9-]{1,12}$/;
const HOST_RE = /^[a-z0-9.-]{1,80}$/;

const ALLOWED_EVENTS = new Set([
  'visit',
  'guest_entered',
  'lobby_entered',
  'match_started',
  'match_abandoned',
  'match_finished',
  'replay_opened',
  'share_card_exported',
  'voice_input_used',
]);
const ALLOWED_BOARDS = new Set(['9-standard', '12-standard']);
const ALLOWED_DIFFICULTIES = new Set(['easy', 'normal', 'hard']);
const ALLOWED_LANGUAGES = new Set(['en', 'zh']);
const ALLOWED_WINNERS = new Set(['VILLAGERS', 'WEREWOLVES']);
const ALLOWED_ROLES = new Set(['Villager', 'Werewolf', 'Seer', 'Witch', 'Hunter', 'Idiot']);
const ALLOWED_RESULTS = new Set(['WIN', 'LOSE']);
const ALLOWED_REASONS = new Set(['leave-game', 'page-hidden', 'superseded']);
const ALLOWED_PHASES = new Set([
  'LOGIN', 'LOBBY', 'NIGHT_START', 'NIGHT_WEREWOLVES', 'NIGHT_SEER', 'NIGHT_WITCH',
  'DAY_ANNOUNCE', 'DAY_HUNTER_CHECK', 'DAY_HUNTER_SHOT', 'DAY_DISCUSSION',
  'DAY_VOTING', 'GAME_OVER', 'SUPERSEDED', 'UNKNOWN',
]);
const ALLOWED_DEVICES = new Set(['mobile', 'tablet', 'desktop', 'unknown']);
const ALLOWED_OS = new Set(['ios', 'android', 'macos', 'windows', 'linux', 'chromeos', 'other']);
const ALLOWED_BROWSERS = new Set(['chrome', 'safari', 'firefox', 'edge', 'other']);
const ALLOWED_SCREENS = new Set(['small', 'medium', 'large', 'unknown']);
const ALLOWED_EXCLUDE_REASONS = new Set(['owner', 'test', 'bot']);
const ALLOWED_EVENT_FIELDS = new Set([
  'event', 'playerKey', 'matchId', 'isGuest',
  'boardId', 'difficulty', 'language', 'phase', 'reason',
  'winner', 'humanRole', 'humanResult', 'rounds', 'durationMs',
  'speechSendCount', 'speechPassCount', 'witchPassCount', 'voiceInputCount',
  'wasHiddenBeforeFinish',
  'deviceType', 'osFamily', 'browserFamily', 'screenBucket', 'referrerHost',
]);

const adminSecret = () => {
  const secret = String(process.env.ADMIN_TELEMETRY_SECRET || '').trim();
  return secret.length >= 16 ? secret : '';
};

const ipHashSalt = () => {
  const salt = String(
    process.env.GUARD_RATE_LIMIT_SECRET
    || process.env.SESSION_TOKEN_SECRET
    || process.env.ADMIN_TELEMETRY_SECRET
    || '',
  ).trim();
  return salt.length >= 16 ? salt : '';
};

const hashIp = (rawIp) => {
  const salt = ipHashSalt();
  if (!salt || !rawIp || rawIp === 'unknown') return null;
  return crypto.createHmac('sha256', salt).update(`aw-net-v1\0${rawIp}`).digest('hex').slice(0, 12);
};

const sign = (expires, secret) =>
  crypto.createHmac('sha256', secret).update(`aiwerewolf-analytics-v1\0${expires}`).digest('base64url');
const cookieHeader = (value, maxAge) =>
  `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;

const isSignedIn = (headers, secret) => {
  if (!secret) return false;
  const authHeader = getHeader(headers, 'authorization');
  const bearer = /^Bearer\s+([^\s]+)$/.exec(authHeader)?.[1] || '';
  if (bearer && timingSafeEqualString(bearer, secret)) return true;
  const value = getHeader(headers, 'cookie')
    .split(/;\s*/)
    .find(part => part.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  const [, expires, signature] = /^(\d{10})\.([\w-]{43})$/.exec(value || '') || [];
  return Boolean(expires) && Number(expires) * 1000 > Date.now() && timingSafeEqualString(signature, sign(expires, secret));
};

const boundedInt = (value, max) => {
  if (value === undefined || value === null) return 0;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Math.min(max, Math.floor(value));
};

const extractGeo = (event) => {
  const rawCountry = String(event.geo?.country?.code || getHeader(event.headers, 'x-country') || '').trim().toUpperCase();
  const rawRegion = String(event.geo?.subdivision?.code || '').trim().toUpperCase();
  return {
    countryCode: COUNTRY_RE.test(rawCountry) ? rawCountry : null,
    regionCode: REGION_RE.test(rawRegion) ? rawRegion : null,
  };
};

function sanitizeAnalyticsPayload(rawBody, event = {}) {
  if (typeof rawBody !== 'string' || !rawBody || Buffer.byteLength(rawBody, 'utf8') > MAX_BODY_BYTES) {
    return null;
  }
  let parsed;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const keys = Object.keys(parsed);
  if (keys.length === 0 || !keys.every(key => ALLOWED_EVENT_FIELDS.has(key))) return null;
  if (!ALLOWED_EVENTS.has(parsed.event)) return null;
  if (typeof parsed.playerKey !== 'string' || !UUID_RE.test(parsed.playerKey)) return null;
  if (parsed.matchId !== undefined && (typeof parsed.matchId !== 'string' || !UUID_RE.test(parsed.matchId))) return null;
  if (parsed.isGuest !== undefined && typeof parsed.isGuest !== 'boolean') return null;
  if (parsed.boardId !== undefined && !ALLOWED_BOARDS.has(parsed.boardId)) return null;
  if (parsed.difficulty !== undefined && !ALLOWED_DIFFICULTIES.has(parsed.difficulty)) return null;
  if (parsed.language !== undefined && !ALLOWED_LANGUAGES.has(parsed.language)) return null;
  if (parsed.phase !== undefined && !ALLOWED_PHASES.has(parsed.phase)) return null;
  if (parsed.reason !== undefined && !ALLOWED_REASONS.has(parsed.reason)) return null;
  if (parsed.winner !== undefined && !ALLOWED_WINNERS.has(parsed.winner)) return null;
  if (parsed.humanRole !== undefined && !ALLOWED_ROLES.has(parsed.humanRole)) return null;
  if (parsed.humanResult !== undefined && !ALLOWED_RESULTS.has(parsed.humanResult)) return null;
  if (parsed.wasHiddenBeforeFinish !== undefined && typeof parsed.wasHiddenBeforeFinish !== 'boolean') return null;
  if (parsed.deviceType !== undefined && !ALLOWED_DEVICES.has(parsed.deviceType)) return null;
  if (parsed.osFamily !== undefined && !ALLOWED_OS.has(parsed.osFamily)) return null;
  if (parsed.browserFamily !== undefined && !ALLOWED_BROWSERS.has(parsed.browserFamily)) return null;
  if (parsed.screenBucket !== undefined && !ALLOWED_SCREENS.has(parsed.screenBucket)) return null;

  const rounds = boundedInt(parsed.rounds, 100);
  const durationMs = boundedInt(parsed.durationMs, 86_400_000);
  const speechSendCount = boundedInt(parsed.speechSendCount, 500);
  const speechPassCount = boundedInt(parsed.speechPassCount, 500);
  const witchPassCount = boundedInt(parsed.witchPassCount, 100);
  const voiceInputCount = boundedInt(parsed.voiceInputCount, 500);
  if ([rounds, durationMs, speechSendCount, speechPassCount, witchPassCount, voiceInputCount].some(v => v === null)) {
    return null;
  }

  let referrerHost = 'direct';
  if (typeof parsed.referrerHost === 'string' && parsed.referrerHost.trim()) {
    const cleaned = parsed.referrerHost.trim().toLowerCase().replace(/^www\./, '');
    if (HOST_RE.test(cleaned)) referrerHost = cleaned;
  }

  const { countryCode, regionCode } = extractGeo(event);
  const ipHash = hashIp(clientIpFromHeaders(event.headers, event.platformIp));

  return {
    event: parsed.event,
    playerKey: parsed.playerKey.toLowerCase(),
    ...(parsed.matchId ? { matchId: parsed.matchId.toLowerCase() } : {}),
    isGuest: parsed.isGuest !== false,
    ...(parsed.boardId ? { boardId: parsed.boardId } : {}),
    ...(parsed.difficulty ? { difficulty: parsed.difficulty } : {}),
    language: parsed.language || 'en',
    ...(parsed.phase ? { phase: parsed.phase } : {}),
    ...(parsed.reason ? { reason: parsed.reason } : {}),
    ...(parsed.winner ? { winner: parsed.winner } : {}),
    ...(parsed.humanRole ? { humanRole: parsed.humanRole } : {}),
    ...(parsed.humanResult ? { humanResult: parsed.humanResult } : {}),
    rounds,
    durationMs,
    speechSendCount,
    speechPassCount,
    witchPassCount,
    voiceInputCount,
    wasHiddenBeforeFinish: Boolean(parsed.wasHiddenBeforeFinish),
    deviceType: parsed.deviceType || 'unknown',
    osFamily: parsed.osFamily || 'other',
    browserFamily: parsed.browserFamily || 'other',
    screenBucket: parsed.screenBucket || 'unknown',
    referrerHost,
    ...(countryCode ? { countryCode } : {}),
    ...(regionCode ? { regionCode } : {}),
    ...(ipHash ? { ipHash } : {}),
  };
}

const toDateKey = (iso, tzOffsetHours = 0) => {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  return new Date(ms + tzOffsetHours * 3_600_000).toISOString().slice(0, 10);
};

const isoWeekStart = (dateStr) => {
  if (!dateStr) return '';
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() - day + 1);
  return d.toISOString().slice(0, 10);
};

const medianOf = (values) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
};

const countBy = (rows, picker) => {
  const map = {};
  for (const row of rows) {
    const key = picker(row) || 'unknown';
    map[key] = (map[key] || 0) + 1;
  }
  return Object.entries(map)
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
};

const summarizeSlice = (players, matches, events) => {
  const finished = matches.filter(m => m.status === 'finished');
  const abandoned = matches.filter(m => m.status === 'abandoned');
  const startedOnly = matches.filter(m => m.status === 'started');
  const totalVisits = players.reduce((acc, p) => acc + (p.visit_count || 0), 0);
  const neverPlayedPlayers = players.filter(p => (p.matches_started || 0) === 0).length;
  const playersWithFinish = new Set(finished.map(m => m.player_key));
  const guestPlayers = players.filter(p => p.is_guest).length;
  const accountPlayers = players.filter(p => !p.is_guest).length;
  const uniqueNetworks = new Set(players.map(p => p.ip_hash).filter(Boolean)).size;

  const todayCn = toDateKey(new Date().toISOString(), 8);
  const sevenDaysAgoMs = Date.now() - 7 * 86_400_000;
  const activeToday = players.filter(p => toDateKey(p.last_seen_at, 8) === todayCn).length;
  const active7d = players.filter(p => Date.parse(p.last_seen_at) >= sevenDaysAgoMs).length;

  const daysUtcByPlayer = new Map();
  const daysCnByPlayer = new Map();
  for (const m of finished) {
    const stamp = m.finished_at || m.started_at;
    const dUtc = toDateKey(stamp, 0);
    const dCn = toDateKey(stamp, 8);
    if (!daysUtcByPlayer.has(m.player_key)) daysUtcByPlayer.set(m.player_key, new Set());
    if (!daysCnByPlayer.has(m.player_key)) daysCnByPlayer.set(m.player_key, new Set());
    if (dUtc) daysUtcByPlayer.get(m.player_key).add(dUtc);
    if (dCn) daysCnByPlayer.get(m.player_key).add(dCn);
  }
  const returningPlayersUtc = [...daysUtcByPlayer.values()].filter(s => s.size >= 2).length;
  const returningPlayersCn = [...daysCnByPlayer.values()].filter(s => s.size >= 2).length;

  const roundsRows = finished.filter(m => m.rounds > 0);
  const durationValues = finished.filter(m => m.duration_ms > 0).map(m => m.duration_ms);
  const avgRounds = roundsRows.length
    ? Math.round((roundsRows.reduce((s, m) => s + m.rounds, 0) / roundsRows.length) * 10) / 10
    : 0;
  const avgDurationMs = durationValues.length
    ? Math.round(durationValues.reduce((s, v) => s + v, 0) / durationValues.length)
    : 0;
  const medianDurationMs = medianOf(durationValues);

  const wins = finished.filter(m => m.human_result === 'WIN').length;
  const losses = finished.filter(m => m.human_result === 'LOSE').length;
  const winRate = wins + losses > 0 ? Math.round((wins / (wins + losses)) * 1000) / 10 : 0;

  const roleStatsMap = new Map();
  for (const m of finished) {
    if (!m.human_role || !m.human_result) continue;
    const entry = roleStatsMap.get(m.human_role) || { role: m.human_role, games: 0, wins: 0 };
    entry.games += 1;
    if (m.human_result === 'WIN') entry.wins += 1;
    roleStatsMap.set(m.human_role, entry);
  }
  const roleWinRates = [...roleStatsMap.values()]
    .map(r => ({ ...r, winRate: Math.round((r.wins / r.games) * 1000) / 10 }))
    .sort((a, b) => b.games - a.games || a.role.localeCompare(b.role));

  const finishedByPlayer = new Map();
  for (const m of finished) {
    if (!finishedByPlayer.has(m.player_key)) finishedByPlayer.set(m.player_key, []);
    finishedByPlayer.get(m.player_key).push(m);
  }
  const cohorts = {
    1: { gameOrder: 1, matches: 0, matchesWithPass: 0, totalPass: 0, totalTurns: 0 },
    2: { gameOrder: 2, matches: 0, matchesWithPass: 0, totalPass: 0, totalTurns: 0 },
    3: { gameOrder: 3, matches: 0, matchesWithPass: 0, totalPass: 0, totalTurns: 0 },
  };
  for (const list of finishedByPlayer.values()) {
    list.sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at));
    list.forEach((m, index) => {
      const slot = index === 0 ? 1 : index === 1 ? 2 : 3;
      const passes = (m.speech_pass_count || 0);
      const turns = passes + (m.speech_send_count || 0);
      cohorts[slot].matches += 1;
      if (passes > 0) cohorts[slot].matchesWithPass += 1;
      cohorts[slot].totalPass += passes;
      cohorts[slot].totalTurns += turns;
    });
  }
  const passCohorts = [1, 2, 3].map(slot => {
    const c = cohorts[slot];
    return {
      label: slot === 3 ? 'Game 3+' : `Game ${slot}`,
      matches: c.matches,
      matchesWithPass: c.matchesWithPass,
      matchPassRate: c.matches ? Math.round((c.matchesWithPass / c.matches) * 1000) / 10 : 0,
      turnPassRate: c.totalTurns ? Math.round((c.totalPass / c.totalTurns) * 1000) / 10 : 0,
      totalPass: c.totalPass,
      totalTurns: c.totalTurns,
    };
  });

  const timestamps = [
    ...players.map(p => p.first_seen_at),
    ...matches.map(m => m.started_at),
  ].filter(Boolean).sort();

  const lobbyEvents = events.filter(e => e.event_type === 'lobby_entered' || e.event_type === 'guest_entered').length;
  const startedCount = matches.length;
  const finishedCount = finished.length;
  const abandonedCount = abandoned.length;

  return {
    firstSeenAt: timestamps[0] || null,
    lastSeenAt: timestamps.at(-1) || null,
    uniquePlayers: players.length,
    guestPlayers,
    accountPlayers,
    uniqueNetworks,
    activeToday,
    active7d,
    totalVisits,
    neverPlayedPlayers,
    playersWithFinish: playersWithFinish.size,
    returningPlayersUtc,
    returningPlayersCn,
    matchesStarted: startedCount,
    matchesFinished: finishedCount,
    matchesAbandoned: abandonedCount,
    matchesOpen: startedOnly.length,
    hiddenBeforeFinish: finished.filter(m => m.was_hidden_before_finish).length,
    completionRate: startedCount ? Math.round((finishedCount / startedCount) * 1000) / 10 : 0,
    avgRounds,
    avgDurationMs,
    medianDurationMs,
    wins,
    losses,
    winRate,
    roleWinRates,
    replaysOpened: matches.reduce((s, m) => s + (m.replay_opened_count || 0), 0),
    shareCardsExported: matches.reduce((s, m) => s + (m.share_card_count || 0), 0),
    voiceInputs: matches.reduce((s, m) => s + (m.voice_input_count || 0), 0),
    funnel: {
      visits: totalVisits,
      enteredLobby: lobbyEvents,
      startedMatches: startedCount,
      finishedMatches: finishedCount,
    },
    passCohorts,
  };
};

const buildTrends = (matches, events) => {
  const dailyMap = new Map();
  const weeklyMap = new Map();
  const ensure = (map, key) => {
    if (!map.has(key)) map.set(key, { key, visits: 0, started: 0, finished: 0, abandoned: 0, players: new Set() });
    return map.get(key);
  };
  for (const e of events) {
    if (e.event_type !== 'visit') continue;
    const d = toDateKey(e.occurred_at, 8);
    if (!d) continue;
    ensure(dailyMap, d).visits += 1;
    ensure(weeklyMap, isoWeekStart(d)).visits += 1;
  }
  for (const m of matches) {
    const d = toDateKey(m.started_at, 8);
    if (!d) continue;
    const db = ensure(dailyMap, d);
    db.started += 1;
    db.players.add(m.player_key);
    if (m.status === 'finished') db.finished += 1;
    if (m.status === 'abandoned') db.abandoned += 1;

    const wb = ensure(weeklyMap, isoWeekStart(d));
    wb.started += 1;
    wb.players.add(m.player_key);
    if (m.status === 'finished') wb.finished += 1;
    if (m.status === 'abandoned') wb.abandoned += 1;
  }
  const format = map => [...map.values()]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map(b => ({ key: b.key, visits: b.visits, started: b.started, finished: b.finished, abandoned: b.abandoned, uniquePlayers: b.players.size }));
  return { daily: format(dailyMap).slice(-30), weekly: format(weeklyMap) };
};

const buildBreakdowns = (players, matches) => ({
  byDevice: countBy(players, p => p.last_device_type),
  byOs: countBy(players, p => p.last_os_family),
  byBrowser: countBy(players, p => p.last_browser_family),
  byScreen: countBy(players, p => p.last_screen_bucket),
  byCountry: countBy(players, p => p.last_country || 'Unknown'),
  byReferrer: countBy(players, p => p.last_referrer_host || 'direct'),
  byBoard: countBy(matches, m => m.board_id),
  byDifficulty: countBy(matches, m => m.difficulty),
  byLanguage: countBy(matches, m => m.language),
  byAbandonPhase: countBy(matches.filter(m => m.status === 'abandoned'), m => m.abandon_phase),
  byAbandonReason: countBy(matches.filter(m => m.status === 'abandoned'), m => m.abandon_reason),
  byRole: countBy(matches.filter(m => m.human_role), m => m.human_role),
  byWinner: countBy(matches.filter(m => m.winner), m => m.winner),
});

const csvEscape = (value) => {
  const str = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replaceAll('"', '""')}"`;
};

const toCsv = (headers, rows) =>
  [headers.map(csvEscape).join(','), ...rows.map(row => row.map(csvEscape).join(','))].join('\n');

const readLegacyBlobs = async (access) => {
  const days = [];
  const todayMs = Date.now();
  const keys = Array.from({ length: LEGACY_BLOB_DAYS }, (_, i) => dayKey(new Date(todayMs - i * 86_400_000)));
  const results = await Promise.allSettled(keys.map(day => readDailyTelemetry({ ...access, day })));
  for (const res of results) {
    if (res.status !== 'fulfilled') continue;
    const item = res.value;
    if (item && item.counters && Object.keys(item.counters).length > 0) {
      days.push({
        day: item.day,
        updatedAt: item.updatedAt,
        counters: item.counters,
      });
    }
  }
  return days.sort((a, b) => a.day.localeCompare(b.day));
};

const loadLegacyData = async (client) => {
  if (!client) return { records: [], profiles: [], profileMap: new Map() };
  const [recRes, profRes] = await Promise.all([
    client.from('game_records').select('id,user_id,board_id,role,result,rounds,created_at').order('created_at', { ascending: false }).limit(200),
    client.from('profiles').select('id,username,display_name,email,created_at').order('created_at', { ascending: false }).limit(200),
  ]);
  const profiles = (profRes.data || []).map(p => ({
    id: p.id,
    username: p.username,
    displayName: p.display_name,
    email: p.email,
    createdAt: p.created_at,
  }));
  const profileMap = new Map(profiles.map(p => [p.id, p]));
  const records = (recRes.data || []).map(r => {
    const p = profileMap.get(r.user_id);
    return {
      id: r.id,
      userId: r.user_id,
      username: p?.username || '—',
      email: p?.email || '—',
      boardId: r.board_id,
      role: r.role,
      result: r.result,
      rounds: r.rounds,
      createdAt: r.created_at,
    };
  });
  return { records, profiles, profileMap };
};

const buildDashboard = async (event, access) => {
  const client = supabaseAdmin.getAdminClient();
  const legacyBlobs = await readLegacyBlobs(access);

  if (!client) {
    return jsonResult(200, {
      configured: false,
      message: 'SUPABASE_SERVICE_ROLE_KEY is not set on Netlify yet.',
      generatedAt: new Date().toISOString(),
      legacyBlobs,
      legacyGameRecords: [],
      legacyProfiles: [],
    });
  }

  const [playersRes, matchesRes, eventsRes, legacy] = await Promise.all([
    client.from('analytics_players').select('*').order('last_seen_at', { ascending: false }).limit(500),
    client.from('analytics_matches').select('*').order('started_at', { ascending: false }).limit(1500),
    client.from('analytics_events').select('id,player_key,match_id,event_type,phase,reason,device_type,country_code,ip_hash,is_guest,is_excluded,occurred_at').order('occurred_at', { ascending: false }).limit(2000),
    loadLegacyData(client),
  ]);

  if (playersRes.error || matchesRes.error || eventsRes.error) {
    return jsonResult(503, { code: 'ANALYTICS_QUERY_FAILED' });
  }

  const attachAccount = row => {
    const profile = row.auth_user_id ? legacy.profileMap.get(row.auth_user_id) : null;
    return {
      ...row,
      account_email: profile?.email || null,
      account_username: profile?.username || null,
    };
  };

  const players = (playersRes.data || []).map(attachAccount);
  const matches = (matchesRes.data || []).map(attachAccount);
  const events = eventsRes.data || [];

  const params = event.queryStringParameters || {};
  if (params.format === 'csv') {
    const scope = params.scope === 'players' ? 'players' : 'matches';
    const includeExcluded = params.includeExcluded === '1';
    const rowsSource = scope === 'players'
      ? (includeExcluded ? players : players.filter(p => !p.is_excluded))
      : (includeExcluded ? matches : matches.filter(m => !m.is_excluded));
    const csv = scope === 'players'
      ? toCsv(
        ['player_key', 'is_guest', 'account_email', 'account_username', 'ip_hash', 'is_excluded', 'exclude_reason', 'owner_note', 'first_seen_at', 'last_seen_at', 'visit_count', 'matches_started', 'matches_finished', 'matches_abandoned', 'last_country', 'last_device_type', 'last_os_family', 'last_browser_family', 'last_referrer_host'],
        rowsSource.map(p => [p.player_key, p.is_guest, p.account_email, p.account_username, p.ip_hash, p.is_excluded, p.exclude_reason, p.owner_note, p.first_seen_at, p.last_seen_at, p.visit_count, p.matches_started, p.matches_finished, p.matches_abandoned, p.last_country, p.last_device_type, p.last_os_family, p.last_browser_family, p.last_referrer_host]),
      )
      : toCsv(
        ['match_id', 'player_key', 'is_guest', 'account_email', 'ip_hash', 'is_excluded', 'status', 'board_id', 'difficulty', 'language', 'started_at', 'abandoned_at', 'finished_at', 'abandon_phase', 'abandon_reason', 'was_hidden_before_finish', 'winner', 'human_role', 'human_result', 'rounds', 'duration_ms', 'speech_send_count', 'speech_pass_count', 'witch_pass_count', 'voice_input_count', 'replay_opened_count', 'device_type', 'os_family', 'browser_family', 'country_code'],
        rowsSource.map(m => [m.match_id, m.player_key, m.is_guest, m.account_email, m.ip_hash, m.is_excluded, m.status, m.board_id, m.difficulty, m.language, m.started_at, m.abandoned_at, m.finished_at, m.abandon_phase, m.abandon_reason, m.was_hidden_before_finish, m.winner, m.human_role, m.human_result, m.rounds, m.duration_ms, m.speech_send_count, m.speech_pass_count, m.witch_pass_count, m.voice_input_count, m.replay_opened_count, m.device_type, m.os_family, m.browser_family, m.country_code]),
      );
    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="aiwerewolf-${scope}-${dayKey()}.csv"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
      body: csv,
    };
  }

  const realPlayers = players.filter(p => !p.is_excluded);
  const realMatches = matches.filter(m => !m.is_excluded);
  const realEvents = events.filter(e => !e.is_excluded);

  return jsonResult(200, {
    configured: true,
    generatedAt: new Date().toISOString(),
    summary: {
      all: summarizeSlice(players, matches, events),
      realOnly: summarizeSlice(realPlayers, realMatches, realEvents),
    },
    trends: {
      all: buildTrends(matches, events),
      realOnly: buildTrends(realMatches, realEvents),
    },
    breakdowns: {
      all: buildBreakdowns(players, matches),
      realOnly: buildBreakdowns(realPlayers, realMatches),
    },
    players: players.slice(0, 200),
    matches: matches.slice(0, 200),
    recentEvents: events.slice(0, 100),
    legacyGameRecords: legacy.records,
    legacyProfiles: legacy.profiles,
    legacyBlobs,
  });
};

const handleOwnerAction = async (event, body, access, secret) => {
  if (body.action === 'sign-in') {
    const rate = await checkRateLimit({
      ...access,
      scope: 'analytics-sign-in',
      identifier: clientIpFromHeaders(event.headers, event.platformIp),
      limit: SIGN_IN_LIMIT,
      windowMs: SIGN_IN_WINDOW_MS,
      onStoreError: 'fail-closed',
    });
    const refusal = rateLimitRefusal(rate);
    if (refusal) return refusal;
    if (typeof body.secret !== 'string' || !timingSafeEqualString(body.secret.trim(), secret)) {
      return jsonResult(401, { code: 'WRONG_SECRET' });
    }
    const expires = String(Math.floor(Date.now() / 1000) + SESSION_SECONDS);
    return jsonResult(200, { ok: true }, { 'Set-Cookie': cookieHeader(`${expires}.${sign(expires, secret)}`, SESSION_SECONDS) });
  }
  if (body.action === 'sign-out') {
    return jsonResult(200, { ok: true }, { 'Set-Cookie': cookieHeader('', 0) });
  }
  if (!isSignedIn(event.headers, secret)) return jsonResult(401, { code: 'UNAUTHORIZED' });

  if (body.action === 'update-player') {
    const client = supabaseAdmin.getAdminClient();
    if (!client) return jsonResult(503, { code: 'ANALYTICS_DB_NOT_CONFIGURED' });
    const playerKey = typeof body.playerKey === 'string' ? body.playerKey.trim().toLowerCase() : '';
    if (!UUID_RE.test(playerKey)) return jsonResult(400, { code: 'INVALID_PLAYER_KEY' });
    const isExcluded = Boolean(body.isExcluded);
    const reason = isExcluded && ALLOWED_EXCLUDE_REASONS.has(body.excludeReason) ? body.excludeReason : null;
    const ownerNote = typeof body.ownerNote === 'string' && body.ownerNote.trim()
      ? body.ownerNote.trim().slice(0, 120)
      : null;
    const nowIso = new Date().toISOString();

    const [pUpd, mUpd, eUpd] = await Promise.all([
      client.from('analytics_players').update({ is_excluded: isExcluded, exclude_reason: reason, owner_note: ownerNote, updated_at: nowIso }).eq('player_key', playerKey),
      client.from('analytics_matches').update({ is_excluded: isExcluded, updated_at: nowIso }).eq('player_key', playerKey),
      client.from('analytics_events').update({ is_excluded: isExcluded }).eq('player_key', playerKey),
    ]);
    if (pUpd.error || mUpd.error || eUpd.error) return jsonResult(503, { code: 'ANALYTICS_UPDATE_FAILED' });
    return jsonResult(200, { ok: true, playerKey, isExcluded, excludeReason: reason, ownerNote });
  }

  return jsonResult(400, { code: 'UNKNOWN_ACTION' });
};

const resolveVerifiedUserId = async (event, signal) => {
  const token = bearerToken(event.headers);
  if (!token) return null;
  const config = supabaseConfig();
  if (!config) return null;
  const checked = await verifySupabaseToken({ config, token, signal });
  if (checked.user && !checked.user.isAnonymous) return checked.user.id;
  return null;
};

const handleEvent = async (event = {}) => {
  const method = String(event.httpMethod || 'GET').toUpperCase();
  const secret = adminSecret();
  const deadline = createDeadline(REQUEST_TIMEOUT_MS, event.signal);
  const access = { deadlineMs: deadline.deadlineMs, signal: deadline.signal };

  try {
    if (method === 'OPTIONS') {
      const origin = resolveAllowedOrigin(event.headers, [], { targetOrigin: event.targetOrigin });
      if (!origin) return jsonResult(403, { code: 'FORBIDDEN_ORIGIN' });
      return {
        statusCode: 204,
        headers: {
          Vary: 'Origin',
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        },
        body: '',
      };
    }

    if (method === 'GET') {
      if (!secret) return jsonResult(503, { code: 'ANALYTICS_ADMIN_NOT_CONFIGURED' });
      if (!isSignedIn(event.headers, secret)) return jsonResult(401, { code: 'UNAUTHORIZED' });
      return await buildDashboard(event, access);
    }

    if (method !== 'POST') {
      return jsonResult(405, { code: 'METHOD_NOT_ALLOWED' }, methodHeaders('GET', 'POST', 'OPTIONS'));
    }

    const origin = resolveAllowedOrigin(event.headers, [], { targetOrigin: event.targetOrigin });
    if (!origin) return jsonResult(403, { code: 'FORBIDDEN_ORIGIN' });

    const rawBody = await readEventBody(event, MAX_BODY_BYTES, deadline.signal);
    let parsed;
    try { parsed = JSON.parse(rawBody); } catch { return jsonResult(400, { code: 'INVALID_JSON' }); }

    if (parsed && typeof parsed === 'object' && typeof parsed.action === 'string') {
      if (!secret) return jsonResult(503, { code: 'ANALYTICS_ADMIN_NOT_CONFIGURED' });
      return await handleOwnerAction(event, parsed, access, secret);
    }

    const payload = sanitizeAnalyticsPayload(rawBody, event);
    if (!payload) return jsonResult(400, { code: 'INVALID_EVENT' });

    const rl = await checkRateLimit({
      ...access,
      scope: 'analytics-post',
      identifier: clientIpFromHeaders(event.headers, event.platformIp),
      limit: POST_LIMIT,
      windowMs: POST_WINDOW_MS,
      onStoreError: 'fallback',
    });
    if (!rl.allowed) {
      return jsonResult(429, { code: 'RATE_LIMITED' }, { 'Retry-After': String(Math.max(1, Math.ceil((rl.resetAt - Date.now()) / 1000) || 1)) });
    }

    const client = supabaseAdmin.getAdminClient();
    if (!client) return jsonResult(202, { ok: false, code: 'ANALYTICS_DB_NOT_CONFIGURED' });

    const authUserId = await resolveVerifiedUserId(event, deadline.signal);
    const enriched = authUserId ? { ...payload, authUserId, isGuest: false } : payload;

    const { error } = await client.rpc('record_analytics_event', { p_payload: enriched });
    if (error) return jsonResult(503, { code: 'ANALYTICS_WRITE_FAILED' });
    return { statusCode: 204, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, body: '' };
  } catch (error) {
    if (error instanceof HttpBodyError) return jsonResult(error.status, { code: error.code });
    if (deadline.signal.aborted) return jsonResult(504, { code: 'REQUEST_TIMEOUT' });
    return jsonResult(503, { code: 'ANALYTICS_UNAVAILABLE' });
  } finally {
    deadline.dispose();
  }
};

exports.default = createV2Handler(handleEvent);
exports.handleEvent = handleEvent;
exports.sanitizeAnalyticsPayload = sanitizeAnalyticsPayload;
