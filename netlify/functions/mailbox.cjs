'use strict';

// Keeps a player's quota notices and read marks with the account, so every
// device shows the same inbox. The browser sends what it has; the server merges
// it with the stored copy and returns the result. Both parts only ever grow,
// so merging in any order gives the same inbox. Mail text is never stored.

const {
  GuardStoreError, getHeader, resolveAllowedOrigin, clientIpFromHeaders, checkRateLimit, updatePrivateRecord,
} = require('./_shared/guardStore.cjs');
const { createDeadline, HttpBodyError, readBoundedBody, requestHeaders, methodHeaders, retryAfter } = require('./_shared/http.cjs');

const MAIL_STORE = 'aiwerewolf-mail';
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 16 * 1024;
const MAX_NOTICES = 30;
const RATE_LIMIT = 60;
const RATE_WINDOW_MS = 60_000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FAMILY_KINDS = { backup: ['network_daily', 'site_daily'], 'built-in': ['site_daily_exhausted'], pace: ['rate_limited'] };
const ID_PATTERN = /^(backup|built-in|pace):\d{4}-\d{2}-\d{2}$/;
const WELCOME_ID = 'welcome';

const result = (statusCode, body, headers = {}) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers },
  body: JSON.stringify(body),
});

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

const accountService = () => {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
  return url && anonKey ? { url: url.replace(/\/$/, ''), anonKey } : null;
};

/** The account service verifies the token; the user id never comes from the browser's own claim. */
const verifiedUserId = async (token, service, signal) => {
  const response = await fetch(`${service.url}/auth/v1/user`, {
    headers: { apikey: service.anonKey, Authorization: `Bearer ${token}` }, signal,
  });
  if (response.status >= 500 || response.status === 429) throw new Error('account service unavailable');
  const user = response.ok ? await response.json() : null;
  return UUID_PATTERN.test(user?.id) ? user.id.toLowerCase() : null;
};

const handleEvent = async (event = {}) => {
  if (String(event.httpMethod || 'GET').toUpperCase() !== 'POST') return result(405, { code: 'METHOD_NOT_ALLOWED' }, methodHeaders('POST'));
  if (!resolveAllowedOrigin(event.headers, [], { targetOrigin: event.targetOrigin })) return result(403, { code: 'FORBIDDEN_ORIGIN' });
  const service = accountService();
  if (!service) return result(503, { code: 'MAILBOX_NOT_CONFIGURED' });
  const token = /^Bearer ([^\s]{16,4096})$/.exec(getHeader(event.headers, 'authorization').trim())?.[1];
  if (!token) return result(401, { code: 'UNAUTHORIZED' });

  const deadline = createDeadline(REQUEST_TIMEOUT_MS, event.signal);
  const access = { deadlineMs: deadline.deadlineMs, signal: deadline.signal };
  try {
    const rate = await checkRateLimit({
      ...access, scope: 'mailbox', identifier: clientIpFromHeaders(event.headers, event.platformIp),
      limit: RATE_LIMIT, windowMs: RATE_WINDOW_MS,
    });
    if (!rate.allowed) return result(429, { code: 'RATE_LIMITED' }, retryAfter(rate.resetAt));
    const sent = parseMailbox(event.request ? await readBoundedBody(event.request, MAX_BODY_BYTES, deadline.signal) : event.body);
    if (!sent) return result(400, { code: 'INVALID_REQUEST' });
    const userId = await verifiedUserId(token, service, deadline.signal);
    if (!userId) return result(401, { code: 'UNAUTHORIZED' });

    const { next } = await updatePrivateRecord({
      ...access, storeName: MAIL_STORE, key: `mailbox:${userId}`,
      compute: (stored) => {
        const merged = mergeMailboxes(stored, sent);
        const before = stored && JSON.stringify({ notices: stored.notices, readIds: stored.readIds });
        return { write: JSON.stringify(merged) !== before, next: merged };
      },
    });
    return result(200, next);
  } catch (error) {
    if (error instanceof HttpBodyError) return result(error.status, { code: error.code });
    if (!(error instanceof GuardStoreError) && !deadline.signal.aborted) console.warn(JSON.stringify({ event: 'mailbox_error', name: error?.name }));
    return result(503, { code: 'MAILBOX_UNAVAILABLE' });
  } finally {
    deadline.dispose();
  }
};

exports.default = async (req, context) => {
  const response = await handleEvent({
    httpMethod: req.method, headers: requestHeaders(req), request: req, signal: req.signal,
    targetOrigin: new URL(req.url).origin, platformIp: context?.ip,
  });
  return new Response(response.body, { status: response.statusCode, headers: response.headers });
};
exports.handleEvent = handleEvent;
