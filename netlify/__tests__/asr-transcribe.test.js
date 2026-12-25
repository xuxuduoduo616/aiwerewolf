import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const asrFn = createRequire(import.meta.url)('../../netlify/functions/asr-transcribe.cjs');
const {
  handleEvent, MODEL, ASR_ENDPOINT, ASR_TIMEOUT_MS, MAX_AUDIO_BYTES,
} = asrFn;
const guardStore = createRequire(import.meta.url)('../../netlify/functions/_shared/guardStore.cjs');

const origin = 'https://werewolf-example.netlify.app';
const audioBytes = Buffer.from('RIFF....WAVEfmt ', 'latin1');
const dataUrl = `data:audio/wav;base64,${audioBytes.toString('base64')}`;
const payload = (overrides = {}) => ({ audio: dataUrl, lang: 'en-US', durationMs: 1234, ...overrides });
const event = (overrides = {}) => {
  const base = {
    httpMethod: 'POST',
    rawUrl: `${origin}/.netlify/functions/asr-transcribe`,
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(payload()),
  };
  return {
    ...base,
    ...overrides,
    headers: { ...base.headers, ...(overrides.headers || {}) },
  };
};
const withBody = value => event({ body: JSON.stringify(value) });
const ok = contents => new Response(JSON.stringify(contents), {
  status: 200,
  headers: { 'content-type': 'application/json' },
});
const transcript = text => ok({ choices: [{ message: { content: text } }] });
const codeOf = result => JSON.parse(result.body).code;

let fetchMock;

beforeEach(() => {
  guardStore.resetGuardMemory();
  guardStore.setGuardMemoryStoreForTest(true);
  vi.stubEnv('QWEN_API_KEY', 'test-placeholder-key');
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  guardStore.setGuardMemoryStoreForTest(false);
  guardStore.resetGuardMemory();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('asr-transcribe request gates', () => {
  it('accepts only POST', async () => {
    const result = await handleEvent(event({ httpMethod: 'GET' }));

    expect(result.statusCode).toBe(405);
    expect(JSON.parse(result.body)).toEqual({ code: 'METHOD_NOT_ALLOWED' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('requires the Origin header to match the request origin', async () => {
    const mismatch = await handleEvent(event({ headers: { origin: 'https://evil.example' } }));
    const missing = await handleEvent(event({ headers: { origin: '' } }));

    expect(mismatch.statusCode).toBe(403);
    expect(codeOf(mismatch)).toBe('FORBIDDEN_ORIGIN');
    expect(missing.statusCode).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns 503 ASR_NOT_CONFIGURED when the server key is missing', async () => {
    vi.stubEnv('QWEN_API_KEY', '');

    const result = await handleEvent(event());

    expect(result.statusCode).toBe(503);
    expect(codeOf(result)).toBe('ASR_NOT_CONFIGURED');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a non-JSON content type', async () => {
    const result = await handleEvent(event({ headers: { 'content-type': 'text/plain' } }));

    expect(result.statusCode).toBe(415);
    expect(codeOf(result)).toBe('UNSUPPORTED_MEDIA_TYPE');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['malformed JSON', event({ body: '{not json' })],
    ['missing fields', withBody({ audio: dataUrl, lang: 'en-US' })],
    ['extra identity fields', withBody({ ...payload(), seat: 2 })],
    ['unsupported language', withBody(payload({ lang: 'fr-FR' }))],
    ['zero duration', withBody(payload({ durationMs: 0 }))],
    ['duration over 60s', withBody(payload({ durationMs: 60_001 }))],
    ['non-numeric duration', withBody(payload({ durationMs: '1200' }))],
    ['invalid base64', withBody(payload({ audio: 'not base64!!' }))],
    ['empty audio', withBody(payload({ audio: '' }))],
  ])('returns 400 for %s', async (_label, request) => {
    const result = await handleEvent(request);

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body).code).toMatch(/^INVALID_/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects audio above the 2 MB decoded limit', async () => {
    const oversized = Buffer.alloc(MAX_AUDIO_BYTES + 1).toString('base64');

    const result = await handleEvent(withBody(payload({ audio: oversized })));

    expect(result.statusCode).toBe(400);
    expect(codeOf(result)).toBe('INVALID_AUDIO');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects an oversized request body before decoding', async () => {
    const result = await handleEvent(event({
      body: JSON.stringify(payload({ audio: 'A'.repeat(3_200_000) })),
    }));

    expect(result.statusCode).toBe(400);
    expect(codeOf(result)).toBe('INVALID_AUDIO');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('accepts raw base64 audio and wraps it as a WAV data URL', async () => {
    fetchMock.mockResolvedValueOnce(transcript('hello'));

    const result = await handleEvent(withBody(payload({ audio: audioBytes.toString('base64') })));

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).messages[0].content[0].input_audio.data)
      .toBe(`data:audio/wav;base64,${audioBytes.toString('base64')}`);
  });
});

describe('asr-transcribe provider contract', () => {
  it('admits only one of two simultaneous requests for the last daily reservation', async () => {
    vi.stubEnv('ASR_DAILY_BUDGET_USD', '0.0005');
    fetchMock.mockImplementation(() => Promise.resolve(transcript('hello')));

    const results = await Promise.all([handleEvent(event()), handleEvent(event())]);

    expect(results.map(result => result.statusCode).sort()).toEqual([200, 503]);
    expect(codeOf(results.find(result => result.statusCode === 503))).toBe('ASR_BUDGET_EXCEEDED');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('forwards only the model, audio and language and returns the final text', async () => {
    fetchMock.mockResolvedValueOnce(transcript('  I trust Player 4.  '));

    const result = await handleEvent(event());

    expect(result.statusCode).toBe(200);
    expect(result.headers['Content-Type']).toBe('application/json');
    expect(result.headers['Cache-Control']).toBe('no-store');
    expect(JSON.parse(result.body)).toEqual({
      text: 'I trust Player 4.',
      model: MODEL,
      durationMs: 1234,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(ASR_ENDPOINT);
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('error');
    expect(init.headers).toEqual({
      Authorization: 'Bearer test-placeholder-key',
      'Content-Type': 'application/json',
    });
    expect(JSON.parse(init.body)).toEqual({
      model: MODEL,
      messages: [{
        role: 'user',
        content: [{ type: 'input_audio', input_audio: { data: dataUrl } }],
      }],
      stream: false,
      asr_options: { language: 'en', enable_itn: true },
    });
    expect(MODEL).toBe('qwen3-asr-flash');
  });

  it('maps zh-CN to the Qwen language hint', async () => {
    fetchMock.mockResolvedValueOnce(transcript('你好'));

    const result = await handleEvent(withBody(payload({ lang: 'zh-CN' })));

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body).text).toBe('你好');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).asr_options).toEqual({
      language: 'zh',
      enable_itn: true,
    });
  });

  it('returns an empty string for silence rather than inventing text', async () => {
    fetchMock.mockResolvedValueOnce(transcript('   '));

    const result = await handleEvent(event());

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body)).toMatchObject({ text: '' });
  });

  it.each([
    ['rate limited', new Response('{"error":"quota"}', { status: 429 })],
    ['server error', new Response('{"error":"boom"}', { status: 500 })],
    ['service unavailable', new Response('', { status: 503 })],
  ])('collapses %s into one 502 without leaking details', async (_label, response) => {
    fetchMock.mockResolvedValueOnce(response);

    const result = await handleEvent(event());

    expect(result.statusCode).toBe(502);
    expect(JSON.parse(result.body)).toEqual({ code: 'ASR_UNAVAILABLE' });
    expect(result.body).not.toContain('quota');
    expect(result.body).not.toContain('boom');
  });

  it('uses a 12s provider deadline and reports a timeout as 502', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    fetchMock.mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'));

    const result = await handleEvent(event());

    expect(result.statusCode).toBe(502);
    expect(codeOf(result)).toBe('ASR_UNAVAILABLE');
    expect(timeout).toHaveBeenCalledWith(ASR_TIMEOUT_MS);
  });

  it('treats a network failure as 502', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    const result = await handleEvent(event());

    expect(result.statusCode).toBe(502);
    expect(codeOf(result)).toBe('ASR_UNAVAILABLE');
  });

  it('treats an unreadable provider payload as 502', async () => {
    fetchMock.mockResolvedValueOnce(new Response('not json', { status: 200 }));

    const result = await handleEvent(event());

    expect(result.statusCode).toBe(502);
    expect(codeOf(result)).toBe('ASR_UNAVAILABLE');
  });
});

describe('asr-transcribe deployed entry point', () => {
  const request = (body, headers = {}) => new Request(`${origin}/.netlify/functions/asr-transcribe`, {
    method: 'POST', headers: { origin, 'content-type': 'application/json', ...headers }, body,
  });

  it('is a Functions v2 entry point, so the platform supplies storage and waitUntil', () => {
    expect(typeof asrFn.default).toBe('function');
    expect(asrFn).not.toHaveProperty('handler');
  });

  it('answers without waiting for telemetry, and hands that work to the platform', async () => {
    fetchMock.mockResolvedValueOnce(transcript('hello'));
    const waitUntil = vi.fn();
    const response = await asrFn.default(request(JSON.stringify(payload())), { ip: '203.0.113.7', waitUntil });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ text: 'hello', model: MODEL, durationMs: 1234 });
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await waitUntil.mock.calls[0][0];
    expect((await guardStore.readDailyTelemetry()).counters).toMatchObject({ asr_calls: 1, asr_success: 1 });
  });

  it('keeps the 400 contract for bodies the bounded reader refuses', async () => {
    const answers = await Promise.all([
      asrFn.default(request('A'.repeat(3 * 1024 * 1024 + 1)), {}),
      asrFn.default(request(new Uint8Array([0xff, 0xfe])), {}),
      asrFn.default(request(''), {}),
    ]);
    expect(answers.map(answer => answer.status)).toEqual([400, 400, 400]);
    expect(await Promise.all(answers.map(answer => answer.json())))
      .toEqual([{ code: 'INVALID_AUDIO' }, { code: 'INVALID_REQUEST' }, { code: 'INVALID_REQUEST' }]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not read a body it will refuse for its type, origin or method', async () => {
    const wrongType = request('{}', { 'content-type': 'text/plain' });
    const foreign = request('{}', { origin: 'https://evil.example' });
    expect((await asrFn.default(wrongType, {})).status).toBe(415);
    expect((await asrFn.default(foreign, {})).status).toBe(403);
    expect([wrongType.bodyUsed, foreign.bodyUsed]).toEqual([false, false]);
    expect((await asrFn.default(new Request(`${origin}/.netlify/functions/asr-transcribe`), {})).status).toBe(405);
  });
});

describe('asr-transcribe logging', () => {
  let warnings;

  beforeEach(() => {
    warnings = [];
    vi.spyOn(console, 'warn').mockImplementation((...args) => { warnings.push(args); });
  });

  it('logs only enum fields for failures, never audio, text or the key', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{"error":"quota"}', { status: 429 }));
    await handleEvent(event());

    fetchMock.mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'));
    await handleEvent(event({ body: JSON.stringify(payload({ audio: dataUrl, durationMs: 2000 })) }));

    const lines = warnings.map(args => JSON.parse(String(args[0])));
    expect(lines).toEqual([
      { event: 'asr_rate_limited', lang: 'en-US', durationMs: 1234, status: 429 },
      { event: 'asr_timeout', lang: 'en-US', durationMs: 2000 },
    ]);
    const logged = JSON.stringify(lines);
    expect(logged).not.toContain(dataUrl);
    expect(logged).not.toContain(audioBytes.toString('base64'));
    expect(logged).not.toContain('test-placeholder-key');
    expect(logged).not.toContain('quota');
  });

  it('does not log on the success path', async () => {
    fetchMock.mockResolvedValueOnce(transcript('hello'));

    expect((await handleEvent(event())).statusCode).toBe(200);
    expect(warnings).toEqual([]);
  });
});
