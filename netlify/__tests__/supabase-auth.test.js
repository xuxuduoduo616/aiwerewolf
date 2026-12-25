import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { isUuid, supabaseConfig, bearerToken, verifySupabaseToken } = require('../functions/_shared/supabaseAuth.cjs');

const URL_VALUE = 'https://project.supabase.co';
const ANON_KEY = 'test-only-anon-placeholder';
const TOKEN = 'test-user-token-0000000001';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const config = { url: URL_VALUE, anonKey: ANON_KEY };

describe('supabaseConfig', () => {
  it('prefers the server names and falls back to the public ones', () => {
    expect(supabaseConfig({ SUPABASE_URL: URL_VALUE, SUPABASE_ANON_KEY: ANON_KEY })).toEqual(config);
    expect(supabaseConfig({ VITE_SUPABASE_URL: URL_VALUE, VITE_SUPABASE_ANON_KEY: ANON_KEY })).toEqual(config);
    expect(supabaseConfig({
      SUPABASE_URL: URL_VALUE, SUPABASE_ANON_KEY: ANON_KEY, VITE_SUPABASE_URL: 'https://other.example', VITE_SUPABASE_ANON_KEY: 'another-anon-placeholder',
    })).toEqual(config);
  });

  it('accepts one trailing slash and a local project', () => {
    expect(supabaseConfig({ SUPABASE_URL: `${URL_VALUE}/`, SUPABASE_ANON_KEY: ANON_KEY })).toEqual(config);
    expect(supabaseConfig({ SUPABASE_URL: 'http://localhost:54321', SUPABASE_ANON_KEY: ANON_KEY })?.url).toBe('http://localhost:54321');
  });

  it.each([
    ['no URL', { SUPABASE_ANON_KEY: ANON_KEY }],
    ['no key', { SUPABASE_URL: URL_VALUE }],
    ['a key that is too short', { SUPABASE_URL: URL_VALUE, SUPABASE_ANON_KEY: 'short' }],
    ['plain HTTP', { SUPABASE_URL: 'http://project.supabase.co', SUPABASE_ANON_KEY: ANON_KEY }],
    ['a path', { SUPABASE_URL: `${URL_VALUE}/rest`, SUPABASE_ANON_KEY: ANON_KEY }],
    ['credentials', { SUPABASE_URL: 'https://user:secret@project.supabase.co', SUPABASE_ANON_KEY: ANON_KEY }],
    ['text that is not a URL', { SUPABASE_URL: 'project', SUPABASE_ANON_KEY: ANON_KEY }],
  ])('is null for %s', (_label, env) => {
    expect(supabaseConfig(env)).toBeNull();
  });
});

describe('bearerToken and isUuid', () => {
  it('reads one well-formed bearer token', () => {
    expect(bearerToken({ Authorization: ` Bearer ${TOKEN} ` })).toBe(TOKEN);
    for (const value of ['', `Basic ${TOKEN}`, 'Bearer short', 'Bearer two words here please', `Bearer ${'x'.repeat(4097)}`]) {
      expect(bearerToken({ authorization: value })).toBeNull();
    }
    expect(bearerToken({})).toBeNull();
  });

  it('accepts UUID versions 1 to 8 only', () => {
    for (const version of '12345678') expect(isUuid(`11111111-1111-${version}111-8111-111111111111`)).toBe(true);
    for (const value of ['11111111-1111-0111-8111-111111111111', '11111111-1111-9111-8111-111111111111', '11111111-1111-4111-c111-111111111111', 'x', 5, null]) {
      expect(isUuid(value)).toBe(false);
    }
  });
});

describe('verifySupabaseToken', () => {
  let fetchMock;
  const verify = (signal = new AbortController().signal) => verifySupabaseToken({ config, token: TOKEN, signal });

  beforeEach(() => { fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock); });
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

  it('asks the project itself, refuses redirects, and returns only what callers need', async () => {
    fetchMock.mockResolvedValue(Response.json({ id: USER_ID.toUpperCase(), email: 'player@example.com', is_anonymous: true }));
    const { signal } = new AbortController();
    expect(await verify(signal)).toEqual({ status: 200, user: { id: USER_ID, isAnonymous: true } });
    expect(fetchMock.mock.calls).toEqual([[`${URL_VALUE}/auth/v1/user`, {
      headers: { apikey: ANON_KEY, Authorization: `Bearer ${TOKEN}` }, redirect: 'error', signal,
    }]]);
    fetchMock.mockResolvedValue(Response.json({ id: USER_ID }));
    expect((await verify()).user).toEqual({ id: USER_ID, isAnonymous: false });
  });

  it.each([
    [400, 401], [401, 401], [403, 401], [404, 401],
    [408, 504], [504, 504],
    [429, 503], [503, 503],
    [500, 502], [502, 502], [520, 502],
  ])('maps upstream %i to %i', async (upstream, status) => {
    fetchMock.mockResolvedValue(new Response('{"msg":"private upstream detail"}', { status: upstream }));
    expect(await verify()).toEqual({ status, user: null });
  });

  it.each([
    ['a user without an id', () => Response.json({}), 401],
    ['an id that is not a UUID', () => Response.json({ id: 'attacker-id' }), 401],
    ['a null body', () => Response.json(null), 401],
    ['a body that is not JSON', () => new Response('<html>', { status: 200 }), 502],
  ])('refuses %s', async (_label, response, status) => {
    fetchMock.mockResolvedValue(response());
    expect(await verify()).toEqual({ status, user: null });
  });

  it('separates a network failure from an expired deadline', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    expect(await verify()).toEqual({ status: 502, user: null });

    const controller = new AbortController();
    fetchMock.mockImplementation(() => new Promise(() => {}));
    const pending = verify(controller.signal);
    controller.abort(new DOMException('Request timed out', 'TimeoutError'));
    expect(await pending).toEqual({ status: 504, user: null });
    expect(await verify(controller.signal)).toEqual({ status: 504, user: null });
  });
});
