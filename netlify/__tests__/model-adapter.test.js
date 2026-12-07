import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const modelAdapter = require('../functions/model-adapter.cjs');
const adapter = require('../functions/provider-adapter.cjs');
const guardStore = require('../functions/_shared/guardStore.cjs');

const ORIGIN = 'https://game.example';
const SECRET = 'test-session-secret-at-least-16-chars';

describe('model adapter compatibility alias', () => {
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

  it('delegates to the canonical Gemini adapter', () => {
    const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../functions/model-adapter.cjs'), 'utf8');
    expect(source).toContain("require('./provider-adapter.cjs')");
  });

  it('enforces session token admission identically to provider-adapter', async () => {
    const unauth = await modelAdapter.default(new Request(`${ORIGIN}/.netlify/functions/model-adapter`, {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'x-nf-client-connection-ip': '198.51.100.41' },
      body: JSON.stringify({ model: 'gemini-2.5-flash', prompt: 'hello' }),
    }));
    expect(unauth.status).toBe(401);

    const { token } = guardStore.issueSessionToken();
    const ok = await modelAdapter.default(new Request(`${ORIGIN}/.netlify/functions/model-adapter`, {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'X-Session-Token': token, 'x-nf-client-connection-ip': '198.51.100.41' },
      body: JSON.stringify({ model: 'gemini-2.5-flash', prompt: 'hello' }),
    }));
    expect(ok.status).toBe(200);
  });

  it('returns a configuration error for production generation with an invalid signing secret', async () => {
    vi.stubEnv('CONTEXT', 'production');
    vi.stubEnv('SESSION_TOKEN_SECRET', 'fixture-short');
    const response = await modelAdapter.default(new Request(`${ORIGIN}/.netlify/functions/model-adapter`, {
      method: 'POST',
      headers: { Origin: ORIGIN },
      body: JSON.stringify({ model: 'gemini-2.5-flash', prompt: 'hello' }),
    }));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 'SESSION_NOT_CONFIGURED' });
  });
});
