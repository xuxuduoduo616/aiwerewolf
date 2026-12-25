import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const ttsFn = createRequire(import.meta.url)('../../netlify/functions/bailian-tts.cjs');
const { handleEvent, selectVoice, ENGLISH_VOICES, resetTtsGuardState } = ttsFn;
const { issueSessionToken, readDailyTelemetry, setGuardMemoryStoreForTest } = createRequire(import.meta.url)('../../netlify/functions/_shared/guardStore.cjs');
const origin = 'https://deploy-preview-123--werewolf-example.netlify.app';
const tester = '39fae582-93ac-42b3-813b-6abb49b6e09b';
const jwt = 'test-placeholder-auth-token';
const text = '  You said you did not suspect Seven. Why did you vote for him?  ';
const seats = Array.from({ length: 11 }, (_, index) => index + 2);
const ENGLISH_BY_SEAT = [
  'Andy_v3.1', 'Ava_v3.1', 'Brian_v3.1', 'Emily_v3.1', 'David_v3.1',
  'Annie_v3.1', 'Eric_v3.1', 'Beth_v3.1', 'Luca_v3.1', 'Luna_v3.1', 'Donna_v3.1',
];
const instruction = (language: 'English' | 'Chinese') =>
  `Speak in ${language}. Read the text verbatim in a plain, everyday speaking voice at a normal pace. Use natural sentence intonation and a dry voice without singing, vocal effects, or exaggerated character acting.`;
const event = {
  httpMethod: 'POST',
  rawUrl: origin + '/.netlify/functions/bailian-tts',
  headers: { origin, authorization: `Bearer ${jwt}` },
  body: JSON.stringify({ text, lang: 'en-US', seat: 2 }),
};
const objectUrl = 'http://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/sample.wav?Signature=test';
const pcmWave = (streamed = false) => {
  const wave = Buffer.alloc(48);
  wave.write('RIFF');
  wave.writeUInt32LE(streamed ? 0x7fffffbf : wave.length - 8, 4);
  wave.write('WAVEfmt ', 8);
  wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(24000, 24);
  wave.writeUInt32LE(48000, 28);
  wave.writeUInt16LE(2, 32);
  wave.writeUInt16LE(16, 34);
  wave.write('data', 36);
  wave.writeUInt32LE(streamed ? 0x7fffff9b : wave.length - 44, 40);
  return wave;
};
const wave = pcmWave();
const auth = (id = tester) => Response.json({ id, aud: 'authenticated', role: 'authenticated' });
const output = (url = objectUrl) => Response.json({ output: { audio: { url } } });
let upstream: ReturnType<typeof vi.fn>;

beforeEach(() => {
  resetTtsGuardState();
  setGuardMemoryStoreForTest(true);
  vi.stubEnv('BAILIAN_TTS_ENABLED', 'true');
  vi.stubEnv('BAILIAN_TTS_TESTER_ONLY', 'true');
  vi.stubEnv('BAILIAN_TTS_PRODUCTION_PILOT', '');
  vi.stubEnv('DASHSCOPE_API_KEY', 'test-placeholder-key');
  vi.stubEnv('BAILIAN_TTS_TESTER_ID', tester);
  vi.stubEnv('BAILIAN_TTS_PREVIEW_ORIGIN', origin);
  vi.stubEnv('BAILIAN_TTS_API_HOST', 'ws-example.cn-beijing.maas.aliyuncs.com');
  vi.stubEnv('SITE_NAME', 'werewolf-example');
  vi.stubEnv('SUPABASE_URL', 'https://test.supabase.co');
  vi.stubEnv('SUPABASE_ANON_KEY', 'test-placeholder-public-key');
  upstream = vi.fn();
  vi.stubGlobal('fetch', upstream);
});

afterEach(() => {
  setGuardMemoryStoreForTest(false);
  resetTtsGuardState();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('Bailian voice pilot', () => {
  it('blocks production, missing authorization, and overlong text before network work', async () => {
    const production = 'https://ai-werewolf.net';
    vi.stubEnv('BAILIAN_TTS_PREVIEW_ORIGIN', production);
    const productionEvent = { ...event, rawUrl: production, headers: { ...event.headers, origin: production } };
    expect((await handleEvent(productionEvent)).statusCode).toBe(503);
    vi.stubEnv('BAILIAN_TTS_PREVIEW_ORIGIN', origin);
    expect((await handleEvent({ ...event, headers: { origin } })).statusCode).toBe(401);
    expect((await handleEvent({ ...event, body: JSON.stringify({ text: 'x'.repeat(601), lang: 'en-US', seat: 2 }) })).statusCode).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('allows the production pilot only for the configured tester', async () => {
    const production = 'https://ai-werewolf.net';
    vi.stubEnv('BAILIAN_TTS_PREVIEW_ORIGIN', production);
    vi.stubEnv('BAILIAN_TTS_PRODUCTION_PILOT', 'true');
    const productionEvent = { ...event, rawUrl: production, headers: { ...event.headers, origin: production } };
    upstream.mockResolvedValueOnce(auth('9577d5e9-75c4-4839-aaea-56c4890d632f'));
    expect((await handleEvent(productionEvent)).statusCode).toBe(403);
    expect(upstream).toHaveBeenCalledTimes(1);
    upstream.mockResolvedValueOnce(auth()).mockResolvedValueOnce(output())
      .mockResolvedValueOnce(new Response(wave));
    expect((await handleEvent(productionEvent)).statusCode).toBe(200);
  });

  it('checks trusted identity before using the paid endpoint', async () => {
    upstream.mockResolvedValueOnce(auth('9577d5e9-75c4-4839-aaea-56c4890d632f'));
    expect((await handleEvent(event)).statusCode).toBe(403);
    expect(upstream).toHaveBeenCalledTimes(1);
    expect(String(upstream.mock.calls[0][0])).toBe('https://test.supabase.co/auth/v1/user');
  });

  it('keeps the line intact and streams no key to the audio host or browser', async () => {
    upstream.mockResolvedValueOnce(auth()).mockResolvedValueOnce(output())
      .mockResolvedValueOnce(new Response(wave));
    const result = await handleEvent(event);
    expect(result.statusCode).toBe(200);
    expect(result.isBase64Encoded).toBe(true);
    expect(result.body).toBe(wave.toString('base64'));
    expect(result.headers['Content-Type']).toBe('audio/wav');
    const [, synthesis, audio] = upstream.mock.calls;
    expect(JSON.parse(synthesis[1].body)).toMatchObject({
      model: 'qwen-audio-3.1-tts-flash',
      input: { text, format: 'wav', voice: 'Andy_v3.1', instruction: instruction('English') },
    });
    expect(String(audio[0])).toBe(objectUrl.replace('http:', 'https:'));
    expect(audio[1].headers).toBeUndefined();
    expect(audio[1].redirect).toBe('error');
  });

  describe.each([
    ['statement', '  I want to hear from Seven before we vote.  '],
    ['question', text],
  ])('English %s', (_, line) => {
    it.each(seats.map((seat, index) => [seat, ENGLISH_BY_SEAT[index]] as const))(
      'uses the assigned premium voice for seat %i',
      async (seat, voice) => {
        upstream.mockResolvedValueOnce(auth()).mockResolvedValueOnce(output())
          .mockResolvedValueOnce(new Response(wave));
        const body = JSON.stringify({ text: line, lang: 'en-US', seat });
        expect((await handleEvent({ ...event, body })).statusCode).toBe(200);
        expect(JSON.parse(upstream.mock.calls[1][1].body)).toEqual({
          model: 'qwen-audio-3.1-tts-flash',
          input: {
            text: line,
            format: 'wav',
            sample_rate: 24000,
            voice,
            instruction: instruction('English'),
          },
        });
      },
    );
  });

  it('gives every AI seat a distinct voice in both English board sizes', () => {
    expect(new Set(ENGLISH_VOICES).size).toBe(ENGLISH_VOICES.length);
    expect(ENGLISH_VOICES).toEqual(ENGLISH_BY_SEAT);
    for (const boardSize of [9, 12]) {
      const assigned = Array.from({ length: boardSize - 1 }, (_, index) => selectVoice('en-US', index + 2));
      expect(assigned).toHaveLength(boardSize - 1);
      expect(new Set(assigned).size).toBe(assigned.length);
    }
  });

  it.each([
    [2, 'longanhuan_v3.1'], [3, 'longze_v3.1'], [4, 'longyan_v3.1'],
    [5, 'longanhuan_v3.1'], [6, 'longze_v3.1'], [7, 'longyan_v3.1'],
    [8, 'longanhuan_v3.1'], [9, 'longze_v3.1'], [10, 'longyan_v3.1'],
    [11, 'longanhuan_v3.1'], [12, 'longze_v3.1'],
  ])('keeps the Chinese voice for seat %i', async (seat, voice) => {
    upstream.mockResolvedValueOnce(auth()).mockResolvedValueOnce(output())
      .mockResolvedValueOnce(new Response(wave));
    const line = '  你为什么在最后一轮改票？  ';
    const body = JSON.stringify({ text: line, lang: 'zh-CN', seat });
    expect((await handleEvent({ ...event, body })).statusCode).toBe(200);
    expect(JSON.parse(upstream.mock.calls[1][1].body)).toEqual({
      model: 'qwen-audio-3.1-tts-flash',
      input: {
        text: line,
        format: 'wav',
        sample_rate: 24000,
        voice,
        instruction: instruction('Chinese'),
      },
    });
  });

  it('gives English a 20s synthesis budget while keeping Chinese at 5.5s', async () => {
    vi.useFakeTimers();
    try {
      const signals: AbortSignal[] = [];
      const hangWithSignal = (_url: unknown, init?: RequestInit) => new Promise((_resolve, reject) => {
        const sig = init?.signal as AbortSignal | undefined;
        if (sig) signals.push(sig);
        sig?.addEventListener('abort', () => reject(sig.reason), { once: true });
      });

      upstream.mockResolvedValueOnce(auth()).mockImplementationOnce(hangWithSignal);
      const enPending = handleEvent(event);
      await vi.advanceTimersByTimeAsync(19_999);
      expect(signals[0]?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(signals[0]?.aborted).toBe(true);
      expect((await enPending).statusCode).toBe(502);

      upstream.mockResolvedValueOnce(auth()).mockImplementationOnce(hangWithSignal);
      const chinese = JSON.stringify({ text: '  你为什么投三号？  ', lang: 'zh-CN', seat: 2 });
      const zhPending = handleEvent({ ...event, body: chinese });
      await vi.advanceTimersByTimeAsync(5_499);
      expect(signals[1]?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(signals[1]?.aborted).toBe(true);
      expect((await zhPending).statusCode).toBe(502);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses an unexpected audio host before downloading it', async () => {
    upstream.mockResolvedValueOnce(auth()).mockResolvedValueOnce(output('https://example.org/audio.wav'));
    expect((await handleEvent(event)).statusCode).toBe(502);
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it('accepts the provider streaming size markers with complete PCM frames', async () => {
    const streamed = pcmWave(true);
    upstream.mockResolvedValueOnce(auth()).mockResolvedValueOnce(output())
      .mockResolvedValueOnce(new Response(streamed));
    const result = await handleEvent(event);
    expect(result.statusCode).toBe(200);
    expect(result.body).toBe(streamed.toString('base64'));
  });

  it.each([
    ['missing format and data', () => {
      const malformed = Buffer.alloc(48);
      malformed.write('RIFF');
      malformed.writeUInt32LE(40, 4);
      malformed.write('WAVE', 8);
      return malformed;
    }],
    ['truncated declared data', () => {
      const malformed = pcmWave();
      malformed.writeUInt32LE(6, 40);
      return malformed;
    }],
    ['incomplete streamed PCM frame', () => pcmWave(true).subarray(0, 47)],
  ] as const)('refuses WAV data with %s', async (_, fixture) => {
    upstream.mockResolvedValueOnce(auth()).mockResolvedValueOnce(output())
      .mockResolvedValueOnce(new Response(fixture()));
    expect(await handleEvent(event)).toMatchObject({
      statusCode: 502,
      body: JSON.stringify({ code: 'TTS_UNAVAILABLE' }),
    });
  });
});

describe('account checks', () => {
  beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => undefined); });
  const codeFor = async (answer: Response | Error) => {
    if (answer instanceof Error) upstream.mockRejectedValueOnce(answer); else upstream.mockResolvedValueOnce(answer);
    const result = await handleEvent(event);
    return [result.statusCode, JSON.parse(result.body).code];
  };

  it('refuses a token that is not valid, and an anonymous player', async () => {
    expect(await codeFor(new Response('{}', { status: 401 }))).toEqual([403, 'TESTER_REQUIRED']);
    expect(await codeFor(Response.json({ id: tester, is_anonymous: true }))).toEqual([403, 'TESTER_REQUIRED']);
    vi.stubEnv('BAILIAN_TTS_TESTER_ONLY', '');
    expect(await codeFor(new Response('{}', { status: 401 }))).toEqual([401, 'UNAUTHORIZED']);
    expect(await codeFor(Response.json({ id: tester, is_anonymous: true }))).toEqual([401, 'UNAUTHORIZED']);
    expect(upstream).toHaveBeenCalledTimes(4);
  });

  it('reports an account service outage as an outage, not as a refusal', async () => {
    expect(await codeFor(new Response('{}', { status: 500 }))).toEqual([502, 'TTS_UNAVAILABLE']);
    expect(await codeFor(new TypeError('fetch failed'))).toEqual([502, 'TTS_UNAVAILABLE']);
  });

  it('never follows a redirect with the token, or sends it to an unsafe address', async () => {
    await codeFor(auth('9577d5e9-75c4-4839-aaea-56c4890d632f'));
    expect(upstream.mock.calls[0][1].redirect).toBe('error');
    vi.stubEnv('SUPABASE_URL', 'http://test.supabase.co');
    expect((await handleEvent(event)).statusCode).toBe(503);
    expect(upstream).toHaveBeenCalledTimes(1);
  });
});

describe('deployed entry point', () => {
  const request = (body: BodyInit) => new Request(event.rawUrl, { method: 'POST', headers: event.headers, body });

  it('is a Functions v2 entry point, so the platform supplies storage and waitUntil', () => {
    expect(typeof ttsFn.default).toBe('function');
    expect(ttsFn).not.toHaveProperty('handler');
  });

  it('returns the exact WAV bytes, and hands telemetry to the platform', async () => {
    const waitUntil = vi.fn();
    upstream.mockResolvedValueOnce(auth()).mockResolvedValueOnce(output()).mockResolvedValueOnce(new Response(wave));
    const response = await ttsFn.default(request(event.body), { ip: '203.0.113.7', waitUntil });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('audio/wav');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(Buffer.from(await response.arrayBuffer()).equals(wave)).toBe(true);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await waitUntil.mock.calls[0][0];
    expect((await readDailyTelemetry()).counters).toMatchObject({ tts_calls: 1, tts_success: 1 });
  });

  it('keeps the 400 contract for bodies the bounded reader refuses', async () => {
    for (const body of ['x'.repeat(8193), new Uint8Array([0xff, 0xfe]), '']) {
      const response = await ttsFn.default(request(body), {});
      expect([response.status, await response.json()]).toEqual([400, { code: 'INVALID_SPEECH' }]);
    }
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('structured failure logs', () => {
  const warnings: unknown[][] = [];
  const lines = () => warnings.map(args => JSON.parse(String(args[0])) as Record<string, unknown>);
  beforeEach(() => {
    warnings.length = 0;
    vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => { warnings.push(args); });
  });

  it('logs tts_rate_limited for upstream 429 while keeping the 502 contract', async () => {
    upstream.mockResolvedValueOnce(auth()).mockResolvedValueOnce(new Response('', { status: 429 }));
    const result = await handleEvent(event);
    expect(result).toMatchObject({ statusCode: 502, body: JSON.stringify({ code: 'TTS_UNAVAILABLE' }) });
    expect(lines()).toEqual([{ event: 'tts_rate_limited', lang: 'en-US', seat: 2 }]);
    expect(JSON.stringify(lines())).not.toContain(text);
    expect(JSON.stringify(lines())).not.toContain('test-placeholder-key');
  });

  it('logs tts_timeout for an aborted synthesis deadline', async () => {
    upstream.mockResolvedValueOnce(auth()).mockRejectedValueOnce(
      new DOMException('The operation was aborted due to timeout', 'TimeoutError'),
    );
    expect((await handleEvent(event)).statusCode).toBe(502);
    expect(lines()).toEqual([{ event: 'tts_timeout', lang: 'en-US', seat: 2 }]);
  });

  it('logs tts_unavailable for other upstream failures', async () => {
    upstream.mockResolvedValueOnce(auth()).mockResolvedValueOnce(new Response('', { status: 503 }));
    expect((await handleEvent(event)).statusCode).toBe(502);
    expect(lines()).toEqual([{ event: 'tts_unavailable', lang: 'en-US', seat: 2 }]);
  });

  it('keeps the success path free of failure logs', async () => {
    upstream.mockResolvedValueOnce(auth()).mockResolvedValueOnce(output())
      .mockResolvedValueOnce(new Response(wave));
    expect((await handleEvent(event)).statusCode).toBe(200);
    expect(warnings).toEqual([]);
  });
});

describe('Public Cloud TTS mode (guests + daily fuse)', () => {
  it('admits only one simultaneous public synthesis for the last daily reservation', async () => {
    vi.stubEnv('BAILIAN_TTS_TESTER_ONLY', 'false');
    vi.stubEnv('BAILIAN_TTS_DAILY_BUDGET_USD', '0.001');
    upstream.mockImplementation(async (url: unknown) => {
      const target = String(url);
      if (target.includes('/auth/v1/user')) return auth();
      if (target.includes('.wav')) return new Response(wave);
      return output();
    });

    const results = await Promise.all([handleEvent(event), handleEvent(event)]);

    expect(results.map(result => result.statusCode).sort()).toEqual([200, 503]);
    expect(results.find(result => result.statusCode === 503)?.body).toContain('TTS_BUDGET_EXCEEDED');
    expect(upstream.mock.calls.filter(([url]) => String(url).includes('SpeechSynthesizer'))).toHaveLength(1);
  });

  it('fails closed with 503 GUARD_STORE_UNAVAILABLE when no shared guard store is configured', async () => {
    setGuardMemoryStoreForTest(false);
    const issued = issueSessionToken();
    const res = await handleEvent({
      httpMethod: 'POST',
      rawUrl: `${prodOrigin}/.netlify/functions/bailian-tts`,
      headers: { origin: prodOrigin, 'x-session-token': issued.token, 'x-nf-client-connection-ip': '203.0.113.15' },
      body: JSON.stringify({ text, lang: 'en-US', seat: 2 }),
    });
    expect(res.statusCode).toBe(503);
    expect(JSON.parse(res.body)).toEqual({ code: 'GUARD_STORE_UNAVAILABLE' });
    expect(upstream).not.toHaveBeenCalled();
  });

  const prodOrigin = 'https://ai-werewolf.net';

  beforeEach(() => {
    resetTtsGuardState();
    vi.stubEnv('BAILIAN_TTS_TESTER_ONLY', '');
    vi.stubEnv('ALLOWED_ORIGIN', prodOrigin);
    vi.stubEnv('SESSION_TOKEN_SECRET', 'super-secret-session-signing-key-2026');
    vi.stubEnv('BAILIAN_TTS_DAILY_BUDGET_USD', '2.00');
  });

  it('allows guests with a valid HMAC session token without requiring Supabase login', async () => {
    const issued = issueSessionToken();
    upstream.mockResolvedValueOnce(output()).mockResolvedValueOnce(new Response(wave));
    const res = await handleEvent({
      httpMethod: 'POST',
      rawUrl: `${prodOrigin}/.netlify/functions/bailian-tts`,
      headers: { origin: prodOrigin, 'x-session-token': issued.token, 'x-nf-client-connection-ip': '203.0.113.10' },
      body: JSON.stringify({ text, lang: 'en-US', seat: 3 }),
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['Content-Type']).toBe('audio/wav');
    expect(upstream).toHaveBeenCalledTimes(2); // synthesis + audio download (no Supabase call)
  });

  it('rejects requests without a session token or Bearer JWT', async () => {
    const res = await handleEvent({
      httpMethod: 'POST',
      rawUrl: `${prodOrigin}/.netlify/functions/bailian-tts`,
      headers: { origin: prodOrigin, 'x-nf-client-connection-ip': '203.0.113.11' },
      body: JSON.stringify({ text, lang: 'en-US', seat: 2 }),
    });
    expect(res.statusCode).toBe(401);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('trips the global daily TTS budget fuse cleanly with 503 TTS_BUDGET_EXCEEDED', async () => {
    vi.stubEnv('BAILIAN_TTS_DAILY_BUDGET_USD', '0.001');
    const issued = issueSessionToken();
    upstream.mockResolvedValueOnce(output()).mockResolvedValueOnce(new Response(wave));
    const req = {
      httpMethod: 'POST',
      rawUrl: `${prodOrigin}/.netlify/functions/bailian-tts`,
      headers: { origin: prodOrigin, 'x-session-token': issued.token, 'x-nf-client-connection-ip': '203.0.113.12' },
      body: JSON.stringify({ text, lang: 'en-US', seat: 2 }),
    };
    expect((await handleEvent(req)).statusCode).toBe(200);
    const second = await handleEvent(req);
    expect(second.statusCode).toBe(503);
    expect(JSON.parse(second.body).code).toBe('TTS_BUDGET_EXCEEDED');
  });
});
