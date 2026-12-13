'use strict';

// Player support tickets, stored in a private Netlify Blobs store.
// - POST validates and stores one ticket. Success is reported only after the
//   store confirms the write. The client IP is used for rate limiting only.
// - The owner reads tickets through ticket-admin, at /#/tickets.

const crypto = require('node:crypto');
const {
  GuardStoreError,
  dayKey,
  getHeader,
  resolveAllowedOrigin,
  clientIpFromHeaders,
  getSessionSecret,
  isProductionRuntime,
  verifySessionToken,
  checkRateLimit,
  createPrivateRecord,
} = require('./_shared/guardStore.cjs');
const { createDeadline, HttpBodyError, readBoundedBody, requestHeaders, methodHeaders, retryAfter } = require('./_shared/http.cjs');

const { isSupportedType, isValidImage } = require('./_shared/imageCheck.cjs');
const { TICKET_STORE, CATEGORY_LABELS, ticketKey, screenshotKey, alertOwner } = require('./_shared/tickets.cjs');

const REQUEST_TIMEOUT_MS = 22_000;
const RATE_LIMIT = 5;
const RATE_WINDOW_MS = 60 * 60_000;
// Caps storage and reading work if many networks send spam at once.
const SITE_LIMIT = 200;
const SITE_WINDOW_MS = 24 * 60 * 60_000;
const MAX_SCREENSHOT_BYTES = 2 * 1024 * 1024;
// A 2 MB image grows by a third in base64; the rest covers the text fields.
const MAX_BODY_BYTES = 3 * 1024 * 1024;
const REFERENCE_ATTEMPTS = 5;
const REFERENCE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const TEXT_FIELDS = {
  title: { min: 4, max: 120 },
  description: { min: 10, max: 4000 },
  steps: { max: 2000 },
  expected: { max: 2000 },
  actual: { max: 2000 },
  when: { max: 200 },
  email: { max: 254 },
};
const TICKET_FIELDS = new Set([...Object.keys(TEXT_FIELDS), 'category', 'screenshot', 'context']);

class TicketError extends Error {
  constructor(status, code, field) {
    super(code);
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

const invalid = field => new TicketError(400, 'INVALID_FIELD', field);
const isCategory = value => typeof value === 'string' && Object.hasOwn(CATEGORY_LABELS, value);
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

const requireKnownKeys = (value, allowed, parent = '') => {
  const unknown = Object.keys(value).find(key => !allowed.has(key));
  if (unknown !== undefined) throw invalid(`${parent}${unknown}`.slice(0, 80));
};

const parseText = (value, field, { min = 0, max }) => {
  if (value != null && typeof value !== 'string') throw invalid(field);
  const text = (value ?? '').trim();
  if (text.length < min || text.length > max) throw invalid(field);
  return text;
};

const parseScreenshot = (value) => {
  if (!isRecord(value)) throw invalid('screenshot');
  requireKnownKeys(value, new Set(['type', 'dataBase64']), 'screenshot.');
  if (!isSupportedType(value.type)) throw invalid('screenshot.type');
  const encoded = value.dataBase64;
  if (typeof encoded !== 'string' || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw invalid('screenshot.dataBase64');
  }
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length > MAX_SCREENSHOT_BYTES || !isValidImage(value.type, bytes)) throw invalid('screenshot.dataBase64');
  return { type: value.type, dataBase64: encoded };
};

const parseContext = (value) => {
  if (!isRecord(value)) throw invalid('context');
  requireKnownKeys(value, new Set(['account', 'language', 'page', 'userAgent']), 'context.');
  if (value.account != null && !['guest', 'account'].includes(value.account)) throw invalid('context.account');
  if (value.language != null && !['en', 'zh'].includes(value.language)) throw invalid('context.language');
  const page = parseText(value.page, 'context.page', { max: 80 });
  const userAgent = parseText(value.userAgent, 'context.userAgent', { max: 300 });
  return {
    ...(value.account ? { account: value.account } : {}),
    ...(value.language ? { language: value.language } : {}),
    ...(page ? { page } : {}),
    ...(userAgent ? { userAgent } : {}),
  };
};

const parseTicket = (rawBody) => {
  let body;
  try { body = JSON.parse(rawBody || ''); } catch { throw new TicketError(400, 'INVALID_JSON'); }
  if (!isRecord(body)) throw new TicketError(400, 'INVALID_JSON');
  requireKnownKeys(body, TICKET_FIELDS);
  if (!isCategory(body.category)) throw invalid('category');
  const ticket = { category: body.category };
  for (const [field, limits] of Object.entries(TEXT_FIELDS)) {
    const text = parseText(body[field], field, limits);
    if (text) ticket[field] = text;
  }
  if (ticket.email && !EMAIL_PATTERN.test(ticket.email)) throw invalid('email');
  if (body.screenshot != null) ticket.screenshot = parseScreenshot(body.screenshot);
  if (body.context != null) ticket.context = parseContext(body.context);
  return ticket;
};

const createReference = (now) => {
  const suffix = Array.from({ length: 6 }, () => REFERENCE_ALPHABET[crypto.randomInt(REFERENCE_ALPHABET.length)]).join('');
  return `AW-${dayKey(now).replaceAll('-', '')}-${suffix}`;
};

const headersFor = (allowedOrigin) => ({
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  ...(allowedOrigin ? {
    Vary: 'Origin',
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Session-Token',
  } : {}),
});
const result = (statusCode, headers, body) => ({ statusCode, headers, body: JSON.stringify(body) });

const storeTicket = async ({ screenshot, ...fields }, { deadlineMs, signal }) => {
  const now = new Date();
  const access = { storeName: TICKET_STORE, deadlineMs, signal };
  for (let attempt = 0; attempt < REFERENCE_ATTEMPTS; attempt += 1) {
    const reference = createReference(now);
    const ticket = {
      version: 1, reference, status: 'received', receivedAt: now.toISOString(), ...fields, hasScreenshot: Boolean(screenshot),
    };
    // Screenshot first, so a saved ticket never points at a missing image. An
    // image left over from a failed ticket is removed by the daily cleanup.
    if (screenshot && !await createPrivateRecord({ ...access, key: screenshotKey(reference), value: screenshot })) continue;
    if (await createPrivateRecord({ ...access, key: ticketKey(reference), value: ticket })) return ticket;
  }
  throw new TicketError(503, 'TICKET_STORE_UNAVAILABLE');
};

const submitTicket = async (event, headers, deadline) => {
  const secret = getSessionSecret();
  if (!secret && isProductionRuntime()) return result(503, headers, { code: 'SESSION_NOT_CONFIGURED' });
  if (secret && !verifySessionToken(getHeader(event.headers, 'x-session-token'))) {
    return result(401, headers, { code: 'SESSION_TOKEN_REQUIRED' });
  }

  const rawBody = event.request ? await readBoundedBody(event.request, MAX_BODY_BYTES, deadline.signal) : event.body;
  if (typeof rawBody === 'string' && Buffer.byteLength(rawBody, 'utf8') > MAX_BODY_BYTES) {
    throw new TicketError(413, 'BODY_TOO_LARGE');
  }
  // Validate first so a correctable typo does not use up the hourly allowance.
  const parsed = parseTicket(rawBody);

  const allow = (scope, identifier, limit, windowMs) => checkRateLimit({
    scope, identifier, limit, windowMs, deadlineMs: deadline.deadlineMs, signal: deadline.signal, onStoreError: 'fail-closed',
  });
  const own = await allow('support-ticket', clientIpFromHeaders(event.headers, event.platformIp), RATE_LIMIT, RATE_WINDOW_MS);
  if (own.storeError) return result(503, headers, { code: 'GUARD_STORE_UNAVAILABLE' });
  if (!own.allowed) return result(429, { ...headers, ...retryAfter(own.resetAt) }, { code: 'RATE_LIMITED' });
  const site = await allow('support-ticket-site', 'site', SITE_LIMIT, SITE_WINDOW_MS);
  if (site.storeError) return result(503, headers, { code: 'GUARD_STORE_UNAVAILABLE' });
  if (!site.allowed) return result(429, { ...headers, ...retryAfter(site.resetAt) }, { code: 'INBOX_FULL' });

  const ticket = await storeTicket(parsed, deadline);
  const alert = alertOwner(ticket, headers['Access-Control-Allow-Origin']);
  // Where the platform supports it, the player does not wait for the email.
  if (event.waitUntil) event.waitUntil(alert); else await alert;
  return result(201, headers, { reference: ticket.reference, status: ticket.status, receivedAt: ticket.receivedAt });
};

const handleEvent = async (event = {}) => {
  const method = String(event.httpMethod || 'GET').toUpperCase();
  const deadline = createDeadline(REQUEST_TIMEOUT_MS, event.signal);
  let headers = headersFor(null);
  try {
    const allowedOrigin = resolveAllowedOrigin(event.headers, [], { targetOrigin: event.targetOrigin });
    headers = headersFor(allowedOrigin);
    if (!allowedOrigin) return result(403, headers, { code: 'FORBIDDEN_ORIGIN' });
    if (method === 'OPTIONS') return { statusCode: 204, headers, body: '' };
    if (method !== 'POST') {
      return result(405, { ...headers, ...methodHeaders('POST', 'OPTIONS') }, { code: 'METHOD_NOT_ALLOWED' });
    }
    return await submitTicket(event, headers, deadline);
  } catch (error) {
    if (error instanceof TicketError || error instanceof HttpBodyError) {
      return result(error.status, headers, { code: error.code, ...(error.field ? { field: error.field } : {}) });
    }
    if (deadline.signal.aborted) return result(504, headers, { code: 'REQUEST_TIMEOUT' });
    if (!(error instanceof GuardStoreError)) console.warn(JSON.stringify({ event: 'ticket_store_error', name: error?.name }));
    return result(503, headers, { code: 'TICKET_STORE_UNAVAILABLE' });
  } finally {
    deadline.dispose();
  }
};

const v2Handler = async (req, context) => {
  const url = new URL(req.url);
  const response = await handleEvent({
    httpMethod: req.method,
    headers: requestHeaders(req),
    request: req,
    signal: req.signal,
    targetOrigin: url.origin,
    platformIp: context?.ip,
    ...(typeof context?.waitUntil === 'function' ? { waitUntil: promise => context.waitUntil(promise) } : {}),
  });
  const hasBody = response.statusCode !== 204 && response.body !== '';
  return new Response(hasBody ? response.body : null, { status: response.statusCode, headers: response.headers });
};

exports.default = v2Handler;
exports.handleEvent = handleEvent;
