'use strict';

const { getHeader } = require('./guardStore.cjs');

/** Time a best-effort write may take after the response. It must fit inside the platform's own limit. */
const BACKGROUND_TIMEOUT_MS = 2_500;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const JSON_HEADERS = Object.freeze({
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
});

function createDeadline(timeoutMs, externalSignal) {
  const deadlineMs = Date.now() + timeoutMs;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('Request timed out', 'TimeoutError')), timeoutMs);
  timer.unref?.();
  const signal = externalSignal ? AbortSignal.any([controller.signal, externalSignal]) : controller.signal;
  return {
    deadlineMs,
    signal,
    remainingMs: () => Math.max(0, deadlineMs - Date.now()),
    dispose: () => clearTimeout(timer),
  };
}

async function waitWithin(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) {
    Promise.resolve(promise).catch(() => {});
    signal.throwIfAborted();
  }
  let abort;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
      }),
    ]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

class HttpBodyError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

function checkDeclaredLength(headers, maxBytes) {
  const contentLength = getHeader(headers, 'content-length');
  if (contentLength && !/^\d+$/.test(contentLength)) throw new HttpBodyError(400, 'INVALID_REQUEST');
  if (Number(contentLength) > maxBytes) throw new HttpBodyError(413, 'BODY_TOO_LARGE');
}

async function readBoundedBody(req, maxBytes, signal) {
  checkDeclaredLength(req.headers, maxBytes);
  if (!req.body) return '';

  const reader = req.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let ended = false;
  let size = 0;
  let value = '';
  try {
    while (true) {
      signal?.throwIfAborted();
      const chunk = await waitWithin(reader.read(), signal);
      if (chunk.done) {
        ended = true;
        return value + decoder.decode();
      }
      size += chunk.value.byteLength;
      if (size > maxBytes) throw new HttpBodyError(413, 'BODY_TOO_LARGE');
      value += decoder.decode(chunk.value, { stream: true });
    }
  } catch (error) {
    if (error instanceof HttpBodyError) throw error;
    if (signal?.aborted) throw new HttpBodyError(504, 'REQUEST_TIMEOUT');
    throw new HttpBodyError(400, 'INVALID_REQUEST');
  } finally {
    if (!ended) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** The body of an event from createV2Handler, or of a plain event that carries it as a string. */
async function readEventBody(event, maxBytes, signal) {
  if (event.request) return readBoundedBody(event.request, maxBytes, signal);
  checkDeclaredLength(event.headers, maxBytes);
  const body = event.body ?? '';
  if (typeof body !== 'string' || event.isBase64Encoded) throw new HttpBodyError(400, 'INVALID_REQUEST');
  if (Buffer.byteLength(body, 'utf8') > maxBytes) throw new HttpBodyError(413, 'BODY_TOO_LARGE');
  return body;
}

const isTimeout = (error, signal) => Boolean(signal?.aborted) || error?.code === 'guard-deadline'
  || error?.name === 'AbortError' || error?.name === 'TimeoutError';

/** An exact origin, without path or credentials: HTTPS, or HTTP on this machine. */
function isSecureOrigin(value) {
  try {
    const url = new URL(value);
    return url.origin === value
      && (url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname)));
  } catch {
    return false;
  }
}

const requestHeaders = (req) => Object.fromEntries(req.headers.entries());
const methodHeaders = (...methods) => ({ Allow: methods.join(', ') });
const retryAfter = (resetAt) => ({ 'Retry-After': String(Math.max(1, Math.ceil((resetAt - Date.now()) / 1000) || 1)) });

/** CORS headers for an origin that resolveAllowedOrigin accepted, and none otherwise. */
const corsHeaders = (origin, { methods, headers }) => (origin ? {
  Vary: 'Origin',
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Methods': methods,
  'Access-Control-Allow-Headers': headers,
} : {});

const jsonResult = (statusCode, body, headers = {}) => ({
  statusCode, headers: { ...JSON_HEADERS, ...headers }, body: JSON.stringify(body),
});
const noContent = (headers = {}) => ({ statusCode: 204, headers: { ...JSON_HEADERS, ...headers }, body: '' });

/** The response to a request that checkRateLimit refused, or null when the request may go on. */
function rateLimitRefusal(rate, headers = {}, code = 'RATE_LIMITED') {
  if (rate.storeError) return jsonResult(503, { code: 'GUARD_STORE_UNAVAILABLE' }, headers);
  if (!rate.allowed) return jsonResult(429, { code }, { ...headers, ...retryAfter(rate.resetAt) });
  return null;
}

/**
 * Runs best-effort work that must not delay the response. Where the platform
 * has waitUntil, the function stays alive until the work ends. Never rejects.
 */
function runInBackground(event, work) {
  const done = Promise.resolve()
    .then(() => work({ deadlineMs: Date.now() + BACKGROUND_TIMEOUT_MS }))
    .then(() => {}, () => {});
  event.waitUntil?.(done);
  return done;
}

/**
 * The Functions v2 entry point for `handleEvent`, which tests can also call with
 * a plain event. Assign it to `exports.default` and do not export `handler`: with
 * a `handler` export the bundler deploys the function as Lambda v1, where there
 * is no Request, no waitUntil, and no strongly consistent Blobs read.
 */
const createV2Handler = handleEvent => async (req, context) => {
  const url = new URL(req.url);
  const { statusCode, headers, body, isBase64Encoded } = await handleEvent({
    httpMethod: req.method,
    headers: requestHeaders(req),
    request: req,
    signal: req.signal,
    rawUrl: req.url,
    targetOrigin: url.origin,
    platformIp: context?.ip,
    ...(context?.geo ? { geo: context.geo } : {}),
    queryStringParameters: Object.fromEntries(url.searchParams.entries()),
    ...(typeof context?.waitUntil === 'function' ? { waitUntil: promise => context.waitUntil(promise) } : {}),
  });
  const payload = isBase64Encoded ? Buffer.from(body, 'base64') : body;
  return new Response(payload || null, { status: statusCode, headers });
};

module.exports = {
  BACKGROUND_TIMEOUT_MS,
  createDeadline,
  waitWithin,
  isTimeout,
  HttpBodyError,
  readBoundedBody,
  readEventBody,
  isSecureOrigin,
  requestHeaders,
  methodHeaders,
  retryAfter,
  corsHeaders,
  jsonResult,
  noContent,
  rateLimitRefusal,
  runInBackground,
  createV2Handler,
};
