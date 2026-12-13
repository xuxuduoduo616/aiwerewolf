'use strict';

// The owner's ticket inbox, used by the page at /#/tickets.
//
// Signing in exchanges ADMIN_TELEMETRY_SECRET for a signed HttpOnly cookie, so
// the secret is typed once per browser and page scripts can never read it.
// Changing the secret ends every session.

const crypto = require('node:crypto');
const {
  GuardStoreError, getHeader, resolveAllowedOrigin, clientIpFromHeaders, timingSafeEqualString,
  checkRateLimit, readPrivateRecord, listPrivateKeys, updatePrivateRecord,
} = require('./_shared/guardStore.cjs');
const { createDeadline, HttpBodyError, readBoundedBody, requestHeaders, methodHeaders, retryAfter } = require('./_shared/http.cjs');
const {
  TICKET_STORE, TICKET_PREFIX, RETENTION_DAYS, REFERENCE_PATTERN,
  ticketKey, screenshotKey, isExpired, deleteTicket, deleteExpiredTickets, alertConfig, sendAlertEmail,
} = require('./_shared/tickets.cjs');

const REQUEST_TIMEOUT_MS = 22_000;
const MAX_BODY_BYTES = 4 * 1024;
const PAGE_SIZE = 50;
const READ_BATCH = 10;
const COOKIE = '__Host-aw-tickets';
const SESSION_SECONDS = 30 * 86_400;
const SIGN_IN_LIMIT = 10;
const SIGN_IN_WINDOW_MS = 60 * 60_000;
const STATUSES = new Set(['received', 'read', 'resolved']);

const result = (statusCode, body, headers = {}) => ({
  statusCode,
  headers: {
    'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers,
  },
  body: JSON.stringify(body),
});

const adminSecret = () => {
  const secret = String(process.env.ADMIN_TELEMETRY_SECRET || '').trim();
  return secret.length >= 16 ? secret : '';
};

const sign = (expires, secret) =>
  crypto.createHmac('sha256', secret).update(`aiwerewolf-ticket-inbox-v1\0${expires}`).digest('base64url');
const cookie = (value, maxAge) => `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;

const isSignedIn = (headers, secret) => {
  const value = getHeader(headers, 'cookie').split(/;\s*/).find(part => part.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  const [, expires, signature] = /^(\d{10})\.([\w-]{43})$/.exec(value || '') || [];
  return Boolean(expires) && Number(expires) * 1000 > Date.now() && timingSafeEqualString(signature, sign(expires, secret));
};

const signIn = async (event, body, secret, access) => {
  const rate = await checkRateLimit({
    ...access, scope: 'ticket-sign-in', identifier: clientIpFromHeaders(event.headers, event.platformIp),
    limit: SIGN_IN_LIMIT, windowMs: SIGN_IN_WINDOW_MS, onStoreError: 'fail-closed',
  });
  if (rate.storeError) return result(503, { code: 'GUARD_STORE_UNAVAILABLE' });
  if (!rate.allowed) return result(429, { code: 'RATE_LIMITED' }, retryAfter(rate.resetAt));
  if (typeof body.secret !== 'string' || !timingSafeEqualString(body.secret.trim(), secret)) {
    return result(401, { code: 'WRONG_SECRET' });
  }
  const expires = String(Math.floor(Date.now() / 1000) + SESSION_SECONDS);
  return result(200, { ok: true }, { 'Set-Cookie': cookie(`${expires}.${sign(expires, secret)}`, SESSION_SECONDS) });
};

const summarise = ({ reference, receivedAt, status, category, title, email, hasScreenshot }) => ({
  reference, receivedAt, status, category, title, wantsReply: Boolean(email), hasScreenshot: Boolean(hasScreenshot),
});

const listTickets = async (before, access) => {
  // The daily job does this too; here it covers a missed run. A failed delete
  // must not hide the inbox: expired tickets are left out of the list below.
  await deleteExpiredTickets(access).catch((error) => {
    console.warn(JSON.stringify({ event: 'ticket_cleanup_failed', name: error?.name }));
  });
  const references = (await listPrivateKeys({ ...access, storeName: TICKET_STORE, prefix: TICKET_PREFIX }))
    .map(key => key.slice(TICKET_PREFIX.length)).filter(reference => !isExpired(reference)).sort().reverse();
  const from = before ? references.findIndex(reference => reference < before) : 0;
  const page = from < 0 ? [] : references.slice(from, from + PAGE_SIZE);
  const tickets = [];
  for (let start = 0; start < page.length; start += READ_BATCH) {
    tickets.push(...await Promise.all(page.slice(start, start + READ_BATCH).map(reference =>
      readPrivateRecord({ ...access, storeName: TICKET_STORE, key: ticketKey(reference) }))));
  }
  return result(200, {
    // A key can be listed briefly after its record was deleted.
    tickets: tickets.filter(Boolean).map(summarise).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)),
    total: references.length,
    next: page.length === PAGE_SIZE && from + PAGE_SIZE < references.length ? page.at(-1) : null,
    retentionDays: RETENTION_DAYS,
    emailAlerts: Boolean(alertConfig()),
  });
};

const readTicket = async (reference, access) => {
  if (!REFERENCE_PATTERN.test(reference)) return result(400, { code: 'INVALID_REFERENCE' });
  const ticket = await readPrivateRecord({ ...access, storeName: TICKET_STORE, key: ticketKey(reference) });
  if (!ticket) return result(404, { code: 'NOT_FOUND' });
  const screenshot = ticket.hasScreenshot
    ? await readPrivateRecord({ ...access, storeName: TICKET_STORE, key: screenshotKey(reference) }) : null;
  return result(200, { ...ticket, ...(screenshot ? { screenshot } : {}) });
};

const setStatus = async ({ reference, status }, access) => {
  if (!STATUSES.has(status)) return result(400, { code: 'INVALID_STATUS' });
  const { next } = await updatePrivateRecord({
    ...access, storeName: TICKET_STORE, key: ticketKey(reference),
    compute: current => (current ? { write: current.status !== status, next: { ...current, status } } : { write: false, next: null }),
  });
  return next ? result(200, { reference, status }) : result(404, { code: 'NOT_FOUND' });
};

const runAction = async (event, deadline, secret) => {
  // SameSite=Strict already keeps the cookie out of cross-site requests; the
  // origin check also covers signing in.
  if (!resolveAllowedOrigin(event.headers, [], { targetOrigin: event.targetOrigin })) return result(403, { code: 'FORBIDDEN_ORIGIN' });
  const raw = event.request ? await readBoundedBody(event.request, MAX_BODY_BYTES, deadline.signal) : event.body;
  let body;
  try { body = JSON.parse(raw || ''); } catch { return result(400, { code: 'INVALID_JSON' }); }
  const access = { deadlineMs: deadline.deadlineMs, signal: deadline.signal };
  if (body?.action === 'sign-in') return signIn(event, body, secret, access);
  if (body?.action === 'sign-out') return result(200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
  if (!isSignedIn(event.headers, secret)) return result(401, { code: 'UNAUTHORIZED' });
  if (body?.action === 'test-alert') {
    if (!alertConfig()) return result(409, { code: 'ALERTS_NOT_CONFIGURED' });
    try {
      await sendAlertEmail({ subject: 'Test: AI Werewolf ticket alerts', text: 'Ticket alerts are working. You will get an email like this when a player sends a ticket.' });
      return result(200, { ok: true });
    } catch (error) {
      console.warn(JSON.stringify({ event: 'ticket_alert_failed', message: String(error?.message || error).slice(0, 120) }));
      return result(502, { code: 'ALERT_FAILED' });
    }
  }
  if (!REFERENCE_PATTERN.test(body?.reference)) return result(400, { code: 'INVALID_REFERENCE' });
  if (body.action === 'set-status') return setStatus(body, access);
  if (body.action === 'delete') {
    await deleteTicket(body.reference, access);
    return result(200, { reference: body.reference, deleted: true });
  }
  return result(400, { code: 'UNKNOWN_ACTION' });
};

const handleEvent = async (event = {}) => {
  const method = String(event.httpMethod || 'GET').toUpperCase();
  const secret = adminSecret();
  if (!secret) return result(503, { code: 'TICKET_ADMIN_NOT_CONFIGURED' });
  if (method !== 'GET' && method !== 'POST') return result(405, { code: 'METHOD_NOT_ALLOWED' }, methodHeaders('GET', 'POST'));
  const deadline = createDeadline(REQUEST_TIMEOUT_MS, event.signal);
  try {
    if (method === 'POST') return await runAction(event, deadline, secret);
    if (!isSignedIn(event.headers, secret)) return result(401, { code: 'UNAUTHORIZED' });
    const { reference, before } = event.queryStringParameters || {};
    const access = { deadlineMs: deadline.deadlineMs, signal: deadline.signal };
    return reference ? await readTicket(reference, access) : await listTickets(before, access);
  } catch (error) {
    if (error instanceof HttpBodyError) return result(error.status, { code: error.code });
    if (deadline.signal.aborted) return result(504, { code: 'REQUEST_TIMEOUT' });
    if (!(error instanceof GuardStoreError)) console.warn(JSON.stringify({ event: 'ticket_admin_error', name: error?.name }));
    return result(503, { code: 'TICKET_STORE_UNAVAILABLE' });
  } finally {
    deadline.dispose();
  }
};

exports.default = async (req, context) => {
  const url = new URL(req.url);
  const response = await handleEvent({
    httpMethod: req.method, headers: requestHeaders(req), request: req, signal: req.signal, targetOrigin: url.origin,
    platformIp: context?.ip, queryStringParameters: Object.fromEntries(url.searchParams.entries()),
  });
  return new Response(response.body, { status: response.statusCode, headers: response.headers });
};
exports.handleEvent = handleEvent;
