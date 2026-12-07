import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const genaiProxy = require('../functions/genai-proxy.cjs');
const adapter = require('../functions/provider-adapter.cjs');
const guardStore = require('../functions/_shared/guardStore.cjs');

const ORIGIN = 'https://game.example';
const SECRET = 'test-session-secret-at-least-16-chars';

describe('genai proxy compatibility alias', () => {
  beforeEach(() => {
    adapter.resetAdapterState();
    guardStore.setBlobsStoreForTest(null);
    vi.stubEnv('ALLOWED_ORIGIN', ORIGIN);
    vi.stubEnv('SESSION_TOKEN_SECRET', SECRET);
    vi.stubEnv('ADAPTER_DRY_RUN', 'true');
  });

  afterEach(() => {
    adapter.resetAdapterState();
    guardStore.setBlobsStoreForTest(null);
    vi.unstubAllEnvs();
  });

  it('shares the canonical bounded Gemini handler', () => {
    const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../functions/genai-proxy.cjs'), 'utf8');
    expect(source).toContain("require('./provider-adapter.cjs')");
  });

  it('enforces X-Session-Token on POST for missing, malformed, expired, and valid tokens', async () => {
    const expired = guardStore.issueSessionToken(Date.now() - (guardStore.SESSION_TOKEN_TTL_SECONDS + 30) * 1000);
    const valid = guardStore.issueSessionToken();

    const makeReq = (extraHeaders = {}) => new Request(`${ORIGIN}/.netlify/functions/genai-proxy`, {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        'x-nf-client-connection-ip': '198.51.100.40',
        ...extraHeaders,
      },
      body: JSON.stringify({ model: 'gemini-2.5-flash', prompt: 'hello' }),
    });

    for (const headers of [
      {},
      { 'X-Session-Token': 'malformed' },
      { 'X-Session-Token': `${valid.token}tampered` },
      { 'X-Session-Token': expired.token },
    ]) {
      const res = await genaiProxy.default(makeReq(headers));
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ code: 'SESSION_TOKEN_REQUIRED' });
    }

    const ok = await genaiProxy.default(makeReq({ 'X-Session-Token': valid.token }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ model_used: 'gemini-2.5-flash', fallback_used: false });
  });

  it('keeps OPTIONS and GET capability checks working without a session token', async () => {
    const opt = await genaiProxy.default(new Request(`${ORIGIN}/.netlify/functions/genai-proxy`, {
      method: 'OPTIONS',
      headers: { Origin: ORIGIN },
    }));
    expect(opt.status).toBe(204);

    const get = await genaiProxy.default(new Request(`${ORIGIN}/.netlify/functions/genai-proxy`, {
      method: 'GET',
      headers: { Origin: ORIGIN },
    }));
    expect(get.status).toBe(200);
    expect(await get.json()).toMatchObject({ default_model: 'gemini-2.5-flash' });
  });

  it('returns a configuration error for production generation without a signing secret', async () => {
    vi.stubEnv('CONTEXT', 'production');
    vi.stubEnv('SESSION_TOKEN_SECRET', '');
    const response = await genaiProxy.default(new Request(`${ORIGIN}/.netlify/functions/genai-proxy`, {
      method: 'POST',
      headers: { Origin: ORIGIN },
      body: JSON.stringify({ model: 'gemini-2.5-flash', prompt: 'hello' }),
    }));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 'SESSION_NOT_CONFIGURED' });
  });
});
