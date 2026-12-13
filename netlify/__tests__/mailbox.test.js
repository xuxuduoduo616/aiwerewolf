import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const guardStore = require('../functions/_shared/guardStore.cjs');
const { handleEvent } = require('../functions/mailbox.cjs');

const ORIGIN = 'https://ai-werewolf.net';
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const notice = (receivedAt, id = 'backup:2026-12-12', kind = 'network_daily') => ({ id, kind, receivedAt, resetsAt: '2026-12-13T00:00:00.000Z' });
const json = response => JSON.parse(response.body);

describe('mailbox', () => {
  let records;
  let writes;
  const sync = (body, user = A, overrides = {}) => handleEvent({
    httpMethod: 'POST', headers: { origin: ORIGIN, authorization: `Bearer token-for-${user}` }, body: JSON.stringify(body), ...overrides,
  });

  beforeEach(() => {
    vi.stubEnv('ALLOWED_ORIGIN', ORIGIN);
    vi.stubEnv('SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('SUPABASE_ANON_KEY', 'test-anon-key-value');
    guardStore.resetGuardMemory();
    records = new Map();
    writes = 0;
    guardStore.setBlobsStoreForTest({
      getWithMetadata: async key => records.get(key) ?? null,
      set: async (key, raw) => {
        if (key.startsWith('mailbox:')) writes += 1;
        records.set(key, { data: JSON.parse(raw), etag: `"${Math.random()}"` });
        return { modified: true };
      },
    });
    vi.stubGlobal('fetch', vi.fn(async (_url, { headers }) => {
      const id = headers.Authorization.replace('Bearer token-for-', '');
      return id === 'nobody-known-here' ? new Response('{}', { status: 401 }) : Response.json({ id });
    }));
  });
  afterEach(() => {
    guardStore.setBlobsStoreForTest(null);
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('gives two devices one inbox with shared read marks', async () => {
    await sync({ notices: [notice('2026-12-12T15:00:00.000Z')], readIds: ['welcome'] });
    const second = json(await sync({ notices: [notice('2026-12-12T18:00:00.000Z', 'backup:2026-12-12', 'site_daily')], readIds: ['backup:2026-12-12'] }));
    expect(second).toEqual({ notices: [notice('2026-12-12T15:00:00.000Z')], readIds: ['backup:2026-12-12', 'welcome'] });
    const before = writes;
    expect(json(await sync({ notices: [], readIds: [] }))).toEqual(second);
    expect(writes).toBe(before);
  });

  it('keeps accounts apart and trusts only the verified token', async () => {
    await sync({ notices: [notice('2026-12-12T15:00:00.000Z')], readIds: ['welcome'] });
    expect(json(await sync({ notices: [], readIds: [], userId: A }, B))).toEqual({ notices: [], readIds: [] });
    expect((await sync({ notices: [], readIds: [] }, 'nobody-known-here')).statusCode).toBe(401);
    expect((await sync({}, A, { headers: { origin: ORIGIN } })).statusCode).toBe(401);
    expect((await sync({}, A, { headers: { origin: 'https://evil.example' } })).statusCode).toBe(403);
  });

  it('drops malformed entries and never stores mail text', async () => {
    const merged = json(await sync({
      notices: [{ ...notice('2026-12-12T15:00:00.000Z'), subject: 'free coins' }, notice('never'), notice('2026-12-12T15:00:00.000Z', 'evil'), notice('2026-12-12T15:00:00.000Z', 'pace:2026-12-12')],
      readIds: ['welcome', 'other', 5],
    }));
    expect(merged).toEqual({ notices: [notice('2026-12-12T15:00:00.000Z')], readIds: ['welcome'] });
    expect((await sync({ notices: 'x' })).statusCode).toBe(400);
  });

  it('reports an outage instead of an empty inbox', async () => {
    guardStore.setBlobsStoreForTest({ getWithMetadata: async () => { throw new Error('down'); }, set: async () => ({ modified: true }) });
    expect((await sync({ notices: [], readIds: [] })).statusCode).toBe(503);
  });
});
