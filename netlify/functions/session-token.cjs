'use strict';

// Issues short-lived, stateless HMAC-SHA256 session tokens for same-origin
// browser visitors (including Guest Trial). A token is a guest session marker.

const {
  resolveAllowedOrigin,
  clientIpFromHeaders,
  issueSessionToken,
  checkRateLimit,
  getSessionSecret,
} = require('./_shared/guardStore.cjs');
const { createDeadline, requestHeaders, methodHeaders, retryAfter } = require('./_shared/http.cjs');

const MINT_RATE_LIMIT = 30;
const MINT_RATE_WINDOW_MS = 10 * 60 * 1000;

const headersFor = (allowedOrigin) => ({
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  ...(allowedOrigin ? {
    Vary: 'Origin',
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  } : {}),
});

const handleEvent = async (event = {}) => {
  const allowedOrigin = resolveAllowedOrigin(event.headers, [], { targetOrigin: event.targetOrigin });
  const headers = headersFor(allowedOrigin);
  if (!allowedOrigin) {
    return { statusCode: 403, headers, body: JSON.stringify({ code: 'FORBIDDEN_ORIGIN' }) };
  }
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers, body: '' };
  }
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers: { ...headers, ...methodHeaders('POST', 'OPTIONS') }, body: JSON.stringify({ code: 'METHOD_NOT_ALLOWED' }) };
  }
  if (!getSessionSecret()) {
    return { statusCode: 503, headers, body: JSON.stringify({ code: 'SESSION_NOT_CONFIGURED' }) };
  }

  const deadline = createDeadline(3_500, event.signal);
  try {
    const rl = await checkRateLimit({
      scope: 'session-mint',
      identifier: clientIpFromHeaders(event.headers, event.platformIp),
      limit: MINT_RATE_LIMIT,
      windowMs: MINT_RATE_WINDOW_MS,
      deadlineMs: deadline.deadlineMs,
      signal: deadline.signal,
      onStoreError: 'fail-closed',
    });
    if (rl.storeError) return { statusCode: 503, headers, body: JSON.stringify({ code: 'GUARD_STORE_UNAVAILABLE' }) };
    if (!rl.allowed) {
      return { statusCode: 429, headers: { ...headers, ...retryAfter(rl.resetAt) }, body: JSON.stringify({ code: 'RATE_LIMITED' }) };
    }

    const issued = issueSessionToken();
    if (!issued) {
      return { statusCode: 503, headers, body: JSON.stringify({ code: 'SESSION_NOT_CONFIGURED' }) };
    }
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({ token: issued.token, expiresAt: issued.expiresAt }),
    };
  } catch {
    return { statusCode: 503, headers, body: JSON.stringify({ code: 'GUARD_STORE_UNAVAILABLE' }) };
  } finally {
    deadline.dispose();
  }
};

const v2Handler = async (req, context) => {
  const result = await handleEvent({
    httpMethod: req.method, headers: requestHeaders(req), targetOrigin: new URL(req.url).origin,
    signal: req.signal, platformIp: context?.ip,
  });
  const hasBody = result.statusCode !== 204 && result.body !== '';
  return new Response(hasBody ? result.body : null, { status: result.statusCode, headers: result.headers });
};

exports.default = v2Handler;
exports.handleEvent = handleEvent;
