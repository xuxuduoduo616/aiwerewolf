'use strict';

// Keeps a player's quota notices and read marks with the account, so every
// device shows the same inbox. The browser sends what it has; the server merges
// it with the stored copy and returns the result. Both parts only ever grow,
// so merging in any order gives the same inbox. Mail text is never stored.

const {
  GuardStoreError, resolveAllowedOrigin, clientIpFromHeaders, checkRateLimit, updatePrivateRecord,
} = require('./_shared/guardStore.cjs');
const {
  createDeadline, createV2Handler, corsHeaders, HttpBodyError, isTimeout, jsonResult, methodHeaders, noContent, rateLimitRefusal, readEventBody,
} = require('./_shared/http.cjs');
const { bearerToken, supabaseConfig, verifySupabaseToken } = require('./_shared/supabaseAuth.cjs');

const MAIL_STORE = 'aiwerewolf-mail';
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 16 * 1024;
const MAX_NOTICES = 30;
const RATE_LIMIT = 60;
const RATE_WINDOW_MS = 60_000;
const FAMILY_KINDS = { backup: ['network_daily', 'site_daily'], 'built-in': ['site_daily_exhausted'], pace: ['rate_limited'] };
const ID_PATTERN = /^(backup|built-in|pace):\d{4}-\d{2}-\d{2}$/;
const WELCOME_ID = 'welcome';

const isTime = value => typeof value === 'string' && value.length <= 30 && Number.isFinite(Date.parse(value));
const isNotice = (notice) => {
  const family = ID_PATTERN.exec(notice?.id)?.[1];
  return Boolean(family) && FAMILY_KINDS[family].includes(notice.kind)
    && isTime(notice.receivedAt) && Date.parse(notice.receivedAt) <= Date.now() + 86_400_000
    && (notice.resetsAt === null || isTime(notice.resetsAt));
};

const parseMailbox = (raw) => {
  let body;
  try { body = JSON.parse(raw || ''); } catch { return null; }
  if (!Array.isArray(body?.notices) || !Array.isArray(body.readIds)) return null;
  return {
    notices: body.notices.slice(0, MAX_NOTICES).filter(isNotice)
      .map(({ id, kind, receivedAt, resetsAt }) => ({ id, kind, receivedAt: new Date(receivedAt).toISOString(), resetsAt })),
    readIds: body.readIds.slice(0, MAX_NOTICES + 1).filter(id => id === WELCOME_ID || ID_PATTERN.test(id)),
  };
};

const mergeMailboxes = (stored, sent) => {
  const byId = new Map();
  // The first device to see an event decides when its mail was received.
  for (const notice of [...(stored?.notices ?? []), ...sent.notices]) {
    const known = byId.get(notice.id);
    if (!known || notice.receivedAt < known.receivedAt) byId.set(notice.id, notice);
  }
  const notices = [...byId.values()].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)).slice(0, MAX_NOTICES);
  const kept = new Set([WELCOME_ID, ...notices.map(notice => notice.id)]);
  const readIds = [...new Set([...(stored?.readIds ?? []), ...sent.readIds])].filter(id => kept.has(id)).sort();
  return { notices, readIds };
};

const handleEvent = async (event = {}) => {
  const method = String(event.httpMethod || 'GET').toUpperCase();
  const origin = resolveAllowedOrigin(event.headers, [], { targetOrigin: event.targetOrigin });
  const cors = corsHeaders(origin, { methods: 'POST, OPTIONS', headers: 'Authorization, Content-Type' });
  const result = (statusCode, body, headers = {}) => jsonResult(statusCode, body, { ...cors, ...headers });

  if (method !== 'POST' && method !== 'OPTIONS') return result(405, { code: 'METHOD_NOT_ALLOWED' }, methodHeaders('POST', 'OPTIONS'));
  if (!origin) return result(403, { code: 'FORBIDDEN_ORIGIN' });
  if (method === 'OPTIONS') return noContent(cors);
  const config = supabaseConfig();
  if (!config) return result(503, { code: 'MAILBOX_NOT_CONFIGURED' });
  const token = bearerToken(event.headers);
  if (!token) return result(401, { code: 'UNAUTHORIZED' });

  const deadline = createDeadline(REQUEST_TIMEOUT_MS, event.signal);
  const access = { deadlineMs: deadline.deadlineMs, signal: deadline.signal };
  const timedOut = () => result(504, { code: 'REQUEST_TIMEOUT' });
  try {
    const rate = await checkRateLimit({
      ...access, scope: 'mailbox', identifier: clientIpFromHeaders(event.headers, event.platformIp),
      limit: RATE_LIMIT, windowMs: RATE_WINDOW_MS, onStoreError: 'fail-closed',
    });
    if (deadline.signal.aborted) return timedOut();
    const refusal = rateLimitRefusal(rate, cors);
    if (refusal) return refusal;
    const sent = parseMailbox(await readEventBody(event, MAX_BODY_BYTES, deadline.signal));
    if (!sent) return result(400, { code: 'INVALID_REQUEST' });
    const { status, user } = await verifySupabaseToken({ config, token, signal: deadline.signal });
    if (status === 401) return result(401, { code: 'UNAUTHORIZED' });
    if (status === 504) return timedOut();
    if (!user) return result(status, { code: 'MAILBOX_UNAVAILABLE' });

    const { next } = await updatePrivateRecord({
      ...access, storeName: MAIL_STORE, key: `mailbox:${user.id}`,
      compute: (stored) => {
        const merged = mergeMailboxes(stored, sent);
        const before = stored && JSON.stringify({ notices: stored.notices, readIds: stored.readIds });
        return { write: JSON.stringify(merged) !== before, next: merged };
      },
    });
    return result(200, next);
  } catch (error) {
    if (error instanceof HttpBodyError) return result(error.status, { code: error.code });
    if (isTimeout(error, deadline.signal)) return timedOut();
    if (!(error instanceof GuardStoreError)) console.warn(JSON.stringify({ event: 'mailbox_error', name: error?.name }));
    return result(503, { code: 'MAILBOX_UNAVAILABLE' });
  } finally {
    deadline.dispose();
  }
};

exports.default = createV2Handler(handleEvent);
exports.handleEvent = handleEvent;
