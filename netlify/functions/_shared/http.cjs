'use strict';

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

async function readBoundedBody(req, maxBytes, signal) {
  const contentLength = req.headers.get('content-length');
  if (contentLength && !/^\d+$/.test(contentLength)) throw new HttpBodyError(400, 'INVALID_REQUEST');
  if (Number(contentLength) > maxBytes) throw new HttpBodyError(413, 'BODY_TOO_LARGE');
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

const requestHeaders = (req) => Object.fromEntries(req.headers.entries());
const methodHeaders = (...methods) => ({ Allow: methods.join(', ') });
const retryAfter = (resetAt) => ({ 'Retry-After': String(Math.max(1, Math.ceil((resetAt - Date.now()) / 1000) || 1)) });

module.exports = { createDeadline, waitWithin, HttpBodyError, readBoundedBody, requestHeaders, methodHeaders, retryAfter };
