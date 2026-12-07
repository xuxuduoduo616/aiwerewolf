'use strict';

// Privacy-safe anonymous daily aggregate telemetry backed by Netlify Blobs.
// - POST accepts only allowlisted enum payloads. Rate limiting uses a separate
//   keyed identifier whose lifetime is scoped by the guard store.
// - GET returns daily aggregates ONLY to an authenticated owner carrying
//   `Authorization: Bearer <ADMIN_TELEMETRY_SECRET>`.

const {
  dayKey,
  getHeader,
  resolveAllowedOrigin,
  clientIpFromHeaders,
  timingSafeEqualString,
  checkRateLimit,
  incrementDailyTelemetry,
  readDailyTelemetry,
} = require('./_shared/guardStore.cjs');
const { createDeadline, HttpBodyError, readBoundedBody, requestHeaders, methodHeaders, retryAfter } = require('./_shared/http.cjs');

const ALLOWED_EVENTS = new Set([
  'match_started',
  'match_finished',
  'match_abandoned',
  'replay_opened',
  'share_card_exported',
  'voice_input_used',
]);
const ALLOWED_BOARDS = new Set(['9-standard', '12-standard']);
const ALLOWED_DIFFICULTIES = new Set(['easy', 'normal', 'hard']);
const ALLOWED_LANGUAGES = new Set(['en', 'zh']);
const ALLOWED_WINNERS = new Set(['VILLAGERS', 'WEREWOLVES']);
const ALLOWED_REASONS = new Set(['leave-game', 'page-hidden', 'superseded']);
const ALLOWED_PHASES = new Set([
  'LOGIN', 'LOBBY', 'NIGHT_START', 'NIGHT_WEREWOLVES', 'NIGHT_SEER', 'NIGHT_WITCH',
  'DAY_ANNOUNCE', 'DAY_HUNTER_CHECK', 'DAY_HUNTER_SHOT', 'DAY_DISCUSSION',
  'DAY_VOTING', 'GAME_OVER', 'SUPERSEDED', 'UNKNOWN',
]);
const ALLOWED_FIELDS = new Set([
  'event', 'boardId', 'difficulty', 'language', 'isGuest', 'phase', 'reason', 'winner',
]);
const POST_RATE_LIMIT = 60;
const POST_RATE_WINDOW_MS = 60 * 1000;
const MAX_BODY_BYTES = 1024;

const headersFor = (allowedOrigin) => ({
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  ...(allowedOrigin ? {
    Vary: 'Origin',
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  } : {}),
});

function parseTelemetryPayload(rawBody) {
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
  if (keys.length === 0 || !keys.every(key => ALLOWED_FIELDS.has(key))) return null;
  if (!ALLOWED_EVENTS.has(parsed.event)) return null;

  if (parsed.boardId !== undefined && !ALLOWED_BOARDS.has(parsed.boardId)) return null;
  if (parsed.difficulty !== undefined && !ALLOWED_DIFFICULTIES.has(parsed.difficulty)) return null;
  if (parsed.language !== undefined && !ALLOWED_LANGUAGES.has(parsed.language)) return null;
  if (parsed.isGuest !== undefined && typeof parsed.isGuest !== 'boolean') return null;
  if (parsed.phase !== undefined && !ALLOWED_PHASES.has(parsed.phase)) return null;
  if (parsed.reason !== undefined && !ALLOWED_REASONS.has(parsed.reason)) return null;
  if (parsed.winner !== undefined && !ALLOWED_WINNERS.has(parsed.winner)) return null;

  return parsed;
}

function buildCounters(payload) {
  const counters = { [payload.event]: 1 };
  if (payload.isGuest === true) counters[`${payload.event}:guest`] = 1;
  if (payload.isGuest === false) counters[`${payload.event}:account`] = 1;
  if (payload.boardId) counters[`board:${payload.boardId}:${payload.event}`] = 1;
  if (payload.difficulty) counters[`difficulty:${payload.difficulty}:${payload.event}`] = 1;
  if (payload.language) counters[`lang:${payload.language}:${payload.event}`] = 1;
  if (payload.event === 'match_abandoned' && payload.phase) {
    counters[`abandoned_phase:${payload.phase}`] = 1;
  }
  if (payload.event === 'match_abandoned' && payload.reason) {
    counters[`abandoned_reason:${payload.reason}`] = 1;
  }
  if (payload.event === 'match_finished' && payload.winner) {
    counters[`winner:${payload.winner}`] = 1;
  }
  return counters;
}

const errorResult = (statusCode, code, headers) => ({ statusCode, headers, body: JSON.stringify({ code }) });

const handleEvent = async (event = {}) => {
  const method = String(event.httpMethod || 'GET').toUpperCase();
  const deadline = createDeadline(8_000, event.signal);
  try {
    return await handleRequest(event, method, deadline);
  } finally {
    deadline.dispose();
  }
};

const handleRequest = async (event, method, { deadlineMs, signal }) => {
  const guardOptions = { deadlineMs, signal, onStoreError: 'throw' };
  // Owner read-only summary endpoint (authenticated by ADMIN_TELEMETRY_SECRET,
  // works from CLI / curl without requiring browser Origin).
  if (method === 'GET') {
    const headers = headersFor(null);
    const adminSecret = String(process.env.ADMIN_TELEMETRY_SECRET || '').trim();
    if (adminSecret.length < 16) {
      return { statusCode: 503, headers, body: JSON.stringify({ code: 'TELEMETRY_ADMIN_NOT_CONFIGURED' }) };
    }
    const authHeader = getHeader(event.headers, 'authorization');
    const bearer = /^Bearer\s+([^\s]+)$/.exec(authHeader)?.[1] || '';
    if (!timingSafeEqualString(bearer, adminSecret)) {
      return { statusCode: 401, headers, body: JSON.stringify({ code: 'UNAUTHORIZED' }) };
    }
    let requestedDay = dayKey();
    const rawDay = event.queryStringParameters?.day;
    if (typeof rawDay === 'string' && rawDay) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDay)) {
        return { statusCode: 400, headers, body: JSON.stringify({ code: 'INVALID_DAY' }) };
      }
      requestedDay = rawDay;
    }
    try {
      const summary = await readDailyTelemetry({ ...guardOptions, day: requestedDay });
      return { statusCode: 200, headers, body: JSON.stringify(summary) };
    } catch {
      return errorResult(503, 'GUARD_STORE_UNAVAILABLE', headers);
    }
  }

  const allowedOrigin = resolveAllowedOrigin(event.headers, [], { targetOrigin: event.targetOrigin });
  const headers = headersFor(allowedOrigin);
  if (!allowedOrigin) {
    return { statusCode: 403, headers, body: JSON.stringify({ code: 'FORBIDDEN_ORIGIN' }) };
  }
  if (method === 'OPTIONS') {
    return { statusCode: 204, headers, body: '' };
  }
  if (method !== 'POST') {
    return errorResult(405, 'METHOD_NOT_ALLOWED', { ...headers, ...methodHeaders('GET', 'POST', 'OPTIONS') });
  }

  let rawBody;
  try {
    rawBody = event.request ? await readBoundedBody(event.request, MAX_BODY_BYTES, signal) : event.body;
  } catch (error) {
    if (error instanceof HttpBodyError) return errorResult(error.status, error.code, headers);
    return errorResult(400, 'INVALID_EVENT', headers);
  }

  const payload = parseTelemetryPayload(rawBody);
  if (!payload) {
    return { statusCode: 400, headers, body: JSON.stringify({ code: 'INVALID_EVENT' }) };
  }

  try {
    const rl = await checkRateLimit({
      ...guardOptions,
      scope: 'telemetry-post',
      identifier: clientIpFromHeaders(event.headers, event.platformIp),
      limit: POST_RATE_LIMIT,
      windowMs: POST_RATE_WINDOW_MS,
    });
    if (!rl.allowed) return errorResult(429, 'RATE_LIMITED', { ...headers, ...retryAfter(rl.resetAt) });
    await incrementDailyTelemetry({ ...guardOptions, counters: buildCounters(payload) });
    return { statusCode: 204, headers, body: '' };
  } catch {
    return errorResult(503, 'GUARD_STORE_UNAVAILABLE', headers);
  }
};

const v2Handler = async (req, context) => {
  const url = new URL(req.url);
  const result = await handleEvent({
    httpMethod: req.method, headers: requestHeaders(req), request: req, signal: req.signal,
    targetOrigin: url.origin, platformIp: context?.ip,
    queryStringParameters: Object.fromEntries(url.searchParams.entries()),
  });
  const hasBody = result.statusCode !== 204 && result.body !== '';
  return new Response(hasBody ? result.body : null, { status: result.statusCode, headers: result.headers });
};

exports.default = v2Handler;
exports.handleEvent = handleEvent;
exports.parseTelemetryPayload = parseTelemetryPayload;
