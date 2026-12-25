import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const http = require('../functions/_shared/http.cjs');

const URL_UNDER_TEST = 'https://ai-werewolf.net/.netlify/functions/example?day=2026-12-23&page=2';
const post = (body, headers = {}) => new Request(URL_UNDER_TEST, { method: 'POST', body, headers });

describe('createV2Handler', () => {
  it('hands every function the same event for a Request', async () => {
    const waitUntil = vi.fn();
    const handleEvent = vi.fn(async () => http.jsonResult(200, { ok: true }));
    const req = post('{}', { 'X-Session-Token': 'abc' });
    const response = await http.createV2Handler(handleEvent)(req, { ip: '198.51.100.7', waitUntil });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    const event = handleEvent.mock.calls[0][0];
    expect(event).toMatchObject({
      httpMethod: 'POST',
      rawUrl: URL_UNDER_TEST,
      targetOrigin: 'https://ai-werewolf.net',
      platformIp: '198.51.100.7',
      queryStringParameters: { day: '2026-12-23', page: '2' },
    });
    expect(event.headers['x-session-token']).toBe('abc');
    expect(event.request).toBe(req);
    expect(event.signal).toBe(req.signal);
    const work = Promise.resolve();
    event.waitUntil(work);
    expect(waitUntil).toHaveBeenCalledWith(work);
  });

  it('leaves waitUntil out when the platform has none', async () => {
    const handleEvent = vi.fn(async () => http.jsonResult(200, {}));
    await http.createV2Handler(handleEvent)(new Request(URL_UNDER_TEST));
    expect(handleEvent.mock.calls[0][0]).not.toHaveProperty('waitUntil');
  });

  it('sends base64 results as bytes and empty results without a body', async () => {
    const bytes = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x00, 0xff]);
    const audio = await http.createV2Handler(async () => ({
      statusCode: 200, headers: { 'Content-Type': 'audio/wav' }, isBase64Encoded: true, body: bytes.toString('base64'),
    }))(new Request(URL_UNDER_TEST));
    expect(audio.headers.get('content-type')).toBe('audio/wav');
    expect(Buffer.from(await audio.arrayBuffer()).equals(bytes)).toBe(true);

    const empty = await http.createV2Handler(async () => http.noContent({ Vary: 'Origin' }))(new Request(URL_UNDER_TEST));
    expect([empty.status, empty.body, empty.headers.get('vary')]).toEqual([204, null, 'Origin']);
  });
});

describe('response builders', () => {
  const allow = { methods: 'POST, OPTIONS', headers: 'Authorization, Content-Type' };

  it('puts the security headers on every JSON response and CORS only on an accepted origin', () => {
    const allowed = http.jsonResult(200, { a: 1 }, http.corsHeaders('https://ai-werewolf.net', allow));
    expect(allowed).toEqual({
      statusCode: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        Vary: 'Origin',
        'Access-Control-Allow-Origin': 'https://ai-werewolf.net',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      },
      body: '{"a":1}',
    });
    expect(http.jsonResult(403, {}, http.corsHeaders(null, allow)).headers).toEqual({
      'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    });
  });

  it('turns a refused rate limit into 503 or 429, and lets an allowed one through', () => {
    const resetAt = Date.now() + 30_000;
    expect(http.rateLimitRefusal({ allowed: true, storeError: null, resetAt })).toBeNull();
    const outage = http.rateLimitRefusal({ allowed: false, storeError: 'blobs-timeout', resetAt });
    expect([outage.statusCode, outage.body]).toEqual([503, '{"code":"GUARD_STORE_UNAVAILABLE"}']);
    const limited = http.rateLimitRefusal({ allowed: false, storeError: null, resetAt }, { Vary: 'Origin' }, 'INBOX_FULL');
    expect([limited.statusCode, limited.body, limited.headers.Vary]).toEqual([429, '{"code":"INBOX_FULL"}', 'Origin']);
    expect(Number(limited.headers['Retry-After'])).toBeGreaterThan(25);
  });
});

describe('readEventBody', () => {
  const read = (event, limit = 8) => http.readEventBody(event, limit);

  it('bounds a streamed request even when it does not declare its length', async () => {
    const stream = () => new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('12345'));
        controller.enqueue(new TextEncoder().encode('67890'));
        controller.close();
      },
    });
    const request = () => new Request(URL_UNDER_TEST, { method: 'POST', body: stream(), duplex: 'half' });
    await expect(read({ request: request() })).rejects.toMatchObject({ status: 413, code: 'BODY_TOO_LARGE' });
    await expect(read({ request: request() }, 10)).resolves.toBe('1234567890');
  });

  it('applies the same limits to a plain event', async () => {
    await expect(read({ body: '12345678' })).resolves.toBe('12345678');
    await expect(read({})).resolves.toBe('');
    await expect(read({ body: '汉汉汉' })).rejects.toMatchObject({ status: 413 });
    await expect(read({ body: '1', headers: { 'Content-Length': '9' } })).rejects.toMatchObject({ status: 413 });
    await expect(read({ body: '1', headers: { 'content-length': 'x' } })).rejects.toMatchObject({ status: 400 });
    await expect(read({ body: 'MTIz', isBase64Encoded: true })).rejects.toMatchObject({ status: 400, code: 'INVALID_REQUEST' });
  });
});

describe('runInBackground', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('keeps the function alive for the work, gives it its own time budget, and never rejects', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1_000_000 });
    const kept = [];
    const work = vi.fn(async () => { throw new Error('store offline'); });
    const done = http.runInBackground({ waitUntil: promise => kept.push(promise) }, work);
    expect(kept).toEqual([done]);
    await expect(done).resolves.toBeUndefined();
    expect(work).toHaveBeenCalledWith({ deadlineMs: 1_000_000 + http.BACKGROUND_TIMEOUT_MS });
    await expect(http.runInBackground({}, async () => 1)).resolves.toBeUndefined();
  });
});

describe('isSecureOrigin', () => {
  it.each([
    ['https://project.supabase.co', true],
    ['http://localhost:54321', true],
    ['http://127.0.0.1:54321', true],
    ['http://[::1]:54321', true],
    ['http://project.supabase.co', false],
    ['https://project.supabase.co/', false],
    ['https://project.supabase.co/rest', false],
    ['https://user:secret@project.supabase.co', false],
    ['http://localhost.evil.example', false],
    ['ftp://localhost', false],
    ['project.supabase.co', false],
    ['', false],
    [undefined, false],
  ])('%s -> %s', (value, expected) => {
    expect(http.isSecureOrigin(value)).toBe(expected);
  });
});

describe('isTimeout', () => {
  it('recognises aborted signals, abort errors, and an expired guard deadline', () => {
    expect(http.isTimeout(new Error('x'), AbortSignal.abort())).toBe(true);
    expect(http.isTimeout(new DOMException('x', 'TimeoutError'))).toBe(true);
    expect(http.isTimeout(new DOMException('x', 'AbortError'))).toBe(true);
    expect(http.isTimeout({ code: 'guard-deadline' })).toBe(true);
    expect(http.isTimeout({ code: 'blobs-timeout' }, new AbortController().signal)).toBe(false);
    expect(http.isTimeout(undefined)).toBe(false);
  });
});
