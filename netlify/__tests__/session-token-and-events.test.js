import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const guardStore = require('../functions/_shared/guardStore.cjs');
const sessionTokenFn = require('../functions/session-token.cjs');
const eventsFn = require('../functions/events.cjs');
const asrFn = require('../functions/asr-transcribe.cjs');

const ORIGIN = 'https://ai-werewolf.net';
const SECRET = 'test-session-secret-at-least-16-chars';
const ADMIN_SECRET = 'test-admin-telemetry-secret-key';

describe('guardStore + session-token + events + ASR security', () => {
  beforeEach(() => {
    guardStore.resetGuardMemory();
    guardStore.setBlobsStoreForTest(null);
    guardStore.setGuardMemoryStoreForTest(true);
    vi.stubEnv('ALLOWED_ORIGIN', ORIGIN);
    vi.stubEnv('SESSION_TOKEN_SECRET', SECRET);
    vi.stubEnv('ADMIN_TELEMETRY_SECRET', ADMIN_SECRET);
    vi.stubEnv('QWEN_API_KEY', 'test-qwen-key');
  });

  afterEach(() => {
    guardStore.setGuardMemoryStoreForTest(false);
    guardStore.setBlobsStoreForTest(null);
    guardStore.resetGuardMemory();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('mints and verifies HMAC session tokens and rejects tampered tokens', async () => {
    const res = await sessionTokenFn.handleEvent({
      httpMethod: 'POST',
      headers: { origin: ORIGIN, 'x-nf-client-connection-ip': '198.51.100.1' },
    });
    expect(res.statusCode).toBe(200);
    const { token, expiresAt } = JSON.parse(res.body);
    expect(typeof token).toBe('string');
    expect(Date.parse(expiresAt)).toBeGreaterThan(Date.now());
    expect(guardStore.verifySessionToken(token)).not.toBeNull();
    expect(guardStore.verifySessionToken(`${token}x`)).toBeNull();
  });

  it('rejects session-token minting from disallowed origins', async () => {
    const res = await sessionTokenFn.handleEvent({
      httpMethod: 'POST',
      headers: { origin: 'https://evil.example' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('persists rate limits and telemetry to an injected Blobs store', async () => {
    const backing = new Map();
    let seq = 0;
    guardStore.setBlobsStoreForTest({
      getWithMetadata: async (key) => {
        const entry = backing.get(key);
        return entry ? { data: structuredClone(entry.data), etag: entry.etag } : null;
      },
      set: async (key, raw, opts = {}) => {
        const current = backing.get(key);
        if (opts.onlyIfNew && current) return { modified: false };
        if (opts.onlyIfMatch && (!current || current.etag !== opts.onlyIfMatch)) return { modified: false };
        seq += 1;
        backing.set(key, { data: JSON.parse(raw), etag: `"v${seq}"` });
        return { modified: true };
      },
    });

    const post = await eventsFn.handleEvent({
      httpMethod: 'POST',
      headers: { origin: ORIGIN, 'x-nf-client-connection-ip': '198.51.100.2' },
      body: JSON.stringify({
        event: 'match_finished',
        boardId: '9-standard',
        difficulty: 'normal',
        language: 'en',
        isGuest: true,
        winner: 'VILLAGERS',
      }),
    });
    expect(post.statusCode).toBe(204);
    expect([...backing.keys()].some(k => k.startsWith('telemetry:'))).toBe(true);

    const unauth = await eventsFn.handleEvent({ httpMethod: 'GET', headers: {} });
    expect(unauth.statusCode).toBe(401);

    const summaryRes = await eventsFn.handleEvent({
      httpMethod: 'GET',
      headers: { authorization: `Bearer ${ADMIN_SECRET}` },
    });
    expect(summaryRes.statusCode).toBe(200);
    const summary = JSON.parse(summaryRes.body);
    expect(summary.counters.match_finished).toBe(1);
    expect(summary.counters['match_finished:guest']).toBe(1);
    expect(summary.counters['winner:VILLAGERS']).toBe(1);
  });

  it('rejects telemetry payloads carrying PII or unknown fields', async () => {
    const bad = await eventsFn.handleEvent({
      httpMethod: 'POST',
      headers: { origin: ORIGIN, 'x-nf-client-connection-ip': '198.51.100.3' },
      body: JSON.stringify({ event: 'match_started', email: 'student@school.edu' }),
    });
    expect(bad.statusCode).toBe(400);
  });

  it('enforces session tokens and daily budget fuse on asr-transcribe', async () => {
    const audio = `data:audio/wav;base64,${Buffer.from('RIFF....WAVEfmt ', 'latin1').toString('base64')}`;
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: 'Player 3 is suspicious' } }],
    }), { status: 200, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);

    const noToken = await asrFn.handleEvent({
      httpMethod: 'POST',
      rawUrl: `${ORIGIN}/.netlify/functions/asr-transcribe`,
      headers: { origin: ORIGIN, 'content-type': 'application/json', 'x-nf-client-connection-ip': '198.51.100.4' },
      body: JSON.stringify({ audio, lang: 'en-US', durationMs: 1200 }),
    });
    expect(noToken.statusCode).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();

    const issued = guardStore.issueSessionToken();
    vi.stubEnv('ASR_DAILY_BUDGET_USD', '0.0005');
    const okReq = {
      httpMethod: 'POST',
      rawUrl: `${ORIGIN}/.netlify/functions/asr-transcribe`,
      headers: {
        origin: ORIGIN,
        'content-type': 'application/json',
        'x-session-token': issued.token,
        'x-nf-client-connection-ip': '198.51.100.4',
      },
      body: JSON.stringify({ audio, lang: 'en-US', durationMs: 1200 }),
    };
    expect((await asrFn.handleEvent(okReq)).statusCode).toBe(200);
    const overBudget = await asrFn.handleEvent(okReq);
    expect(overBudget.statusCode).toBe(503);
    expect(JSON.parse(overBudget.body).code).toBe('ASR_BUDGET_EXCEEDED');
  });
});
