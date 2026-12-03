'use strict';

// Issues short-lived, stateless HMAC-SHA256 session tokens for same-origin
// browser visitors (including Guest Trial) so ASR, TTS, and provider routes
// reject automated external scripts without adding login friction.

const {
  resolveAllowedOrigin,
  clientIpFromHeaders,
  issueSessionToken,
  checkRateLimit,
  getSessionSecret,
} = require('./_shared/guardStore.cjs');

const MINT_RATE_LIMIT = 30;
const MINT_RATE_WINDOW_MS = 10 * 60 * 1000;

const headersFor = (allowedOrigin) => ({
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  ...(allowedOrigin ? {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  } : {}),
});

const handleEvent = async (event = {}) => {
  const allowedOrigin = resolveAllowedOrigin(event.headers);
  const headers = headersFor(allowedOrigin);
  if (!allowedOrigin) {
    return { statusCode: 403, headers, body: JSON.stringify({ code: 'FORBIDDEN_ORIGIN' }) };
  }
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers, body: '' };
  }
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ code: 'METHOD_NOT_ALLOWED' }) };
  }
  if (!getSessionSecret()) {
    return { statusCode: 503, headers, body: JSON.stringify({ code: 'SESSION_NOT_CONFIGURED' }) };
  }

  const ip = clientIpFromHeaders(event.headers);
  const rl = await checkRateLimit({
    scope: 'session-mint',
    identifier: ip,
    limit: MINT_RATE_LIMIT,
    windowMs: MINT_RATE_WINDOW_MS,
  });
  if (!rl.allowed) {
    return { statusCode: 429, headers, body: JSON.stringify({ code: 'RATE_LIMITED' }) };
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
};

const v2Handler = async (req) => {
  const headers = {};
  req.headers.forEach((value, key) => { headers[key.toLowerCase()] = value; });
  const method = String(req.method || 'GET').toUpperCase();
  const result = await handleEvent({ httpMethod: method, headers, body: '' });
  const hasBody = result.statusCode !== 204 && result.body !== '';
  return new Response(hasBody ? result.body : null, { status: result.statusCode, headers: result.headers });
};

exports.default = v2Handler;
exports.handleEvent = handleEvent;
