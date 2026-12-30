import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const nodeRequire = createRequire(import.meta.url);
const realGuardStore = nodeRequire('../functions/_shared/guardStore.cjs');
const sharedHttp = nodeRequire('../functions/_shared/http.cjs');
const sessionTokenFn = nodeRequire('../functions/session-token.cjs');

const mocks = vi.hoisted(() => ({
  GoogleGenAI: vi.fn(),
  get: vi.fn(),
  generateContent: vi.fn(),
  fetch: vi.fn(),
  console: { warn: vi.fn(), log: vi.fn(), error: vi.fn() },
}));
const adapterFile = join(dirname(fileURLToPath(import.meta.url)), '../functions/provider-adapter.cjs');
const source = readFileSync(adapterFile, 'utf8');
const original = {
  API_KEY: process.env.API_KEY,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  GOOGLE_GEMINI_BASE_URL: process.env.GOOGLE_GEMINI_BASE_URL,
  DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
  ARK_API_KEY: process.env.ARK_API_KEY,
  ARK_DOUBAO_MODEL: process.env.ARK_DOUBAO_MODEL,
  ALLOWED_ORIGIN: process.env.ALLOWED_ORIGIN,
  ADAPTER_DRY_RUN: process.env.ADAPTER_DRY_RUN,
  ADAPTER_DAILY_BUDGET_USD: process.env.ADAPTER_DAILY_BUDGET_USD,
  ADAPTER_SOFT_DAILY_BUDGET_USD: process.env.ADAPTER_SOFT_DAILY_BUDGET_USD,
  SESSION_TOKEN_SECRET: process.env.SESSION_TOKEN_SECRET,
  GUARD_STORE_FAILURE_POLICY: process.env.GUARD_STORE_FAILURE_POLICY,
};
const GATEWAY_ENV = ['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'XAI_API_KEY', 'XAI_BASE_URL', 'NETLIFY_AI_GATEWAY_KEY', 'NETLIFY_AI_GATEWAY_URL'];
for (const key of GATEWAY_ENV) { original[key] = process.env[key]; delete process.env[key]; }
const load = ({ guardStore = realGuardStore } = {}) => {
  const module = { exports: {} };
  const context = vm.createContext({
    Date, Map, JSON, process, Promise, Math, Number, Infinity, URL, Request, Response, Headers, Buffer, DOMException, AbortController, fetch: mocks.fetch, setTimeout, clearTimeout, console: mocks.console,
    require: (id) => {
      if (id === '@google/genai') return { GoogleGenAI: mocks.GoogleGenAI, ThinkingLevel: { MINIMAL: 'MINIMAL', LOW: 'LOW' } };
      if (id === './_shared/guardStore.cjs') return guardStore;
      if (id === './_shared/http.cjs') return sharedHttp;
      throw new Error(`Unexpected require ${id}`);
    },
    module, exports: module.exports,
  });
  new vm.Script(source, {
    filename: adapterFile,
    importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
  }).runInContext(context);
  return module.exports;
};
const event = (body = {}, overrides = {}) => ({ httpMethod: 'POST', headers: { origin: 'https://game.example', 'x-nf-client-connection-ip': '198.51.100.11' }, body: JSON.stringify(body), ...overrides });
const json = (response) => JSON.parse(response.body);
const nextUtcMidnight = () => new Date(Date.parse(new Date().toISOString().slice(0, 10)) + 86_400_000).toISOString();

beforeEach(() => {
  realGuardStore.resetGuardMemory();
  realGuardStore.setGuardMemoryStoreForTest(true);
});
afterEach(() => {
  realGuardStore.setGuardMemoryStoreForTest(false);
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('Gemini provider adapter', () => {
  beforeEach(() => {
    delete process.env.DEEPSEEK_API_KEY; delete process.env.ARK_API_KEY; delete process.env.GOOGLE_GEMINI_BASE_URL;
    delete process.env.SESSION_TOKEN_SECRET; delete process.env.ADAPTER_SOFT_DAILY_BUDGET_USD; delete process.env.GUARD_STORE_FAILURE_POLICY;
    process.env.API_KEY = 'test-key'; process.env.ALLOWED_ORIGIN = 'https://game.example'; delete process.env.GEMINI_API_KEY; delete process.env.ADAPTER_DRY_RUN; delete process.env.ADAPTER_DAILY_BUDGET_USD;
    mocks.get.mockReset().mockImplementation(({ model }) => Promise.resolve({ name: `models/${model}` }));
    mocks.generateContent.mockReset().mockResolvedValue({ text: 'model text' });
    mocks.GoogleGenAI.mockReset().mockImplementation(() => ({ models: { get: mocks.get, generateContent: mocks.generateContent } }));
  });
  afterEach(() => { for (const [key, value] of Object.entries(original)) value === undefined ? delete process.env[key] : process.env[key] = value; vi.clearAllMocks(); });

  it('whitelists the exact Gemini and DeepSeek model IDs plus local fallback', () => {
    const { MODEL_REGISTRY } = load();
    expect(Object.keys(MODEL_REGISTRY)).toEqual(['gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-2.5-flash', 'deepseek-flash', 'deepseek-v4-pro', 'doubao-seed-1.6-flash', 'doubao-seed-character', 'doubao-seed-2.1-lite', 'claude-haiku-5-5', 'gpt-6-luna', 'grok-4.3', 'local-fallback']);
    expect(MODEL_REGISTRY['gemini-3.6-flash'].maxRetries).toBe(0);
    expect(MODEL_REGISTRY['gemini-3.8-flash'].maxRetries).toBe(0);
    expect(MODEL_REGISTRY['gemini-2.5-flash'].maxRetries).toBe(0);
  });
  it.each([
    ['missing allowlist configuration', () => { delete process.env.ALLOWED_ORIGIN; }, 'https://game.example'],
    ['mismatched Origin', () => { process.env.ALLOWED_ORIGIN = 'https://trusted.example'; }, 'https://game.example'],
  ])('fails closed on %s before capability, model, counters, or billing work', async (_name, setup, origin) => {
    setup();
    const adapter = load();
    const response = await adapter.handleEvent(event({ prompt: 'hello' }, { headers: { origin } }));
    expect(response.statusCode).toBe(403);
    expect(json(response)).toEqual({ error: 'Forbidden' });
    expect(response.headers).not.toHaveProperty('Access-Control-Allow-Origin');
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.generateContent).not.toHaveBeenCalled();
    expect(adapter.getRequestCounters()).toEqual({});
  });
  it('allows an Origin-less same-origin GET only with exact Host and Fetch Metadata evidence', async () => {
    const adapter = load();
    const response = await adapter.handleEvent(event({}, {
      httpMethod: 'GET', body: '', headers: { host: 'game.example', 'sec-fetch-site': 'same-origin' },
    }));
    expect(response.statusCode).toBe(200);
    expect(response.headers['Access-Control-Allow-Origin']).toBe('https://game.example');
    expect(mocks.get).toHaveBeenCalledTimes(3);
  });
  it('rejects an Origin-less request without same-origin evidence before model work', async () => {
    const adapter = load();
    const response = await adapter.handleEvent(event({ prompt: 'hello' }, { headers: { host: 'game.example' } }));
    expect(response.statusCode).toBe(403);
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.generateContent).not.toHaveBeenCalled();
    expect(adapter.getRequestCounters()).toEqual({});
  });
  it('rejects an Origin-less cross-site request even when Host matches', async () => {
    const adapter = load();
    const response = await adapter.handleEvent(event({ prompt: 'hello' }, {
      headers: { host: 'game.example', 'sec-fetch-site': 'cross-site' },
    }));
    expect(response.statusCode).toBe(403);
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.generateContent).not.toHaveBeenCalled();
    expect(adapter.getRequestCounters()).toEqual({});
  });
  it('returns a no-store, exact successful capability catalog and warm-caches success', async () => {
    const adapter = load();
    const first = await adapter.handleEvent(event({}, { httpMethod: 'GET', body: '' }));
    const second = await adapter.handleEvent(event({}, { httpMethod: 'GET', body: '' }));
    expect(json(first)).toMatchObject({ default_model: 'gemini-3.6-flash', models: [{ id: 'gemini-3.6-flash' }, { id: 'gemini-3.8-flash' }, { id: 'gemini-2.5-flash' }] });
    expect(first.headers['Cache-Control']).toBe('no-store');
    expect(mocks.get).toHaveBeenCalledTimes(3);
    expect(json(second)).toEqual(json(first));
  });
  it('discovers Gemini 3.6 and 3.8 through Netlify AI Gateway providers catalog when GOOGLE_GEMINI_BASE_URL is injected', async () => {
    process.env.GEMINI_API_KEY = 'gateway-token';
    process.env.GOOGLE_GEMINI_BASE_URL = 'https://game.example/.netlify/ai/';
    mocks.fetch.mockReset().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ providers: { gemini: { models: ['gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-4-argon'] } } }),
    });
    const adapter = load();
    const response = await adapter.handleEvent(event({}, { httpMethod: 'GET', body: '' }));
    expect(json(response)).toEqual({
      default_model: 'gemini-3.6-flash',
      verified_models: ['gemini-3.6-flash', 'gemini-3.8-flash'],
      models: [
        { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash' },
        { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
        { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
      ],
    });
    expect(mocks.fetch).toHaveBeenCalledWith('https://api.netlify.com/api/v1/ai-gateway/providers', expect.objectContaining({ method: 'GET', redirect: 'error' }));
    expect(mocks.get).not.toHaveBeenCalled();
  });
  it.each([
    ['missing key', () => { delete process.env.API_KEY; }],
    ['403', () => { mocks.get.mockRejectedValue(Object.assign(new Error('denied'), { status: 403 })); }],
    ['429', () => { mocks.get.mockRejectedValue(Object.assign(new Error('limited'), { status: 429 })); }],
    ['5xx', () => { mocks.get.mockRejectedValue(Object.assign(new Error('bad upstream'), { status: 503 })); }],
    ['malformed metadata', () => { mocks.get.mockResolvedValue({ name: 'models/not-the-requested-model' }); }],
  ])('fails closed to 2.5 on %s', async (_name, setup) => {
    setup(); const adapter = load(); const response = await adapter.handleEvent(event({}, { httpMethod: 'GET', body: '' }));
    expect(json(response)).toEqual({ default_model: 'gemini-2.5-flash', verified_models: [], models: [{ id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' }] });
  });
  it('fails closed to 2.5 when read-only model lookup times out', async () => {
    vi.useFakeTimers();
    try {
      mocks.get.mockImplementation(() => new Promise(() => {}));
      const adapter = load();
      const pending = adapter.handleEvent(event({}, { httpMethod: 'GET', body: '' }));
      await vi.advanceTimersByTimeAsync(5000);
      expect(json(await pending).default_model).toBe('gemini-2.5-flash');
    } finally {
      vi.useRealTimers();
    }
  });
  it.each([
    ['gemini-3.6-flash', 'MINIMAL', 256],
    ['gemini-3.8-flash', 'LOW', 1024],
  ])('uses %s bounded thinking (%s, maxOutputTokens=%i) without sampling parameters and reports direct metadata', async (model, level, maxOutputTokens) => {
    const adapter = load(); const response = await adapter.handleEvent(event({ model, prompt: 'hello' }));
    expect(json(response)).toMatchObject({ model_used: model, fallback_used: false, text: 'model text' });
    expect(mocks.generateContent).toHaveBeenCalledWith(expect.objectContaining({ model, config: expect.objectContaining({ thinkingConfig: { thinkingLevel: level }, maxOutputTokens }) }));
    expect(mocks.generateContent.mock.calls[0][0].config).not.toHaveProperty('temperature');
    expect(mocks.generateContent.mock.calls[0][0].config).not.toHaveProperty('topP');
    expect(mocks.generateContent.mock.calls[0][0].config).not.toHaveProperty('topK');
  });
  it('truncates input sent to the SDK at the exported prompt bound', async () => {
    const adapter = load();
    const rawPrompt = 'x'.repeat(adapter.MAX_PROMPT_LEN + 40);
    await adapter.handleEvent(event({ model: 'gemini-3.6-flash', prompt: rawPrompt }));
    expect(mocks.generateContent.mock.calls[0][0].contents).toBe('x'.repeat(adapter.MAX_PROMPT_LEN));
  });
  it.each(['gemini-3.6-flash', 'gemini-3.8-flash'])('falls %s to 2.5 and never reverses an explicit 2.5 choice', async primary => {
    mocks.generateContent.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce({ text: 'secondary' });
    const adapter = load(); const fallback = await adapter.handleEvent(event({ model: primary, prompt: 'hello' }));
    expect(json(fallback)).toMatchObject({ model_used: 'gemini-2.5-flash', fallback_used: true });
    adapter.resetAdapterState(); mocks.generateContent.mockReset().mockResolvedValue({ text: 'chosen' });
    const explicit = await adapter.handleEvent(event({ model: 'gemini-2.5-flash', prompt: 'hello' }));
    expect(json(explicit)).toMatchObject({ model_used: 'gemini-2.5-flash', fallback_used: false });
    expect(mocks.generateContent.mock.calls).toHaveLength(1);
  });
  it.each([
    ['empty text', { text: '' }, { text: ' ' }],
    ['malformed response', {}, null],
  ])('returns truthful local fallback metadata when both models yield %s', async (_name, primaryResponse, secondaryResponse) => {
    mocks.generateContent.mockResolvedValueOnce(primaryResponse).mockResolvedValueOnce(secondaryResponse);
    const adapter = load();
    const response = await adapter.handleEvent(event({ model: 'gemini-3.6-flash', prompt: 'hello' }));
    const payload = json(response);
    expect(payload).toMatchObject({ text: '', model_used: 'local-fallback', fallback_used: true });
    expect(payload.cost_estimate).toBeGreaterThan(0);
    expect(mocks.generateContent.mock.calls.map(([request]) => request.model)).toEqual(['gemini-3.6-flash', 'gemini-2.5-flash']);
  });
  it('does not retry a failed explicit 2.5 attempt when maxRetries is zero', async () => {
    mocks.generateContent.mockRejectedValue(new Error('unavailable'));
    const adapter = load();
    const response = await adapter.handleEvent(event({ model: 'gemini-2.5-flash', prompt: 'hello' }));
    expect(json(response)).toMatchObject({ model_used: 'local-fallback', fallback_used: true });
    expect(mocks.generateContent).toHaveBeenCalledTimes(1);
  });
  it.each(['MAX_TOKENS', 'SAFETY', 'RECITATION', 'OTHER'])('rejects nonempty but incomplete %s output and uses the next model', async finishReason => {
    mocks.generateContent.mockResolvedValueOnce({ text: '{"messages":[{"message":"Our unfinished plan"}]}', candidates: [{ finishReason }] })
      .mockResolvedValueOnce({ text: '{"messages":[{"message":"A complete plan."}]}', candidates: [{ finishReason: 'STOP' }] });
    const adapter = load();
    const response = await adapter.handleEvent(event({ prompt: 'night chat', responseMimeType: 'application/json' }));
    expect(json(response)).toMatchObject({ model_used: 'gemini-2.5-flash', fallback_used: true });
    expect(json(response).text).toContain('A complete plan.');
    expect(mocks.generateContent).toHaveBeenCalledTimes(2);
    expect(mocks.generateContent.mock.calls[0][0].config.maxOutputTokens).toBe(256);
  });
  it('preserves the cost ceiling and daily budget when a night response is incomplete', async () => {
    process.env.ADAPTER_DAILY_BUDGET_USD = '0.000001';
    const adapter = load();
    await adapter.handleEvent(event({ prompt: 'night chat', maxOutputTokens: 100000 }));
    expect(mocks.generateContent).not.toHaveBeenCalled();
    delete process.env.ADAPTER_DAILY_BUDGET_USD;
    adapter.resetAdapterState();
    await adapter.handleEvent(event({ prompt: 'x'.repeat(100000), maxOutputTokens: 100000 }));
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });
  it('rejects the thirty-first request from one client without a generation call', async () => {
    process.env.ADAPTER_DAILY_BUDGET_USD = '1';
    const adapter = load();
    for (let count = 0; count < 30; count += 1) {
      expect((await adapter.handleEvent(event({ prompt: 'hello' }))).statusCode).toBe(200);
    }
    expect(mocks.generateContent).toHaveBeenCalledTimes(30);
    const response = await adapter.handleEvent(event({ prompt: 'hello' }));
    expect(response.statusCode).toBe(429);
    expect(json(response)).toEqual({ error: 'Rate limit exceeded' });
    expect(mocks.generateContent).toHaveBeenCalledTimes(30);
  });
  it('returns local fallback for all failures and applies bounded cost, budget, counters, circuit and generic errors', async () => {
    const adapter = load(); process.env.ADAPTER_DAILY_BUDGET_USD = '0.000001';
    const budget = await adapter.handleEvent(event({ prompt: 'hello' }));
    expect(json(budget)).toMatchObject({ model_used: 'local-fallback', fallback_used: true });
    adapter.resetAdapterState(); delete process.env.ADAPTER_DAILY_BUDGET_USD; mocks.generateContent.mockRejectedValue(new Error('failure'));
    await adapter.handleEvent(event({ prompt: 'hello' })); await adapter.handleEvent(event({ prompt: 'hello' }));
    expect(adapter.getCircuitState()['gemini-3.6-flash'].openUntil).toBeGreaterThan(0);
    expect(adapter.classifyError({ status: 429 })).toBe('rate-limit');
    expect(adapter.getRequestCounters()['gemini-3.6-flash']).toBeGreaterThan(0);
  });
  it('logs one enum-only line per failed model and the local fallback', async () => {
    mocks.generateContent.mockRejectedValue(Object.assign(new Error('limited'), { status: 429 }));
    const adapter = load();
    const response = await adapter.handleEvent(event({ model: 'gemini-3.6-flash', prompt: 'SECRET PROMPT TEXT' }));
    expect(json(response)).toMatchObject({ model_used: 'local-fallback', fallback_used: true });
    const lines = mocks.console.warn.mock.calls.map(([line]) => JSON.parse(line));
    expect(lines).toEqual([
      { event: 'provider_rate_limited', model: 'gemini-3.6-flash', cause: 'rate-limit', fallback: true },
      { event: 'provider_rate_limited', model: 'gemini-2.5-flash', cause: 'rate-limit', fallback: true },
      { event: 'provider_fallback', model: 'local-fallback', cause: 'rate-limit', fallback: true },
    ]);
    expect(Object.keys(lines[0])).toEqual(['event', 'model', 'cause', 'fallback']);
    for (const [line] of mocks.console.warn.mock.calls) expect(line).not.toContain('SECRET PROMPT TEXT');
  });
  it('maps a primary timeout to provider_timeout before the secondary succeeds', async () => {
    mocks.generateContent.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce({ text: 'secondary' });
    const adapter = load();
    const response = await adapter.handleEvent(event({ model: 'gemini-3.6-flash', prompt: 'hello' }));
    expect(json(response)).toMatchObject({ model_used: 'gemini-2.5-flash', fallback_used: true });
    expect(mocks.console.warn.mock.calls.map(([line]) => JSON.parse(line))).toEqual([
      { event: 'provider_timeout', model: 'gemini-3.6-flash', cause: 'timeout', fallback: true },
    ]);
  });
  it('rejects invalid requests without leaking errors', async () => {
    const adapter = load();
    expect((await adapter.handleEvent(event({ model: 'unknown', prompt: 'x' }))).statusCode).toBe(400);
    expect((await adapter.handleEvent(event({}))).statusCode).toBe(400);
    expect((await adapter.handleEvent(event({}, { httpMethod: 'PATCH' }))).statusCode).toBe(405);
  });

  it('exposes a v2 Request/Response entry point with the same behavior', async () => {
    const adapter = load();
    expect(adapter.handler).toBeUndefined();
    const post = await adapter.default(new Request('https://game.example/.netlify/functions/provider-adapter', {
      method: 'POST',
      headers: { Origin: 'https://game.example', 'Content-Type': 'application/json', 'x-nf-client-connection-ip': '198.51.100.12' },
      body: JSON.stringify({ model: 'gemini-2.5-flash', prompt: 'hello' }),
    }));
    expect(post.status).toBe(200);
    expect(post.headers.get('access-control-allow-origin')).toBe('https://game.example');
    expect(await post.json()).toMatchObject({ text: 'model text', model_used: 'gemini-2.5-flash' });

    const preflight = await adapter.default(new Request('https://game.example/.netlify/functions/provider-adapter', {
      method: 'OPTIONS', headers: { Origin: 'https://game.example' },
    }));
    expect(preflight.status).toBe(204);

    const forbidden = await adapter.default(new Request('https://game.example/.netlify/functions/provider-adapter', {
      method: 'POST', headers: { Origin: 'https://evil.example' }, body: '{}',
    }));
    expect(forbidden.status).toBe(403);
  });
});

describe('Gemini spend settlement', () => {
  const MODEL = 'gemini-3.6-flash'; // USD 1.5 input and 7.5 output per 1M tokens, at most 256 output tokens
  const reservedFor = prompt => (Math.ceil(prompt.length / 4) * 0.0015 + 256 * 0.0075) / 1000;
  const ask = async (prompt, usageMetadata) => {
    mocks.generateContent.mockReset().mockResolvedValue({ text: 'model text', usageMetadata });
    mocks.GoogleGenAI.mockReset().mockImplementation(() => ({ models: { get: mocks.get, generateContent: mocks.generateContent } }));
    const reply = json(await load().handleEvent(event({ model: MODEL, prompt })));
    expect(reply.model_used).toBe(MODEL);
    return { cost: reply.cost_estimate, spent: await realGuardStore.getDailySpend({ scope: 'llm' }) };
  };
  beforeEach(() => {
    for (const key of Object.keys(original)) delete process.env[key];
    process.env.API_KEY = 'test-key'; process.env.ALLOWED_ORIGIN = 'https://game.example';
  });
  afterEach(() => { for (const [key, value] of Object.entries(original)) value === undefined ? delete process.env[key] : process.env[key] = value; });

  it('charges the reported usage, with thinking billed as output', async () => {
    const { cost, spent } = await ask('hello', { promptTokenCount: 10, candidatesTokenCount: 20, thoughtsTokenCount: 30 });
    expect(cost).toBeCloseTo((10 * 0.0015 + 50 * 0.0075) / 1000, 6);
    expect(spent).toBeCloseTo(cost, 6);
  });
  it.each([
    undefined, {}, { promptTokenCount: 10 }, { promptTokenCount: -1, candidatesTokenCount: 5 },
    { promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 'many' }, { promptTokenCount: 1e6, candidatesTokenCount: 5 },
  ])('keeps the reservation for missing or implausible usage %j', async (usage) => {
    const { cost, spent } = await ask('hello', usage);
    expect(cost).toBeCloseTo(reservedFor('hello'), 5);
    expect(spent).toBeCloseTo(cost, 6);
  });
  it('settles a Chinese prompt that has more tokens than its length suggested', async () => {
    const prompt = '汉'.repeat(1000); // estimated as 250 tokens
    const { cost, spent } = await ask(prompt, { promptTokenCount: 900, candidatesTokenCount: 40 });
    expect(cost).toBeCloseTo((900 * 0.0015 + 40 * 0.0075) / 1000, 6);
    expect(cost).toBeLessThan(reservedFor(prompt));
    expect(spent).toBeCloseTo(cost, 6);
  });
  it('records the part of a real cost that is above the reservation', async () => {
    const prompt = '汉'.repeat(3000);
    const { cost, spent } = await ask(prompt, { promptTokenCount: 2800, candidatesTokenCount: 256 });
    expect(cost).toBeCloseTo((2800 * 0.0015 + 256 * 0.0075) / 1000, 5);
    expect(cost).toBeGreaterThan(reservedFor(prompt));
    expect(spent).toBeCloseTo(cost, 6);
  });
});

describe('deployed adapter runtime', () => {
  const url = 'https://game.example/.netlify/functions/provider-adapter';
  const catalog = { headers: { Origin: 'https://game.example' } };
  const settled = () => new Promise(resolve => setTimeout(resolve, 5));
  beforeEach(() => {
    for (const key of Object.keys(original)) delete process.env[key];
    process.env.ALLOWED_ORIGIN = 'https://game.example';
    process.env.DEEPSEEK_API_KEY = 'test-deepseek-key';
    mocks.fetch.mockReset();
  });
  afterEach(() => { for (const [key, value] of Object.entries(original)) value === undefined ? delete process.env[key] : process.env[key] = value; });

  it('hands telemetry to the platform instead of leaving it detached', async () => {
    mocks.fetch.mockResolvedValue(httpResponse(deepseekResponse()));
    const waitUntil = vi.fn();
    const response = await load().default(new Request(url, {
      method: 'POST', ...catalog, body: JSON.stringify({ model: 'deepseek-flash', prompt: 'hello' }),
    }), { ip: '198.51.100.20', waitUntil });
    expect(response.status).toBe(200);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await waitUntil.mock.calls[0][0];
    expect((await realGuardStore.readDailyTelemetry()).counters).toMatchObject({ llm_calls: 1, llm_success: 1, 'llm_model:deepseek-flash': 1 });
  });

  it('answers an Origin-less request as the exact origin it was sent to', async () => {
    process.env.ALLOWED_ORIGIN = 'http://game.example,https://game.example';
    delete process.env.DEEPSEEK_API_KEY;
    const response = await load().default(new Request(url, { headers: { 'sec-fetch-site': 'same-origin' } }), {});
    expect([response.status, response.headers.get('access-control-allow-origin')]).toEqual([200, 'https://game.example']);
  });

  it('shares one probe of each catalog between concurrent cold requests', async () => {
    process.env.ARK_API_KEY = 'test-ark-key';
    process.env.API_KEY = 'test-key';
    mocks.get.mockReset().mockImplementation(async ({ model }) => { await settled(); return { name: `models/${model}` }; });
    mocks.GoogleGenAI.mockReset().mockImplementation(() => ({ models: { get: mocks.get } }));
    mocks.fetch.mockImplementation(async () => { await settled(); return httpResponse({ data: [{ id: 'deepseek-flash' }] }); });
    const adapter = load();
    const answers = await Promise.all(Array.from({ length: 5 }, async () => (await adapter.default(new Request(url, catalog), {})).json()));
    expect(new Set(answers.map(answer => JSON.stringify(answer))).size).toBe(1);
    expect(answers[0].verified_models).toEqual(['deepseek-flash', 'gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-2.5-flash']);
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(mocks.get).toHaveBeenCalledTimes(3);
  });

  it('does not let one cancelled request end the probe that others wait for', async () => {
    let release;
    mocks.fetch.mockImplementation(() => new Promise(resolve => { release = resolve; }));
    const adapter = load();
    const leaving = new AbortController();
    const first = adapter.default(new Request(url, { ...catalog, signal: leaving.signal }), {});
    const second = adapter.default(new Request(url, catalog), {});
    await settled();
    leaving.abort();
    await first;
    release(httpResponse({ data: [{ id: 'deepseek-flash' }] }));
    expect((await (await second).json()).verified_models).toEqual(['deepseek-flash']);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it('starts again after a probe that hung or failed', async () => {
    vi.useFakeTimers();
    mocks.fetch.mockImplementationOnce(() => new Promise(() => {}));
    const adapter = load();
    const hung = adapter.handleEvent(event({}, { httpMethod: 'GET' }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(json(await hung).verified_models).toEqual([]);
    mocks.fetch.mockRejectedValueOnce(new Error('offline'));
    expect(json(await adapter.handleEvent(event({}, { httpMethod: 'GET' }))).verified_models).toEqual([]);
    mocks.fetch.mockResolvedValueOnce(httpResponse({ data: [{ id: 'deepseek-flash' }] }));
    expect(json(await adapter.handleEvent(event({}, { httpMethod: 'GET' }))).verified_models).toEqual(['deepseek-flash']);
    expect(vi.getTimerCount()).toBe(0);
  });
});

const deepseekResponse = (overrides = {}) => ({
  choices: [{ finish_reason: 'stop', message: { content: '{"en":"Complete dialogue"}', reasoning_content: 'PRIVATE REASONING' } }],
  usage: { prompt_tokens: 100, completion_tokens: 200 },
  ...overrides,
});
const httpResponse = payload => ({ ok: true, status: 200, json: async () => payload });

describe('DeepSeek expression routing', () => {
  beforeEach(() => {
    process.env.DEEPSEEK_API_KEY = 'test-deepseek-key';
    delete process.env.ARK_API_KEY;
    delete process.env.SESSION_TOKEN_SECRET; delete process.env.ADAPTER_SOFT_DAILY_BUDGET_USD; delete process.env.GUARD_STORE_FAILURE_POLICY;
    process.env.ALLOWED_ORIGIN = 'https://game.example';
    delete process.env.API_KEY; delete process.env.GEMINI_API_KEY;
    delete process.env.ADAPTER_DRY_RUN; delete process.env.ADAPTER_DAILY_BUDGET_USD;
    mocks.fetch.mockReset().mockResolvedValue(httpResponse(deepseekResponse()));
    mocks.generateContent.mockReset(); mocks.get.mockReset();
    mocks.console.warn.mockClear();
  });
  afterEach(() => {
    for (const [key, value] of Object.entries(original)) value === undefined ? delete process.env[key] : process.env[key] = value;
    vi.useRealTimers();
  });
  it.each([
    ['easy', 'deepseek-flash', 'low', 1024],
    ['normal', 'deepseek-flash', 'high', 1536],
    ['hard', 'deepseek-v4-pro', 'max', 2048],
  ])('routes %s automatically with the actual reasoning parameter', async (difficulty, model, effort, maxTokens) => {
    const result = await load().handleEvent(event({ model: 'deepseek-auto', difficulty, prompt: 'Return JSON dialogue', responseMimeType: 'application/json', reasoning_effort: 'ultra', max_tokens: 999999 }));
    expect(result.statusCode).toBe(200);
    expect(json(result)).toMatchObject({ model_used: model, reasoning_effort: effort, fallback_used: false, text: '{"en":"Complete dialogue"}' });
    const [url, options] = mocks.fetch.mock.calls[0];
    expect(url).toBe('https://api.deepseek.com/chat/completions');
    expect(options.headers.Authorization).toBe('Bearer test-deepseek-key');
    expect(options.redirect).toBe('error');
    expect(JSON.parse(options.body)).toMatchObject({ model, reasoning_effort: effort, thinking: { type: 'enabled' }, max_tokens: maxTokens, response_format: { type: 'json_object' } });
    expect(JSON.parse(options.body)).not.toHaveProperty('temperature');
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE REASONING|test-deepseek-key|reasoning_content/);
    expect(mocks.generateContent).not.toHaveBeenCalled();
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });
  it.each(['deepseek-flash', 'deepseek-v4-pro'])('keeps an explicit %s choice at Expert while using max effort', async model => {
    const result = await load().handleEvent(event({ model, difficulty: 'hard', prompt: 'hello' }));
    expect(json(result)).toMatchObject({ model_used: model, reasoning_effort: 'max' });
    expect(JSON.parse(mocks.fetch.mock.calls[0][1].body).model).toBe(model);
  });
  it.each(['deepseek-flash', 'deepseek-v4-pro'].flatMap(model => [['easy', 'low'], ['normal', 'high'], ['hard', 'max']].map(([difficulty, effort]) => [model, difficulty, effort])))('preserves assigned %s at %s with %s effort for day and night JSON', async (model, difficulty, effort) => {
    for (const prompt of ['Return daytime JSON speech', 'Return night messages JSON']) {
      mocks.fetch.mockClear();
      const response = await load().handleEvent(event({ model, difficulty, prompt, responseMimeType: 'application/json' }));
      expect(json(response)).toMatchObject({ model_used: model, reasoning_effort: effort, fallback_used: false });
      expect(JSON.parse(mocks.fetch.mock.calls[0][1].body)).toMatchObject({ model, reasoning_effort: effort });
      expect(mocks.fetch).toHaveBeenCalledTimes(1);
    }
  });
  it.each(['deepseek-flash', 'deepseek-v4-pro'])('exposes only verified partial model %s, leaving backup unverified', async id => {
    mocks.fetch.mockResolvedValue(httpResponse({ data: [{ id }, { id: 'future-unimplemented' }] }));
    const result = json(await load().handleEvent(event({}, { httpMethod: 'GET' })));
    expect(result.verified_models).toEqual([id]);
    expect(result.models.map(model => model.id)).toEqual([id, 'gemini-2.5-flash']);
    expect(result.default_model).toBe(id);
  });
  it('discovers both exact models without Gemini credentials or paid generation and caches the catalog', async () => {
    mocks.fetch.mockResolvedValue(httpResponse({ data: [{ id: 'deepseek-flash' }, { id: 'deepseek-v4-pro' }] }));
    const adapter = load();
    const first = await adapter.handleEvent(event({}, { httpMethod: 'GET' }));
    const second = await adapter.handleEvent(event({}, { httpMethod: 'GET' }));
    expect(json(first)).toEqual({ default_model: 'deepseek-auto', verified_models: ['deepseek-flash', 'deepseek-v4-pro'], models: [
      { id: 'deepseek-auto', label: 'Automatic · DeepSeek by difficulty' },
      { id: 'deepseek-flash', label: 'DeepSeek V4.1 Flash' },
      { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro' },
      { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
    ] });
    expect(json(second)).toEqual(json(first));
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.fetch.mock.calls[0][0]).toBe('https://api.deepseek.com/models');
    expect(mocks.fetch.mock.calls[0][1].method).toBe('GET');
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });
  it.each([{}, { data: null }, { data: [{ id: 'deepseek-v4.1-flash' }] }])('does not expose malformed or guessed models from metadata %j', async payload => {
    mocks.fetch.mockResolvedValue(httpResponse(payload));
    const result = await load().handleEvent(event({}, { httpMethod: 'GET' }));
    expect(json(result).models.map(model => model.id)).toEqual(['gemini-2.5-flash']);
  });
  it.each([401, 403, 429, 503])('fails closed on HTTP %s without leaking response data or retrying', async status => {
    mocks.fetch.mockResolvedValue({ ok: false, status, json: async () => ({ error: 'PRIVATE PROVIDER ERROR' }) });
    const adapter = load();
    const discovery = await adapter.handleEvent(event({}, { httpMethod: 'GET' }));
    expect(json(discovery).models.map(model => model.id)).toEqual(['gemini-2.5-flash']);
    mocks.fetch.mockClear();
    const result = await adapter.handleEvent(event({ model: 'deepseek-auto', prompt: 'PRIVATE PROMPT' }));
    const payload = json(result);
    expect(payload).toMatchObject({ text: '', model_used: 'local-fallback', fallback_used: true });
    expect(payload.cost_estimate).toBeGreaterThan(0);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(mocks.console.warn.mock.calls)).not.toMatch(/PRIVATE|test-deepseek-key/);
  });
  it('requires a DeepSeek key even when the Gemini key exists', async () => {
    delete process.env.DEEPSEEK_API_KEY; process.env.API_KEY = 'test-gemini';
    const result = await load().handleEvent(event({ model: 'deepseek-auto', prompt: 'hello' }));
    expect(json(result).model_used).toBe('local-fallback');
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });
  it('validates origin, model and difficulty before any DeepSeek work', async () => {
    const adapter = load();
    expect((await adapter.handleEvent(event({ model: 'deepseek-auto', prompt: 'hello' }, { headers: { origin: 'https://evil.example' } }))).statusCode).toBe(403);
    for (const difficulty of ['max', '__proto__', null, {}, []]) {
      expect((await adapter.handleEvent(event({ model: 'deepseek-auto', difficulty, prompt: 'hello' }))).statusCode).toBe(400);
    }
    expect((await adapter.handleEvent(event({ model: 'deepseek-v4.1-flash', prompt: 'hello' }))).statusCode).toBe(400);
    expect((await adapter.handleEvent(event({}, { body: 'null' }))).statusCode).toBe(400);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it.each([
    { choices: [{ finish_reason: 'length', message: { content: '{"en":"partial"}' } }] },
    { choices: [{ finish_reason: 'content_filter', message: { content: '{}' } }] },
    { choices: [{ finish_reason: 'stop', message: { content: '', reasoning_content: 'PRIVATE REASONING' } }] },
    { choices: [{ finish_reason: 'stop', message: { content: 'broken json' } }] },
    { choices: [{ finish_reason: 'stop', message: { content: 'null' } }] },
    { choices: [{ finish_reason: 'stop', message: { content: '[]' } }] },
  ])('rejects incomplete, empty and invalid JSON outputs', async payload => {
    mocks.fetch.mockResolvedValue(httpResponse(payload));
    const result = await load().handleEvent(event({ model: 'deepseek-auto', prompt: 'hello', responseMimeType: 'application/json' }));
    expect(json(result).model_used).toBe('local-fallback');
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });
  it('aborts a hung generation after 22 seconds and returns local fallback', async () => {
    vi.useFakeTimers();
    mocks.fetch.mockImplementation(() => new Promise(() => {}));
    const pending = load().handleEvent(event({ model: 'deepseek-auto', prompt: 'hello' }));
    await vi.advanceTimersByTimeAsync(0);
    const signal = mocks.fetch.mock.calls[0][1].signal;
    await vi.advanceTimersByTimeAsync(22000);
    expect(json(await pending).model_used).toBe('local-fallback');
    expect(signal.aborted).toBe(true);
    expect(mocks.console.warn.mock.calls.map(([line]) => JSON.parse(line).cause)).toContain('timeout');
    expect(vi.getTimerCount()).toBe(0);
  });
  it('bounds read-only discovery to 5 seconds', async () => {
    vi.useFakeTimers();
    mocks.fetch.mockImplementation(() => new Promise(() => {}));
    const pending = load().handleEvent(event({}, { httpMethod: 'GET' }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(json(await pending).default_model).toBe('gemini-2.5-flash');
    expect(mocks.fetch.mock.calls[0][1].signal.aborted).toBe(true);
  });
  it('retains budget and circuit guards, including full reasoning and UTF-8 input', async () => {
    const adapter = load();
    process.env.ADAPTER_DAILY_BUDGET_USD = '0.000001';
    await adapter.handleEvent(event({ model: 'deepseek-auto', difficulty: 'hard', prompt: 'hello' }));
    expect(mocks.fetch).not.toHaveBeenCalled();
    process.env.ADAPTER_DAILY_BUDGET_USD = '0.02';
    adapter.resetAdapterState();
    await adapter.handleEvent(event({ model: 'deepseek-auto', difficulty: 'hard', prompt: '汉'.repeat(6000) }));
    expect(mocks.fetch).not.toHaveBeenCalled(); // conservative UTF-8 input + 2048 output exceeds $0.02
    process.env.ADAPTER_DAILY_BUDGET_USD = '1';
    mocks.fetch.mockRejectedValue(new Error('offline'));
    await adapter.handleEvent(event({ model: 'deepseek-flash', prompt: 'hello' }));
    await adapter.handleEvent(event({ model: 'deepseek-flash', prompt: 'hello' }));
    await adapter.handleEvent(event({ model: 'deepseek-flash', prompt: 'hello' }));
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(adapter.getCircuitState()['deepseek-flash'].openUntil).toBeGreaterThan(0);
  });
  it('reserves concurrent worst-case costs and settles validated usage', async () => {
    process.env.ADAPTER_DAILY_BUDGET_USD = '0.015';
    const adapter = load();
    let release;
    mocks.fetch.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const first = adapter.handleEvent(event({ model: 'deepseek-v4-pro', difficulty: 'hard', prompt: 'hello' }));
    const second = await adapter.handleEvent(event({ model: 'deepseek-v4-pro', difficulty: 'hard', prompt: 'hello' }));
    expect(json(second).model_used).toBe('local-fallback');
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    release(httpResponse(deepseekResponse()));
    expect(json(await first).cost_estimate).toBeCloseTo(0.000924);
    mocks.fetch.mockResolvedValue(httpResponse(deepseekResponse()));
    const next = await adapter.handleEvent(event({ model: 'deepseek-v4-pro', difficulty: 'hard', prompt: 'hello' }));
    expect(json(next).model_used).toBe('deepseek-v4-pro');
  });
  it.each([undefined, { prompt_tokens: -1, completion_tokens: 1 }, { prompt_tokens: 100, completion_tokens: 999999 }])('keeps the reservation for missing or invalid usage %j', async usage => {
    process.env.ADAPTER_DAILY_BUDGET_USD = '0.015';
    mocks.fetch.mockResolvedValue(httpResponse(deepseekResponse({ usage })));
    const adapter = load();
    const first = await adapter.handleEvent(event({ model: 'deepseek-v4-pro', difficulty: 'hard', prompt: 'hello' }));
    expect(json(first).cost_estimate).toBeGreaterThan(0.008);
    const second = await adapter.handleEvent(event({ model: 'deepseek-v4-pro', difficulty: 'hard', prompt: 'hello' }));
    expect(json(second).model_used).toBe('local-fallback');
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });
  it('does not refund a previous-day request into the next day’s active reservation', async () => {
    vi.useFakeTimers();
    process.env.ADAPTER_DAILY_BUDGET_USD = '0.015';
    vi.setSystemTime(new Date('2026-11-18T23:59:59Z'));
    const releases = [];
    mocks.fetch.mockImplementation(() => new Promise(resolve => { releases.push(resolve); }));
    const adapter = load();
    const request = () => adapter.handleEvent(event({ model: 'deepseek-v4-pro', difficulty: 'hard', prompt: 'hello' }));
    const previousDay = request();
    await vi.advanceTimersByTimeAsync(0);
    vi.setSystemTime(new Date('2026-11-19T00:00:01Z'));
    const currentDay = request();
    await vi.advanceTimersByTimeAsync(0);
    releases[0](httpResponse(deepseekResponse()));
    expect(json(await previousDay).model_used).toBe('deepseek-v4-pro');
    expect(json(await request()).model_used).toBe('local-fallback');
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    releases[1](httpResponse(deepseekResponse()));
    expect(json(await currentDay).model_used).toBe('deepseek-v4-pro');
  });
  it('soft-downgrades pricier requests to doubao-seed-1.6-flash once the soft daily budget is reached and Doubao Flash is verified', async () => {
    process.env.ARK_API_KEY = 'test-ark-key';
    process.env.ADAPTER_SOFT_DAILY_BUDGET_USD = '0.002';
    process.env.ADAPTER_DAILY_BUDGET_USD = '2.00';
    mocks.fetch
      .mockResolvedValueOnce(httpResponse(deepseekResponse()))
      .mockResolvedValueOnce(httpResponse({ data: [{ id: 'doubao-seed-1-6-flash-250615' }] }))
      .mockResolvedValueOnce(httpResponse({
        choices: [{ finish_reason: 'stop', message: { content: '{"en":"Soft fallback dialogue"}' } }],
        usage: { prompt_tokens: 100, completion_tokens: 50 },
      }));
    const adapter = load();
    const first = json(await adapter.handleEvent(event({ model: 'deepseek-flash', prompt: 'hello', responseMimeType: 'application/json' })));
    expect(first.model_used).toBe('deepseek-flash');
    expect(first.fallback_used).toBe(false);
    expect(first).not.toHaveProperty('quota');
    const second = json(await adapter.handleEvent(event({ model: 'deepseek-flash', prompt: 'hello again', responseMimeType: 'application/json' })));
    expect(second.quota).toEqual({ kind: 'site_daily', resets_at: nextUtcMidnight() });
    expect(second.model_used).toBe('doubao-seed-1.6-flash');
    expect(second.fallback_used).toBe(true);
    expect(second.fallback_reason).toBe('soft-tier');
    expect(second.text).toBe('{"en":"Soft fallback dialogue"}');
    expect(mocks.fetch.mock.calls[1][0]).toBe('https://ark.cn-beijing.volces.com/api/v3/models');
    expect(mocks.fetch.mock.calls[2][0]).toBe('https://ark.cn-beijing.volces.com/api/v3/chat/completions');
    delete process.env.ADAPTER_SOFT_DAILY_BUDGET_USD;
    delete process.env.ARK_API_KEY;
  });

  it('reports the per-network daily limit when the IP soft tier is reached', async () => {
    vi.stubEnv('ARK_API_KEY', 'test-ark-key');
    vi.stubEnv('ADAPTER_IP_SOFT_CALLS_PER_DAY', '1');
    mocks.fetch.mockImplementation(async url => httpResponse(String(url).endsWith('/models')
      ? { data: [{ id: 'doubao-seed-1-6-flash-250615' }] }
      : deepseekResponse()));
    const adapter = load();
    const request = () => adapter.handleEvent(event({ model: 'deepseek-flash', prompt: 'hello' }));
    expect(json(await request())).not.toHaveProperty('quota');
    expect(json(await request())).toMatchObject({
      model_used: 'doubao-seed-1.6-flash', fallback_reason: 'soft-tier',
      quota: { kind: 'network_daily', resets_at: nextUtcMidnight() },
    });
  });

  it('reports an exhausted site budget, including when it also blocks the soft downgrade', async () => {
    vi.stubEnv('ADAPTER_DAILY_BUDGET_USD', '0.000001');
    const exhausted = { model_used: 'local-fallback', quota: { kind: 'site_daily_exhausted', resets_at: nextUtcMidnight() } };
    const adapter = load();
    expect(json(await adapter.handleEvent(event({ model: 'deepseek-flash', prompt: 'hello' })))).toMatchObject(exhausted);

    vi.stubEnv('ARK_API_KEY', 'test-ark-key');
    vi.stubEnv('ADAPTER_IP_SOFT_CALLS_PER_DAY', '1');
    mocks.fetch.mockResolvedValue(httpResponse({ data: [{ id: 'doubao-seed-1-6-flash-250615' }] }));
    await adapter.handleEvent(event({ model: 'deepseek-flash', prompt: 'hello' }));
    expect(json(await adapter.handleEvent(event({ model: 'deepseek-flash', prompt: 'hello' })))).toMatchObject(exhausted);
  });

  it('never labels a provider outage as a quota limit', async () => {
    mocks.fetch.mockRejectedValue(new Error('offline'));
    const adapter = load();
    // The third call is skipped by the open circuit rather than attempted.
    for (let call = 0; call < 3; call += 1) {
      const result = json(await adapter.handleEvent(event({ model: 'deepseek-flash', prompt: 'hello' })));
      expect(result.model_used).toBe('local-fallback');
      expect(result).not.toHaveProperty('quota');
    }
  });

  it('refuses unverified Doubao soft-downgrade and stays within soft daily budget (TODO-05)', async () => {
    process.env.ARK_API_KEY = 'test-ark-key';
    process.env.ADAPTER_SOFT_DAILY_BUDGET_USD = '0.002';
    process.env.ADAPTER_DAILY_BUDGET_USD = '2.00';
    mocks.fetch
      .mockResolvedValueOnce(httpResponse(deepseekResponse()))
      // Ark only exposes Character, not doubao-seed-1.6-flash.
      .mockResolvedValueOnce(httpResponse({ data: [{ id: 'doubao-seed-character-260628' }] }));
    const adapter = load();
    const first = json(await adapter.handleEvent(event({ model: 'deepseek-flash', prompt: 'hello', responseMimeType: 'application/json' })));
    expect(first.model_used).toBe('deepseek-flash');
    const second = json(await adapter.handleEvent(event({ model: 'deepseek-flash', prompt: 'hello again', responseMimeType: 'application/json' })));
    expect(second).toMatchObject({ model_used: 'local-fallback', fallback_used: true, fallback_reason: 'soft-tier' });
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(mocks.fetch.mock.calls[1][0]).toBe('https://ark.cn-beijing.volces.com/api/v3/models');
    delete process.env.ADAPTER_SOFT_DAILY_BUDGET_USD;
    delete process.env.ARK_API_KEY;
  });

  it.each([
    ['lowercase json fence', '```json\n{"en":"Player 3 looks suspicious."}\n```', '{"en":"Player 3 looks suspicious."}'],
    ['uppercase JSON fence', '```JSON\n{"en":"Player 3 looks suspicious."}\n```', '{"en":"Player 3 looks suspicious."}'],
    ['bare markdown fence', '```\n{"en":"Player 3 looks suspicious."}\n```', '{"en":"Player 3 looks suspicious."}'],
    ['leading and trailing prose', 'Here is the speech:\n{"en":"Player 3 looks suspicious."}\nThanks!', '{"en":"Player 3 looks suspicious."}'],
    ['stray prose braces around JSON', 'Note {round 2}: {"en":"Player 3 said {check 4}."} {done}', '{"en":"Player 3 said {check 4}."}'],
  ])('normalizes DeepSeek Pro %s without tripping the circuit breaker', async (_label, content, expected) => {
    mocks.fetch.mockResolvedValue(httpResponse(deepseekResponse({
      choices: [{ finish_reason: 'stop', message: { content, reasoning_content: 'PRIVATE PRO THOUGHT' } }],
    })));
    const adapter = load();
    const result = await adapter.handleEvent(event({
      model: 'deepseek-v4-pro',
      difficulty: 'hard',
      prompt: 'Return JSON dialogue',
      responseMimeType: 'application/json',
    }));
    expect(result.statusCode).toBe(200);
    expect(json(result)).toMatchObject({
      model_used: 'deepseek-v4-pro',
      reasoning_effort: 'max',
      fallback_used: false,
      text: expected,
    });
    expect(adapter.getCircuitState()).toEqual({});
    expect(JSON.stringify(result)).not.toContain('PRIVATE PRO THOUGHT');
  });

  it.each([
    ['root array of objects', '[{"en":"Player 3 looks suspicious."}]'],
    ['fenced array of objects', '```json\n[{"en":"Player 3 looks suspicious."}]\n```'],
    ['prose-wrapped array of objects', 'Messages: [{"speakerId":2,"message":"Attack 4"}]'],
    ['truncated JSON object', '{"en":"Player 3 looks'],
    ['truncated fenced JSON', '```json\n{"en":"Player 3 looks\n```'],
    ['multiple JSON objects', '{"en":"First"} {"en":"Second"}'],
    ['primitive JSON', '42'],
  ])('rejects DeepSeek Pro %s as invalid-json and logs provider_format_error', async (_label, content) => {
    mocks.fetch.mockResolvedValue(httpResponse(deepseekResponse({
      choices: [{ finish_reason: 'stop', message: { content, reasoning_content: 'SECRET CHAIN' } }],
    })));
    const adapter = load();
    const result = await adapter.handleEvent(event({
      model: 'deepseek-v4-pro',
      difficulty: 'hard',
      prompt: 'Return JSON dialogue',
      responseMimeType: 'application/json',
    }));
    expect(json(result)).toMatchObject({ model_used: 'local-fallback', fallback_used: true });
    expect(adapter.getCircuitState()['deepseek-v4-pro']).toMatchObject({ failures: 1, lastError: 'invalid-json' });
    const lines = mocks.console.warn.mock.calls.map(([line]) => JSON.parse(line));
    expect(lines).toEqual([
      { event: 'provider_format_error', model: 'deepseek-v4-pro', cause: 'invalid-json', fallback: true },
      { event: 'provider_fallback', model: 'local-fallback', cause: 'invalid-json', fallback: true },
    ]);
    expect(JSON.stringify(mocks.console.warn.mock.calls)).not.toContain('SECRET CHAIN');
  });

  it('classifies length-exhausted DeepSeek Pro reasoning distinctly from timeout and upstream errors', async () => {
    mocks.fetch.mockResolvedValueOnce(httpResponse({
      choices: [{ finish_reason: 'length', message: { content: '', reasoning_content: 'LONG PRIVATE REASONING' } }],
    })).mockResolvedValueOnce(httpResponse({
      choices: [{ finish_reason: 'length', message: { content: '{"en":"cut off' } }],
    }));
    const adapter = load();
    const exhausted = await adapter.handleEvent(event({
      model: 'deepseek-v4-pro',
      difficulty: 'hard',
      prompt: 'hello',
      responseMimeType: 'application/json',
    }));
    expect(json(exhausted).model_used).toBe('local-fallback');
    expect(adapter.getCircuitState()['deepseek-v4-pro']).toMatchObject({ failures: 1, lastError: 'reasoning-exhausted' });

    const truncated = await adapter.handleEvent(event({
      model: 'deepseek-v4-pro',
      difficulty: 'hard',
      prompt: 'hello',
      responseMimeType: 'application/json',
    }));
    expect(json(truncated).model_used).toBe('local-fallback');
    expect(adapter.getCircuitState()['deepseek-v4-pro']).toMatchObject({ failures: 2, lastError: 'truncated' });
    expect(adapter.getCircuitState()['deepseek-v4-pro'].openUntil).toBeGreaterThan(0);

    const lines = mocks.console.warn.mock.calls.map(([line]) => JSON.parse(line));
    expect(lines[0]).toEqual({ event: 'provider_reasoning_exhausted', model: 'deepseek-v4-pro', cause: 'reasoning-exhausted', fallback: true });
    expect(lines[2]).toEqual({ event: 'provider_truncated', model: 'deepseek-v4-pro', cause: 'truncated', fallback: true });
    expect(JSON.stringify(mocks.console.warn.mock.calls)).not.toContain('LONG PRIVATE REASONING');
  });

  it('caps deepseek-v4-pro at 20s inside Netlify 26s limit and does not start Flash after a full timeout', async () => {
    vi.useFakeTimers();
    mocks.fetch.mockImplementation(() => new Promise(() => {}));
    const adapter = load();
    const pending = adapter.handleEvent(event({
      model: 'deepseek-auto',
      difficulty: 'hard',
      prompt: 'hello',
      responseMimeType: 'application/json',
    }));
    await vi.advanceTimersByTimeAsync(0);
    const signal = mocks.fetch.mock.calls[0][1].signal;
    await vi.advanceTimersByTimeAsync(19999);
    expect(signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const result = json(await pending);
    expect(result).toMatchObject({ model_used: 'local-fallback', fallback_used: true });
    expect(signal.aborted).toBe(true);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(adapter.getCircuitState()['deepseek-v4-pro']).toMatchObject({ failures: 1, lastError: 'timeout' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('falls back from deepseek-auto (hard) to deepseek-flash when Pro circuit is open after timeouts', async () => {
    vi.useFakeTimers();
    const adapter = load();
    // Two Pro timeouts open the deepseek-v4-pro circuit.
    mocks.fetch.mockImplementation(() => new Promise(() => {}));
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const pending = adapter.handleEvent(event({ model: 'deepseek-auto', difficulty: 'hard', prompt: 'hello' }));
      await vi.advanceTimersByTimeAsync(20000);
      expect(json(await pending).model_used).toBe('local-fallback');
    }
    expect(adapter.getCircuitState()['deepseek-v4-pro'].openUntil).toBeGreaterThan(Date.now());

    // Next deepseek-auto (hard) skips Pro immediately and degrades gracefully to Flash (high).
    mocks.fetch.mockReset().mockResolvedValueOnce(httpResponse(deepseekResponse({
      choices: [{ finish_reason: 'stop', message: { content: '{"en":"Flash recovery speech"}' } }],
    })));
    const recovered = json(await adapter.handleEvent(event({
      model: 'deepseek-auto',
      difficulty: 'hard',
      prompt: 'hello',
      responseMimeType: 'application/json',
    })));
    expect(recovered).toMatchObject({
      model_used: 'deepseek-flash',
      reasoning_effort: 'high',
      fallback_used: true,
      text: '{"en":"Flash recovery speech"}',
    });
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(mocks.fetch.mock.calls[0][1].body)).toMatchObject({
      model: 'deepseek-flash',
      reasoning_effort: 'high',
      max_tokens: 1536,
    });

    // Explicit deepseek-v4-pro never silently switches to Flash even when Pro circuit is open.
    mocks.fetch.mockClear();
    const explicit = json(await adapter.handleEvent(event({
      model: 'deepseek-v4-pro',
      difficulty: 'hard',
      prompt: 'hello',
      responseMimeType: 'application/json',
    })));
    expect(explicit.model_used).toBe('local-fallback');
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('degrades deepseek-auto (hard) to deepseek-flash on fast Pro failure within synchronous budget, but never on auth or 429', async () => {
    const adapter = load();
    mocks.fetch
      .mockResolvedValueOnce(httpResponse({
        choices: [{ finish_reason: 'length', message: { content: '', reasoning_content: 'EXHAUSTED' } }],
      }))
      .mockResolvedValueOnce(httpResponse(deepseekResponse({
        choices: [{ finish_reason: 'stop', message: { content: '{"en":"Fast fallback speech"}' } }],
      })));
    const fastFallback = json(await adapter.handleEvent(event({
      model: 'deepseek-auto',
      difficulty: 'hard',
      prompt: 'hello',
      responseMimeType: 'application/json',
    })));
    expect(fastFallback).toMatchObject({
      model_used: 'deepseek-flash',
      reasoning_effort: 'high',
      fallback_used: true,
      text: '{"en":"Fast fallback speech"}',
    });
    expect(mocks.fetch).toHaveBeenCalledTimes(2);

    // Auth and rate-limit errors never trigger a second paid call.
    for (const status of [401, 403, 429]) {
      adapter.resetAdapterState();
      mocks.fetch.mockReset().mockResolvedValue({ ok: false, status, json: async () => ({}) });
      const res = json(await adapter.handleEvent(event({
        model: 'deepseek-auto',
        difficulty: 'hard',
        prompt: 'hello',
        responseMimeType: 'application/json',
      })));
      expect(res.model_used).toBe('local-fallback');
      expect(mocks.fetch).toHaveBeenCalledTimes(1);
    }
  });

  it('preserves budget ceilings and the strict hard > normal > easy DeepSeek difficulty gradient', () => {
    const adapter = load();
    expect(adapter.DEFAULT_DAILY_BUDGET_USD).toBe(2.0);
    expect(adapter.DEFAULT_SOFT_DAILY_BUDGET_USD).toBe(1.0);
    expect(adapter.DEEPSEEK_COST_CEILING_PER_CALL).toBe(0.05);
    expect(adapter.MODEL_REGISTRY['deepseek-v4-pro'].timeout).toBe(20000);
    expect(adapter.MODEL_REGISTRY['deepseek-flash'].timeout).toBe(22000);
    expect(adapter.DIFFICULTY_PROFILES.easy).toEqual({ model: 'deepseek-flash', effort: 'low', maxTokens: 1024 });
    expect(adapter.DIFFICULTY_PROFILES.normal).toEqual({ model: 'deepseek-flash', effort: 'high', maxTokens: 1536 });
    expect(adapter.DIFFICULTY_PROFILES.hard).toEqual({ model: 'deepseek-v4-pro', effort: 'max', maxTokens: 2048 });
    expect(adapter.DIFFICULTY_PROFILES.hard.maxTokens).toBeGreaterThan(adapter.DIFFICULTY_PROFILES.normal.maxTokens);
    expect(adapter.DIFFICULTY_PROFILES.normal.maxTokens).toBeGreaterThan(adapter.DIFFICULTY_PROFILES.easy.maxTokens);
  });
});

const arkResponse = (overrides = {}) => ({
  choices: [{ finish_reason: 'stop', message: { content: '{"en":"Doubao dialogue"}' } }],
  usage: { prompt_tokens: 120, completion_tokens: 90 },
  ...overrides,
});

describe('Doubao expression routing through Volcano Ark', () => {
  beforeEach(() => {
    process.env.ARK_API_KEY = 'test-ark-key';
    process.env.ALLOWED_ORIGIN = 'https://game.example';
    delete process.env.DEEPSEEK_API_KEY; delete process.env.API_KEY; delete process.env.GEMINI_API_KEY;
    delete process.env.SESSION_TOKEN_SECRET; delete process.env.ADAPTER_SOFT_DAILY_BUDGET_USD; delete process.env.GUARD_STORE_FAILURE_POLICY;
    delete process.env.ADAPTER_DRY_RUN; delete process.env.ADAPTER_DAILY_BUDGET_USD; delete process.env.ARK_DOUBAO_MODEL;
    mocks.fetch.mockReset().mockResolvedValue(httpResponse(arkResponse()));
    mocks.get.mockReset(); mocks.generateContent.mockReset();
    mocks.console.warn.mockClear();
  });
  afterEach(() => {
    for (const [key, value] of Object.entries(original)) value === undefined ? delete process.env[key] : process.env[key] = value;
    vi.useRealTimers();
  });
  it('calls Ark with the versioned model, no paid reasoning and the JSON contract', async () => {
    const result = await load().handleEvent(event({ model: 'doubao-seed-1.6-flash', prompt: 'Return JSON dialogue', responseMimeType: 'application/json', difficulty: 'normal' }));
    expect(result.statusCode).toBe(200);
    expect(json(result)).toMatchObject({ model_used: 'doubao-seed-1.6-flash', fallback_used: false, text: '{"en":"Doubao dialogue"}' });
    expect(json(result).cost_estimate).toBeCloseTo(0.0000215, 6);
    const [url, options] = mocks.fetch.mock.calls[0];
    expect(url).toBe('https://ark.cn-beijing.volces.com/api/v3/chat/completions');
    expect(options.headers.Authorization).toBe('Bearer test-ark-key');
    expect(options.redirect).toBe('error');
    const body = JSON.parse(options.body);
    expect(body).toMatchObject({ model: 'doubao-seed-1-6-flash-250615', max_tokens: 512, thinking: { type: 'disabled' }, response_format: { type: 'json_object' } });
    expect(body).not.toHaveProperty('reasoning_effort');
    expect(mocks.generateContent).not.toHaveBeenCalled();
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });
  const newRoutes = [
    ['doubao-seed-character', 'doubao-seed-character-260628', undefined, 0.000281690],
    ['doubao-seed-2.1-lite', 'doubao-seed-2-1-lite-260915', { type: 'disabled' }, 0.000380282],
  ];

  it.each(newRoutes)('routes and settles usage for %s independently of the Flash override', async (model, upstream, thinking, outputCost) => {
    process.env.ARK_DOUBAO_MODEL = 'doubao-seed-1-6-flash-251115';
    const adapter = load();
    const result = json(await adapter.handleEvent(event({ model, prompt: 'hello', responseMimeType: 'application/json' })));
    expect(result).toMatchObject({ model_used: model, fallback_used: false });
    expect(result.cost_estimate).toBeCloseTo(Math.ceil(((120 * 0.000112676 + 90 * outputCost) / 1000) * 1e6) / 1e6, 6);
    const body = JSON.parse(mocks.fetch.mock.calls[0][1].body);
    expect(body).toMatchObject({ model: upstream, max_tokens: 512, response_format: { type: 'json_object' } });
    if (thinking) expect(body.thinking).toEqual(thinking);
    else expect(body).not.toHaveProperty('thinking');
    expect(body).not.toHaveProperty('reasoning_effort');
    expect(adapter.getRequestCounters()).toMatchObject({ [model]: 1 });
  });

  it.each(newRoutes)('retries %s once on HTTP 400 and isolates its circuit', async (model, upstream, thinking) => {
    const adapter = load();
    mocks.fetch.mockResolvedValue({ ok: false, status: 400, json: async () => ({}) });
    const request = event({ model, prompt: 'hello', responseMimeType: 'application/json' });
    for (let attempt = 0; attempt < 3; attempt++) {
      expect(json(await adapter.handleEvent(request)).model_used).toBe('local-fallback');
    }
    expect(mocks.fetch).toHaveBeenCalledTimes(4);
    const retry = JSON.parse(mocks.fetch.mock.calls[1][1].body);
    expect(retry).toMatchObject({ model: upstream, max_tokens: 512 });
    expect(retry).not.toHaveProperty('response_format');
    if (thinking) expect(retry.thinking).toEqual(thinking);
    else expect(retry).not.toHaveProperty('thinking');
    mocks.fetch.mockResolvedValue(httpResponse(arkResponse()));
    const other = newRoutes.find(([id]) => id !== model)[0];
    expect(json(await adapter.handleEvent(event({ model: other, prompt: 'hello' }))).model_used).toBe(other);
  });

  it.each([
    ['{"en":"Usable dialogue"}', 'doubao-seed-character'],
    ['Plain dialogue', 'local-fallback'],
  ])('keeps the JSON contract after Character retries with %s', async (content, expected) => {
    mocks.fetch
      .mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({}) })
      .mockResolvedValueOnce(httpResponse(arkResponse({
        choices: [{ finish_reason: 'stop', message: { content } }],
      })));
    const request = event({ model: 'doubao-seed-character', prompt: 'hello', responseMimeType: 'application/json' });
    expect(json(await load().handleEvent(request)).model_used).toBe(expected);
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
  });

  it('exposes only the listed subset, with catalog labels', async () => {
    mocks.fetch.mockResolvedValue(httpResponse({ data: [
      { id: 'doubao-seed-character-260628' },
      { id: 'doubao-seed-2-1-lite-260914' },
    ] }));
    const adapter = load();
    const request = event({}, { httpMethod: 'GET' });
    const result = json(await adapter.handleEvent(request));
    expect(result.verified_models).toEqual(['doubao-seed-character']);
    expect(result.models.slice(1)).toEqual([{ id: 'doubao-seed-character', label: 'Doubao Seed Character' }]);
    expect(json(await adapter.handleEvent(request))).toEqual(result);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it('honours an ARK_DOUBAO_MODEL override without changing the client id', async () => {
    process.env.ARK_DOUBAO_MODEL = 'doubao-seed-1-6-flash-251115';
    const result = await load().handleEvent(event({ model: 'doubao-seed-1.6-flash', prompt: 'hello' }));
    expect(json(result).model_used).toBe('doubao-seed-1.6-flash');
    expect(JSON.parse(mocks.fetch.mock.calls[0][1].body).model).toBe('doubao-seed-1-6-flash-251115');
  });
  it('retries once with the minimal body when Ark rejects an optional parameter', async () => {
    mocks.fetch
      .mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({ error: 'unsupported parameter' }) })
      .mockResolvedValueOnce(httpResponse(arkResponse()));
    const result = await load().handleEvent(event({ model: 'doubao-seed-1.6-flash', prompt: 'hello', responseMimeType: 'application/json' }));
    expect(json(result).model_used).toBe('doubao-seed-1.6-flash');
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    const retry = JSON.parse(mocks.fetch.mock.calls[1][1].body);
    expect(retry).toMatchObject({ model: 'doubao-seed-1-6-flash-250615', max_tokens: 512 });
    expect(retry).not.toHaveProperty('thinking');
    expect(retry).not.toHaveProperty('response_format');
  });
  it('does not charge the attempt that Ark rejected, and needs no budget for two', async () => {
    const model = 'doubao-seed-2.1-lite'; // each attempt reserves about USD 0.00021
    process.env.ADAPTER_DAILY_BUDGET_USD = '0.0003';
    const rejected = { ok: false, status: 400, json: async () => ({}) };
    mocks.fetch.mockResolvedValueOnce(rejected).mockResolvedValueOnce(httpResponse(arkResponse()));
    const reply = json(await load().handleEvent(event({ model, prompt: 'hello' })));
    expect(reply.model_used).toBe(model);
    expect(reply.cost_estimate).toBeCloseTo((120 * 0.000112676 + 90 * 0.000380282) / 1000, 5);
    expect(await realGuardStore.getDailySpend({ scope: 'llm' })).toBeCloseTo(reply.cost_estimate, 6);

    realGuardStore.resetGuardMemory();
    mocks.fetch.mockReset().mockResolvedValue(rejected);
    const both = json(await load().handleEvent(event({ model, prompt: 'hello' })));
    expect(both.model_used).toBe('local-fallback');
    expect(both.cost_estimate).toBeGreaterThan(0);
    expect(both.cost_estimate).toBeLessThan(0.0003);
    expect(await realGuardStore.getDailySpend({ scope: 'llm' })).toBeCloseTo(both.cost_estimate, 6);
  });
  it('falls back to local dialogue when Ark rejects both attempts', async () => {
    mocks.fetch.mockResolvedValue({ ok: false, status: 400, json: async () => ({ error: 'PRIVATE PROVIDER ERROR' }) });
    const result = await load().handleEvent(event({ model: 'doubao-seed-1.6-flash', prompt: 'PRIVATE PROMPT' }));
    const payload = json(result);
    expect(payload).toMatchObject({ text: '', model_used: 'local-fallback', fallback_used: true });
    expect(payload.cost_estimate).toBeGreaterThan(0);
    expect(JSON.stringify(mocks.console.warn.mock.calls)).not.toMatch(/PRIVATE|test-ark-key/);
  });
  it.each([
    { choices: [{ finish_reason: 'length', message: { content: '{"en":"partial"}' } }] },
    { choices: [{ finish_reason: 'stop', message: { content: '' } }] },
    { choices: [{ finish_reason: 'stop', message: { content: 'broken json' } }] },
    { choices: [{ finish_reason: 'stop', message: { content: '[]' } }] },
  ])('rejects incomplete and non-object JSON output %#', async payload => {
    mocks.fetch.mockResolvedValue(httpResponse(payload));
    const result = await load().handleEvent(event({ model: 'doubao-seed-1.6-flash', prompt: 'hello', responseMimeType: 'application/json' }));
    expect(json(result).model_used).toBe('local-fallback');
  });
  it('accepts and normalizes a fenced JSON reply', async () => {
    mocks.fetch.mockResolvedValue(httpResponse(arkResponse({
      choices: [{ finish_reason: 'stop', message: { content: '```json\n{"en":"Fenced dialogue"}\n```' } }],
    })));
    const result = await load().handleEvent(event({ model: 'doubao-seed-1.6-flash', prompt: 'hello', responseMimeType: 'application/json' }));
    expect(json(result)).toMatchObject({ model_used: 'doubao-seed-1.6-flash', text: '{"en":"Fenced dialogue"}' });
  });
  it.each(['doubao-seed-1.6-flash', ...newRoutes.map(([id]) => id)])('requires an Ark key even when Gemini and DeepSeek keys exist (%s)', async model => {
    delete process.env.ARK_API_KEY;
    process.env.API_KEY = 'test-gemini'; process.env.DEEPSEEK_API_KEY = 'test-deepseek-key';
    const result = await load().handleEvent(event({ model, prompt: 'hello' }));
    expect(json(result).model_used).toBe('local-fallback');
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });
  it('exposes Doubao only when the Models API lists the configured version', async () => {
    mocks.fetch.mockResolvedValue(httpResponse({ data: [{ id: 'doubao-seed-1-6-flash-250615' }, { id: 'future-unimplemented' }] }));
    const adapter = load();
    const result = json(await adapter.handleEvent(event({}, { httpMethod: 'GET' })));
    expect(mocks.fetch.mock.calls[0][0]).toBe('https://ark.cn-beijing.volces.com/api/v3/models');
    expect(result.default_model).toBe('gemini-2.5-flash');
    expect(result.models.map(model => model.id)).toEqual(['gemini-2.5-flash', 'doubao-seed-1.6-flash']);
    expect(result.verified_models).toEqual(['doubao-seed-1.6-flash']);
  });
  it('does not expose a version the account cannot call', async () => {
    process.env.ARK_DOUBAO_MODEL = 'doubao-seed-1-7-flash-259999';
    mocks.fetch.mockResolvedValue(httpResponse({ data: [{ id: 'doubao-seed-1-6-flash-250615' }] }));
    const result = json(await load().handleEvent(event({}, { httpMethod: 'GET' })));
    expect(result.models.map(model => model.id)).toEqual(['gemini-2.5-flash']);
    expect(result.verified_models).toEqual([]);
  });
  it('keeps the client id whitelisted and rejects unknown Doubao ids', async () => {
    const adapter = load();
    expect((await adapter.handleEvent(event({ model: 'doubao-seed-1.6-pro', prompt: 'hello' }))).statusCode).toBe(400);
    expect((await adapter.handleEvent(event({ model: 'doubao-seed-1.6-flash', prompt: 'hello' }, { headers: { origin: 'https://evil.example' } }))).statusCode).toBe(403);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it.each(['doubao-seed-1.6-flash', ...newRoutes.map(([id]) => id)])('aborts a hung Ark call at 20 seconds and returns local dialogue (%s)', async model => {
    vi.useFakeTimers();
    mocks.fetch.mockImplementation(() => new Promise(() => {}));
    const pending = load().handleEvent(event({ model, prompt: 'hello' }));
    await vi.advanceTimersByTimeAsync(0);
    const signal = mocks.fetch.mock.calls[0][1].signal;
    await vi.advanceTimersByTimeAsync(20000);
    expect(json(await pending).model_used).toBe('local-fallback');
    expect(signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('session token admission and atomic guardStore spend accounting', () => {
  const SECRET = 'test-session-secret-at-least-16-chars';

  const createCasMemoryStore = () => {
    const map = new Map();
    let version = 0;
    return {
      entries: map,
      getWithMetadata: async (key) => {
        const entry = map.get(key);
        if (!entry) return null;
        return { data: JSON.parse(JSON.stringify(entry.value)), etag: entry.etag, metadata: {} };
      },
      set: async (key, raw, options = {}) => {
        await Promise.resolve();
        const existing = map.get(key);
        if (options?.onlyIfNew && existing) return { modified: false, etag: existing.etag };
        if (options?.onlyIfMatch && (!existing || existing.etag !== options.onlyIfMatch)) {
          return { modified: false, etag: existing?.etag ?? null };
        }
        version += 1;
        const etag = `v-${version}`;
        map.set(key, { value: JSON.parse(raw), etag });
        return { modified: true, etag };
      },
    };
  };

  beforeEach(() => {
    realGuardStore.resetGuardMemory();
    realGuardStore.setBlobsStoreForTest(null);
    delete process.env.DEEPSEEK_API_KEY;
    delete process.env.ARK_API_KEY;
    delete process.env.GOOGLE_GEMINI_BASE_URL;
    delete process.env.ADAPTER_DRY_RUN;
    delete process.env.ADAPTER_DAILY_BUDGET_USD;
    delete process.env.ADAPTER_SOFT_DAILY_BUDGET_USD;
    delete process.env.GUARD_STORE_FAILURE_POLICY;
    process.env.API_KEY = 'test-key';
    process.env.ALLOWED_ORIGIN = 'https://game.example';
    process.env.SESSION_TOKEN_SECRET = SECRET;
    mocks.get.mockReset().mockImplementation(({ model }) => Promise.resolve({ name: `models/${model}` }));
    mocks.generateContent.mockReset().mockResolvedValue({ text: 'authorized text' });
    mocks.GoogleGenAI.mockReset().mockImplementation(() => ({ models: { get: mocks.get, generateContent: mocks.generateContent } }));
    mocks.fetch.mockReset();
  });

  afterEach(() => {
    realGuardStore.setBlobsStoreForTest(null);
    realGuardStore.resetGuardMemory();
    for (const [key, value] of Object.entries(original)) value === undefined ? delete process.env[key] : process.env[key] = value;
    vi.clearAllMocks();
  });

  it('rejects POST requests with missing, malformed, tampered, or expired X-Session-Token when secret is configured', async () => {
    const adapter = load({ guardStore: realGuardStore });
    const expired = realGuardStore.issueSessionToken(Date.now() - (realGuardStore.SESSION_TOKEN_TTL_SECONDS + 60) * 1000);
    const valid = realGuardStore.issueSessionToken();

    const cases = [
      ['missing', {}],
      ['malformed', { 'x-session-token': 'not-a-token' }],
      ['tampered', { 'x-session-token': `${valid.token}x` }],
      ['expired', { 'x-session-token': expired.token }],
    ];

    for (const [_label, extraHeaders] of cases) {
      const res = await adapter.handleEvent(event(
        { model: 'gemini-2.5-flash', prompt: 'hello' },
        { headers: { origin: 'https://game.example', 'x-nf-client-connection-ip': '198.51.100.30', ...extraHeaders } },
      ));
      expect(res.statusCode).toBe(401);
      expect(json(res)).toMatchObject({ error: 'Session token required', code: 'SESSION_TOKEN_REQUIRED' });
      expect(res.headers['Access-Control-Allow-Origin']).toBe('https://game.example');
    }

    expect(mocks.generateContent).not.toHaveBeenCalled();
    expect(adapter.getRequestCounters()).toEqual({});
  });

  it('allows Guest Trial POST via /session-token and keeps GET and OPTIONS open without a token', async () => {
    const adapter = load({ guardStore: realGuardStore });

    const preflight = await adapter.handleEvent(event({}, { httpMethod: 'OPTIONS', body: '' }));
    expect(preflight.statusCode).toBe(204);

    const caps = await adapter.handleEvent(event({}, { httpMethod: 'GET', body: '' }));
    expect(caps.statusCode).toBe(200);
    expect(json(caps).default_model).toBe('gemini-3.6-flash');

    const minted = await sessionTokenFn.handleEvent({
      httpMethod: 'POST',
      headers: { origin: 'https://game.example', 'x-nf-client-connection-ip': '198.51.100.31' },
    });
    expect(minted.statusCode).toBe(200);
    const { token } = JSON.parse(minted.body);

    const post = await adapter.handleEvent(event(
      { model: 'gemini-2.5-flash', prompt: 'hello guest' },
      { headers: { origin: 'https://game.example', 'x-nf-client-connection-ip': '198.51.100.31', 'x-session-token': token } },
    ));
    expect(post.statusCode).toBe(200);
    expect(json(post)).toMatchObject({ text: 'authorized text', model_used: 'gemini-2.5-flash', fallback_used: false });
  });

  it('awaits atomic guardStore reserveDailySpend and adjustDailySpend across concurrent requests', async () => {
    const store = createCasMemoryStore();
    realGuardStore.setBlobsStoreForTest(store);
    process.env.DEEPSEEK_API_KEY = 'test-deepseek-key';
    process.env.ADAPTER_DAILY_BUDGET_USD = '0.015';
    delete process.env.API_KEY;
    mocks.fetch.mockResolvedValue(httpResponse(deepseekResponse()));

    const adapter = load({ guardStore: realGuardStore });
    const { token } = realGuardStore.issueSessionToken();
    const req = () => adapter.handleEvent(event(
      { model: 'deepseek-v4-pro', difficulty: 'hard', prompt: 'hello' },
      { headers: { origin: 'https://game.example', 'x-nf-client-connection-ip': '198.51.100.32', 'x-session-token': token } },
    ));

    // Both requests race for the same $0.015 budget where worst-case reservation is ~$0.0083 each.
    const [first, second] = await Promise.all([req(), req()]);
    const models = [json(first).model_used, json(second).model_used].sort();
    expect(models).toEqual(['deepseek-v4-pro', 'local-fallback']);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);

    // Settlement must already be persisted in the Blobs store when the request resolves (not detached).
    const spendKey = [...store.entries.keys()].find(k => k.startsWith('budget:llm:'));
    expect(spendKey).toBeDefined();
    expect(store.entries.get(spendKey).value.spent).toBeCloseTo(0.000924, 5);
  });

  it('fails closed with 503 GUARD_STORE_UNAVAILABLE when guardStore fails under fail-closed policy', async () => {
    process.env.GUARD_STORE_FAILURE_POLICY = 'fail-closed';
    realGuardStore.setBlobsStoreForTest({
      getWithMetadata: async () => { throw new Error('blobs-down'); },
      set: async () => { throw new Error('blobs-down'); },
    });
    const adapter = load({ guardStore: realGuardStore });
    const { token } = realGuardStore.issueSessionToken();
    const res = await adapter.handleEvent(event(
      { model: 'gemini-2.5-flash', prompt: 'hello' },
      { headers: { origin: 'https://game.example', 'x-nf-client-connection-ip': '198.51.100.33', 'x-session-token': token } },
    ));
    expect(res.statusCode).toBe(503);
    expect(json(res)).toEqual({ code: 'GUARD_STORE_UNAVAILABLE' });
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });
});

describe('Claude, GPT, and Grok through AI Gateway', () => {
  const CATALOG_URL = 'https://api.netlify.com/api/v1/ai-gateway/providers';
  const GATEWAY = 'https://game.example/.netlify/ai/';
  const IDS = ['claude-haiku-5-5', 'gpt-6-luna', 'grok-4.3'];
  const reply = '{"en":"Complete dialogue"}';
  const catalog = { providers: {
    anthropic: { models: ['claude-haiku-5-5', 'claude-opus-5-6'] },
    openai: { models: ['gpt-6-luna'] },
    xai: { models: ['grok-4.3'] },
    gemini: { models: ['gemini-3.8-flash'] },
  } };
  const claudeReply = (overrides = {}) => ({
    stop_reason: 'end_turn',
    content: [{ type: 'thinking', thinking: 'PRIVATE REASONING', signature: 'sig' }, { type: 'text', text: reply }],
    usage: { input_tokens: 100, output_tokens: 200 },
    ...overrides,
  });
  const responsesReply = (overrides = {}) => ({
    status: 'completed',
    output: [
      { type: 'reasoning', summary: [{ type: 'summary_text', text: 'PRIVATE REASONING' }] },
      { type: 'message', content: [{ type: 'output_text', text: reply }] },
    ],
    usage: { input_tokens: 100, output_tokens: 200, total_tokens: 300 },
    ...overrides,
  });
  const discover = async adapter => json(await adapter.handleEvent(event({}, { httpMethod: 'GET', body: '' })));
  const ask = async (adapter, model, prompt = 'hello') =>
    json(await adapter.handleEvent(event({ model, prompt, responseMimeType: 'application/json' })));
  const useGateway = () => {
    process.env.NETLIFY_AI_GATEWAY_KEY = 'gateway-token';
    process.env.NETLIFY_AI_GATEWAY_URL = GATEWAY;
    for (const name of ['ANTHROPIC', 'OPENAI', 'XAI']) {
      process.env[name + '_API_KEY'] = 'gateway-token';
      process.env[name + '_BASE_URL'] = GATEWAY;
    }
  };

  beforeEach(() => {
    for (const key of Object.keys(original)) delete process.env[key];
    process.env.ALLOWED_ORIGIN = 'https://game.example';
    mocks.fetch.mockReset();
    mocks.GoogleGenAI.mockReset().mockImplementation(() => ({ models: { get: mocks.get, generateContent: mocks.generateContent } }));
    useGateway();
  });
  afterEach(() => { for (const [key, value] of Object.entries(original)) value === undefined ? delete process.env[key] : process.env[key] = value; });

  it('discovers all three from one shared catalog read and caches it', async () => {
    process.env.GEMINI_API_KEY = 'gateway-token';
    process.env.GOOGLE_GEMINI_BASE_URL = GATEWAY;
    mocks.fetch.mockResolvedValue(httpResponse(catalog));
    const adapter = load();
    const result = await discover(adapter);
    expect(result.default_model).toBe('gemini-3.8-flash');
    expect(result.verified_models).toEqual(['gemini-3.8-flash', ...IDS]);
    expect(result.models.slice(-3)).toEqual([
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
      { id: 'gpt-6-luna', label: 'GPT-6 Luna' },
      { id: 'grok-4.3', label: 'Grok 4.3' },
    ]);
    await discover(adapter);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.fetch.mock.calls[0][0]).toBe(CATALOG_URL);
  });

  it('keeps the DeepSeek default and lists the new models after it', async () => {
    process.env.DEEPSEEK_API_KEY = 'deepseek-key';
    mocks.fetch.mockImplementation(async url => httpResponse(url === CATALOG_URL ? catalog : { data: [{ id: 'deepseek-flash' }] }));
    const result = await discover(load());
    expect(result.default_model).toBe('deepseek-flash');
    expect(result.verified_models).toEqual(['deepseek-flash', ...IDS]);
  });

  it('lists only catalogued models and retries after a failed lookup', async () => {
    const adapter = load();
    mocks.fetch.mockResolvedValueOnce({ ok: false, status: 503 });
    expect((await discover(adapter)).verified_models).toEqual([]);
    mocks.fetch.mockResolvedValue(httpResponse({ providers: { xai: { models: ['grok-4.3'] } } }));
    expect((await discover(adapter)).verified_models).toEqual(['grok-4.3']);
  });

  it('falls back to the shared gateway credentials', async () => {
    for (const name of ['ANTHROPIC', 'OPENAI', 'XAI']) { delete process.env[name + '_API_KEY']; delete process.env[name + '_BASE_URL']; }
    mocks.fetch.mockResolvedValue(httpResponse(catalog));
    expect((await discover(load())).verified_models).toEqual(IDS);
  });

  it('verifies owner-supplied keys with each vendor', async () => {
    for (const key of GATEWAY_ENV) delete process.env[key];
    process.env.ANTHROPIC_API_KEY = 'own-anthropic';
    process.env.OPENAI_API_KEY = 'own-openai';
    process.env.OPENAI_BASE_URL = 'https://api.openai.com/v1/';
    process.env.XAI_API_KEY = 'own-xai';
    mocks.fetch.mockImplementation(async url => (url.startsWith('https://api.openai.com')
      ? { ok: false, status: 401 } : httpResponse({ data: IDS.map(id => ({ id })) })));
    expect((await discover(load())).verified_models).toEqual(['claude-haiku-5-5', 'grok-4.3']);
    expect(mocks.fetch.mock.calls.map(([url]) => url)).toEqual([
      'https://api.anthropic.com/v1/models?limit=1000', 'https://api.openai.com/v1/models', 'https://api.grok.com/v1/models',
    ]);
    expect(mocks.fetch.mock.calls[0][1].headers['x-api-key']).toBe('own-anthropic');
    expect(mocks.fetch.mock.calls[2][1].headers.Authorization).toBe('Bearer own-xai');
  });

  it('sends a bounded Claude request and returns only the final text', async () => {
    mocks.fetch.mockResolvedValue(httpResponse(claudeReply()));
    const result = await ask(load(), 'claude-haiku-5-5');
    expect(result).toEqual({ text: reply, model_used: 'claude-haiku-5-5', cost_estimate: 0.00011, fallback_used: false });
    const [url, init] = mocks.fetch.mock.calls[0];
    expect(url).toBe(GATEWAY + 'v1/messages');
    expect(init.headers).toMatchObject({ 'x-api-key': 'gateway-token', 'anthropic-version': '2023-06-01' });
    expect(JSON.parse(init.body)).toEqual({
      model: 'claude-haiku-5-5', max_tokens: 2048, system: expect.stringContaining('JSON'),
      messages: [{ role: 'user', content: 'hello' }], output_config: { effort: 'low' },
    });
  });

  it.each([['gpt-6-luna', 'low', 2048, 0.00011], ['grok-4.3', 'none', 768, 0.000625]])('sends a bounded Responses request to %s', async (model, effort, limit, cost) => {
    mocks.fetch.mockResolvedValue(httpResponse(responsesReply()));
    const result = await ask(load(), model);
    expect(result).toEqual({ text: reply, model_used: model, cost_estimate: cost, fallback_used: false });
    const [url, init] = mocks.fetch.mock.calls[0];
    expect(url).toBe(GATEWAY + 'v1/responses');
    expect(init.headers.Authorization).toBe('Bearer gateway-token');
    expect(JSON.parse(init.body)).toEqual({
      model, max_output_tokens: limit, reasoning: { effort }, store: false, text: { format: { type: 'json_object' } },
      input: [{ role: 'system', content: expect.stringContaining('JSON') }, { role: 'user', content: 'hello' }],
    });
  });

  it('counts cached Claude input and separately reported Grok reasoning', async () => {
    const adapter = load();
    mocks.fetch.mockResolvedValueOnce(httpResponse(claudeReply({ usage: { input_tokens: 100, cache_read_input_tokens: 900, output_tokens: 0 } })));
    expect((await ask(adapter, 'claude-haiku-5-5')).cost_estimate).toBe(0.0001);
    mocks.fetch.mockResolvedValueOnce(httpResponse(responsesReply({ usage: { input_tokens: 0, output_tokens: 100, total_tokens: 400 } })));
    expect((await ask(adapter, 'grok-4.3')).cost_estimate).toBe(0.001);
  });

  it.each(IDS)('admits the largest prompt for %s', async model => {
    mocks.fetch.mockResolvedValue(httpResponse(model === 'claude-haiku-5-5' ? claudeReply() : responsesReply()));
    const adapter = load();
    expect((await ask(adapter, model, '汉'.repeat(adapter.MAX_PROMPT_LEN))).model_used).toBe(model);
  });

  it.each([
    ['claude-haiku-5-5', claudeReply({ stop_reason: 'max_tokens' }), 'truncated'],
    ['claude-haiku-5-5', claudeReply({ stop_reason: 'max_tokens', content: [{ type: 'thinking', thinking: '' }] }), 'reasoning-exhausted'],
    ['claude-haiku-5-5', claudeReply({ stop_reason: 'refusal' }), 'unavailable'],
    ['claude-haiku-5-5', claudeReply({ content: [{ type: 'text', text: 'no json' }] }), 'invalid-json'],
    ['gpt-6-luna', responsesReply({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }), 'truncated'],
    ['gpt-6-luna', responsesReply({ output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] }), 'unavailable'],
    ['grok-4.3', responsesReply({ status: 'incomplete', incomplete_details: { reason: 'content_filter' } }), 'unavailable'],
  ])('falls back when %s returns an unusable reply (%#)', async (model, payload, cause) => {
    mocks.fetch.mockResolvedValue(httpResponse(payload));
    const adapter = load();
    expect(await ask(adapter, model)).toMatchObject({ text: '', model_used: 'local-fallback', fallback_used: true });
    expect(adapter.getCircuitState()[model].lastError).toBe(cause);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it('makes no call without credentials, even when DeepSeek is configured', async () => {
    for (const key of GATEWAY_ENV) delete process.env[key];
    process.env.DEEPSEEK_API_KEY = 'deepseek-key';
    expect((await ask(load(), 'gpt-6-luna')).model_used).toBe('local-fallback');
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('opens the circuit after two upstream failures', async () => {
    mocks.fetch.mockResolvedValue({ ok: false, status: 500 });
    const adapter = load();
    for (let i = 0; i < 3; i++) expect((await ask(adapter, 'grok-4.3')).model_used).toBe('local-fallback');
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
  });
});
