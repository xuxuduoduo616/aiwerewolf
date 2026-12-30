// Server-only expression adapter. Rules and action selection never use it.
const { GoogleGenAI, ThinkingLevel } = require('@google/genai');

const guardStore = require('./_shared/guardStore.cjs');
const {
  createDeadline,
  createV2Handler,
  waitWithin,
  HttpBodyError,
  readEventBody,
  methodHeaders,
  retryAfter,
  runInBackground,
} = require('./_shared/http.cjs');

const MODEL_REGISTRY = Object.freeze({
  'gemini-3.6-flash': Object.freeze({
    model: 'gemini-3.6-flash',
    label: 'Gemini 3.6 Flash',
    inputCostPer1kTokens: 0.0015,
    outputCostPer1kTokens: 0.0075,
    maxOutputTokens: 256,
    timeout: 12000,
    maxRetries: 0,
  }),
  'gemini-3.8-flash': Object.freeze({
    model: 'gemini-3.8-flash',
    label: 'Gemini 3.8 Flash',
    // Netlify AI Gateway / Gemini published rates, checked 2026-11-21:
    // USD 0.75 input / USD 3.75 output per 1M tokens.
    inputCostPer1kTokens: 0.00075,
    outputCostPer1kTokens: 0.00375,
    maxOutputTokens: 1024,
    timeout: 12000,
    maxRetries: 0,
  }),
  'gemini-2.5-flash': Object.freeze({
    model: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash',
    // Google Gemini API standard paid text rates, checked 2026-08-06.
    inputCostPer1kTokens: 0.0003,
    outputCostPer1kTokens: 0.0025,
    maxOutputTokens: 256,
    timeout: 12000,
    maxRetries: 0,
  }),
  'deepseek-flash': Object.freeze({
    model: 'deepseek-flash',
    // Peak (cache-miss) USD rates; official pricing checked 2026-11-18.
    inputCostPer1kTokens: 0.0003,
    outputCostPer1kTokens: 0.0012,
    timeout: 22000,
    maxRetries: 0,
  }),
  'deepseek-v4-pro': Object.freeze({
    model: 'deepseek-v4-pro',
    inputCostPer1kTokens: 0.00132,
    outputCostPer1kTokens: 0.00396,
    // Keep Pro safely inside Netlify's 26s synchronous gateway limit so slow
    // reasoning turns return controlled fallback JSON instead of HTTP 504.
    timeout: 20000,
    maxRetries: 0,
  }),
  'doubao-seed-1.6-flash': Object.freeze({
    model: 'doubao-seed-1.6-flash',
    label: 'Doubao Seed 1.6 Flash',
    thinking: Object.freeze({ type: 'disabled' }),
    // Volcano Ark model version id. ARK_DOUBAO_MODEL overrides it when the
    // account exposes a different version label in the console.
    upstreamModel: 'doubao-seed-1-6-flash-250615',
    // Doubao Seed 1.6 Flash standard rates, 0-32K tier, checked 2026-11-20:
    // CNY 0.15 input / CNY 1.5 output per 1M tokens, converted at 7.10 CNY/USD
    // so the existing USD budget guard keeps one currency.
    inputCostPer1kTokens: 0.000021127,
    outputCostPer1kTokens: 0.000211268,
    // Expression-only speech never needs the model's long-form budget.
    maxOutputTokens: 512,
    timeout: 20000,
    maxRetries: 0,
  }),
  'doubao-seed-character': Object.freeze({
    model: 'doubao-seed-character',
    label: 'Doubao Seed Character',
    upstreamModel: 'doubao-seed-character-260628',
    inputCostPer1kTokens: 0.000112676,
    outputCostPer1kTokens: 0.000281690,
    maxOutputTokens: 512,
    timeout: 20000,
    maxRetries: 0,
  }),
  'doubao-seed-2.1-lite': Object.freeze({
    model: 'doubao-seed-2.1-lite',
    label: 'Doubao Seed 2.1 Lite',
    upstreamModel: 'doubao-seed-2-1-lite-260915',
    thinking: Object.freeze({ type: 'disabled' }),
    inputCostPer1kTokens: 0.000112676,
    outputCostPer1kTokens: 0.000380282,
    maxOutputTokens: 512,
    timeout: 20000,
    maxRetries: 0,
  }),
  'claude-haiku-5-5': Object.freeze({
    model: 'claude-haiku-5-5',
    label: 'Claude Haiku 5.5',
    provider: 'anthropic',
    // Anthropic standard rates up to 100K input tokens, checked 2026-12-30.
    inputCostPer1kTokens: 0.0001,
    outputCostPer1kTokens: 0.0005,
    // Thinking counts toward this limit.
    maxOutputTokens: 2048,
    timeout: 20000,
    maxRetries: 0,
  }),
  'gpt-6-luna': Object.freeze({
    model: 'gpt-6-luna',
    label: 'GPT-6 Luna',
    provider: 'openai',
    effort: 'low',
    // OpenAI standard short-context rates, checked 2026-12-30.
    inputCostPer1kTokens: 0.0001,
    outputCostPer1kTokens: 0.0005,
    // Reasoning counts toward this limit.
    maxOutputTokens: 2048,
    timeout: 20000,
    maxRetries: 0,
  }),
  'grok-4.3': Object.freeze({
    model: 'grok-4.3',
    label: 'Grok 4.3',
    provider: 'xai',
    // Grok's output limit excludes reasoning tokens, so reasoning stays off
    // to keep the cost of a call bounded.
    effort: 'none',
    // Standard rates below 200K input tokens, checked 2026-12-30.
    inputCostPer1kTokens: 0.00125,
    outputCostPer1kTokens: 0.0025,
    maxOutputTokens: 768,
    // Covers the largest accepted prompt at three UTF-8 bytes per character.
    costCeilingUsd: 0.03,
    timeout: 20000,
    maxRetries: 0,
  }),
  'local-fallback': Object.freeze({ model: 'local-fallback', timeout: 0, maxRetries: 0 }),
});

const PRIMARY_MODEL = 'gemini-3.6-flash';
const GEMINI_3_8_MODEL = 'gemini-3.8-flash';
const SECONDARY_MODEL = 'gemini-2.5-flash';
const GEMINI_MODEL_IDS = Object.freeze([PRIMARY_MODEL, GEMINI_3_8_MODEL, SECONDARY_MODEL]);
const isGeminiModel = id => GEMINI_MODEL_IDS.includes(id);
const AI_GATEWAY_PROVIDERS_URL = 'https://api.netlify.com/api/v1/ai-gateway/providers';
const LOCAL_FALLBACK = 'local-fallback';
const DEEPSEEK_AUTO = 'deepseek-auto';
const DEEPSEEK_MODELS = ['deepseek-flash', 'deepseek-v4-pro'];
const DEEPSEEK_BASE_URL = 'https://api.deepseek.com';
const DOUBAO_MODEL = 'doubao-seed-1.6-flash';
const DOUBAO_MODEL_IDS = Object.freeze([DOUBAO_MODEL, 'doubao-seed-character', 'doubao-seed-2.1-lite']);
const isDoubaoModel = id => DOUBAO_MODEL_IDS.includes(id);
const ARK_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3';
// Netlify AI Gateway injects each key and base URL unless the owner set their own.
const GATEWAY_PROVIDERS = Object.freeze({
  anthropic: Object.freeze({ keyEnv: 'ANTHROPIC_API_KEY', urlEnv: 'ANTHROPIC_BASE_URL', defaultUrl: 'https://api.anthropic.com' }),
  openai: Object.freeze({ keyEnv: 'OPENAI_API_KEY', urlEnv: 'OPENAI_BASE_URL', defaultUrl: 'https://api.openai.com' }),
  xai: Object.freeze({ keyEnv: 'XAI_API_KEY', urlEnv: 'XAI_BASE_URL', defaultUrl: 'https://api.grok.com' }),
});
const GATEWAY_MODEL_IDS = Object.freeze(Object.keys(MODEL_REGISTRY).filter(id => MODEL_REGISTRY[id].provider));
const isGatewayModel = id => GATEWAY_MODEL_IDS.includes(id);
const ANTHROPIC_VERSION = '2023-06-01';
const DIFFICULTY_PROFILES = Object.freeze({
  easy: Object.freeze({ model: 'deepseek-flash', effort: 'low', maxTokens: 1024 }),
  normal: Object.freeze({ model: 'deepseek-flash', effort: 'high', maxTokens: 1536 }),
  hard: Object.freeze({ model: 'deepseek-v4-pro', effort: 'max', maxTokens: 2048 }),
});
const MAX_PROMPT_LEN = 6000;
const MAX_REQUEST_BYTES = 48 * 1024;
const REQUEST_TIMEOUT_MS = 23_000;
const CAPABILITY_TIMEOUT_MS = 5_000;
const DOUBAO_RETRY_MIN_REMAINING_MS = 2_000;
const COST_CEILING_PER_CALL = 0.005;
const DEEPSEEK_COST_CEILING_PER_CALL = 0.05;
const DEFAULT_SOFT_DAILY_BUDGET_USD = 1.00;
const DEFAULT_DAILY_BUDGET_USD = 2.00;
const DEFAULT_IP_SOFT_CALLS_PER_DAY = 60;
const CAPABILITY_CACHE_MS = 60_000;
const RATE_LIMIT = 30;
const RATE_WINDOW_MS = 60_000;
const DAY_WINDOW_MS = 24 * 60 * 60 * 1000;
const CIRCUIT_FAILURE_THRESHOLD = 2;
const CIRCUIT_COOLDOWN_MS = 60_000;
// Minimum synchronous wall-clock budget left before deepseek-auto (hard) may
// attempt a bounded fallback to deepseek-flash without risking Netlify 504.
const DEEPSEEK_FALLBACK_MIN_REMAINING_MS = 8000;
let capabilityCache = null;
let deepseekCapabilityCache = null;
let doubaoCapabilityCache = null;
let gatewayCapabilityCache = null;
const probes = new Map();
const circuits = new Map();
const requestCounters = new Map();

// Upper bound for the input tokens of a request, with room for the system instruction.
const promptBytes = request => Buffer.byteLength(request.prompt, 'utf8') + 128;
const estimateTokens = (text) => Math.ceil(String(text || '').length / 4);
const estimateCost = (model, inputTokens, maxTokens = MODEL_REGISTRY[model]?.maxOutputTokens) => {
  const cfg = MODEL_REGISTRY[model];
  if (!cfg || !cfg.inputCostPer1kTokens) return Infinity;
  return (inputTokens / 1000) * cfg.inputCostPer1kTokens
    + (maxTokens / 1000) * cfg.outputCostPer1kTokens;
};
const dailyBudget = () => {
  const value = Number(process.env.ADAPTER_DAILY_BUDGET_USD);
  return Number.isFinite(value) && value > 0 ? Math.min(value, DEFAULT_DAILY_BUDGET_USD) : DEFAULT_DAILY_BUDGET_USD;
};
const softDailyBudget = () => {
  const hard = dailyBudget();
  const raw = Number(process.env.ADAPTER_SOFT_DAILY_BUDGET_USD);
  const target = Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_SOFT_DAILY_BUDGET_USD;
  return Math.min(target, hard, DEFAULT_SOFT_DAILY_BUDGET_USD);
};
const ipSoftDailyLimit = () => {
  const raw = Number(process.env.ADAPTER_IP_SOFT_CALLS_PER_DAY);
  return Number.isFinite(raw) && raw > 0 ? Math.min(Math.floor(raw), DEFAULT_IP_SOFT_CALLS_PER_DAY) : DEFAULT_IP_SOFT_CALLS_PER_DAY;
};
const guardOptions = (deadline) => ({
  deadlineMs: deadline.deadlineMs,
  signal: deadline.signal,
  onStoreError: 'fail-closed',
});

const reserveSpend = async (request, cost, enforceSoftTier) => {
  request.deadline.signal.throwIfAborted();
  if (enforceSoftTier && request.ipSoftLimitReached) return { allowed: false, reason: 'soft_limit' };

  const remaining = Math.max(0, Math.round((request.ceilingUsd - request.reservedUsd) * 1e6) / 1e6);
  const reservation = await guardStore.reserveDailySpend({
    scope: 'llm',
    costUsd: cost,
    limitUsd: dailyBudget(),
    ceilingUsd: remaining,
    ...(enforceSoftTier ? { softLimitUsd: softDailyBudget() } : {}),
    day: request.day,
    ...guardOptions(request.deadline),
  });
  if (reservation.allowed) {
    request.reservedUsd += reservation.reservedUsd;
    request.costEstimate += reservation.reservedUsd;
  } else if (reservation.reason === 'budget_exceeded') {
    request.dailyBudgetExhausted = true;
  }
  return reservation;
};

const incrementCounter = (model) => {
  requestCounters.set(model, (requestCounters.get(model) || 0) + 1);
};

const checkRateLimit = (ip, deadline) => guardStore.checkRateLimit({
  scope: 'llm-rpm',
  identifier: ip,
  limit: RATE_LIMIT,
  windowMs: RATE_WINDOW_MS,
  ...guardOptions(deadline),
});

const checkIpSoftTier = (ip, request) => guardStore.checkRateLimit({
  scope: 'llm-soft:' + request.day,
  identifier: ip,
  limit: ipSoftDailyLimit(),
  windowMs: DAY_WINDOW_MS,
  ...guardOptions(request.deadline),
});

const recordLlmTelemetry = (request, counters) => {
  void runInBackground(request.event, budget => guardStore.incrementDailyTelemetry({
    ...budget,
    onStoreError: 'fallback',
    day: request.day,
    counters,
  }));
};

const classifyError = (error) => {
  const status = Number(error?.status || error?.statusCode || 0);
  if (error?.message === 'timeout' || error?.name === 'AbortError' || error?.name === 'TimeoutError') return 'timeout';
  if (status === 401 || status === 403) return 'authentication';
  if (status === 429) return 'rate-limit';
  if (status >= 500) return 'upstream';
  if (error?.message === 'reasoning-exhausted') return 'reasoning-exhausted';
  if (error?.message === 'truncated-response') return 'truncated';
  if (error?.message === 'invalid-json' || error?.name === 'SyntaxError') return 'invalid-json';
  return 'unavailable';
};
const circuitAllows = (model) => {
  const state = circuits.get(model);
  if (!state) return true;
  if (state.openUntil > Date.now()) return false;
  if (state.openUntil) circuits.delete(model);
  return true;
};
// H1-D observability: one JSON line per model failure / fallback. The line is
// an enum-only whitelist (event, model id, cause, fallback) so no prompt,
// model output, client IP or origin can leak into Netlify function logs.
const PROVIDER_EVENT_BY_CAUSE = Object.freeze({
  timeout: 'provider_timeout',
  'rate-limit': 'provider_rate_limited',
  authentication: 'provider_auth_error',
  upstream: 'provider_upstream_error',
  'reasoning-exhausted': 'provider_reasoning_exhausted',
  truncated: 'provider_truncated',
  'invalid-json': 'provider_format_error',
  unavailable: 'provider_fallback',
});
const logProviderEvent = (event, model, cause, fallback) => {
  if (typeof console === 'undefined') return;
  console.warn(JSON.stringify({ event, model, cause, fallback }));
};
const recordCircuitSuccess = (model) => circuits.delete(model);
const recordCircuitFailure = (model, error) => {
  const current = circuits.get(model) || { failures: 0, openUntil: 0, lastError: '' };
  const failures = current.failures + 1;
  circuits.set(model, {
    failures,
    openUntil: failures >= CIRCUIT_FAILURE_THRESHOLD ? Date.now() + CIRCUIT_COOLDOWN_MS : 0,
    lastError: classifyError(error),
  });
};
const getApiKey = () => process.env.GEMINI_API_KEY || process.env.API_KEY || '';
const headersFor = (allowedOrigin) => ({
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  ...(allowedOrigin ? {
    'Access-Control-Allow-Origin': allowedOrigin,
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Session-Token',
  } : {}),
});
const modelNameMatches = (value, id) => value === id || value === `models/${id}`;
const withPhase = async (deadline, limitMs, work) => {
  deadline.signal.throwIfAborted();
  const remainingMs = Math.min(limitMs, deadline.remainingMs());
  if (remainingMs < 1) throw new DOMException('Request timed out', 'TimeoutError');
  const phase = createDeadline(remainingMs, deadline.signal);
  try {
    return await waitWithin(work(phase.signal), phase.signal);
  } finally {
    phase.dispose();
  }
};

const providerJson = (url, options, deadline, limitMs) => withPhase(deadline, limitMs, async signal => {
  const response = await fetch(url, { ...options, redirect: 'error', signal });
  if (!response.ok) throw Object.assign(new Error('provider-error'), { status: response.status });
  return response.json();
});

const deepseekJson = (path, options, deadline, limitMs) => providerJson(DEEPSEEK_BASE_URL + path, {
  ...options,
  headers: { Authorization: 'Bearer ' + process.env.DEEPSEEK_API_KEY, 'Content-Type': 'application/json' },
}, deadline, limitMs);

const arkJson = (path, options, deadline, limitMs) => providerJson(ARK_BASE_URL + path, {
  ...options,
  headers: { Authorization: 'Bearer ' + process.env.ARK_API_KEY, 'Content-Type': 'application/json' },
}, deadline, limitMs);

// Concurrent requests on a cold instance share one read-only probe per catalog.
// The probe has its own deadline, so a request that leaves early does not end it
// for the others. An older probe may belong to a paused instance: start again.
const sharedProbe = async (catalog, deadline, probe, unavailable) => {
  let running = probes.get(catalog);
  if (!running || Date.now() - running.startedAt >= CAPABILITY_TIMEOUT_MS) {
    const own = createDeadline(CAPABILITY_TIMEOUT_MS);
    const started = { startedAt: Date.now() };
    started.result = probe(own).finally(() => {
      own.dispose();
      if (probes.get(catalog) === started) probes.delete(catalog);
    });
    probes.set(catalog, started);
    running = started;
  }
  try {
    return await waitWithin(running.result, deadline.signal);
  } catch {
    return unavailable;
  }
};

const gatewayAccess = (provider) => {
  const { keyEnv, urlEnv, defaultUrl } = GATEWAY_PROVIDERS[provider];
  const gatewayKey = process.env.NETLIFY_AI_GATEWAY_KEY || '';
  const gatewayUrl = process.env.NETLIFY_AI_GATEWAY_URL || '';
  const ownKey = process.env[keyEnv] || '';
  const ownUrl = process.env[urlEnv] || '';
  const key = ownKey || (gatewayUrl ? gatewayKey : '');
  if (!key) return null;
  const configuredUrl = ownKey ? ownUrl : gatewayUrl;
  const viaGateway = Boolean(configuredUrl) && (gatewayKey ? key === gatewayKey : configuredUrl.includes('/.netlify/ai'));
  // Injected and hand-written base URLs differ on the trailing slash and /v1.
  const baseUrl = (configuredUrl || defaultUrl).replace(/\/+$/, '').replace(/\/v1$/, '');
  return { key, baseUrl, viaGateway };
};

const gatewayJson = (provider, path, options, deadline, limitMs) => {
  const access = gatewayAccess(provider);
  if (!access) throw new Error('unavailable');
  const auth = provider === 'anthropic'
    ? { 'x-api-key': access.key, 'anthropic-version': ANTHROPIC_VERSION }
    : { Authorization: 'Bearer ' + access.key };
  return providerJson(access.baseUrl + '/v1' + path, {
    ...options,
    headers: { ...auth, 'Content-Type': 'application/json' },
  }, deadline, limitMs);
};

// AI Gateway publishes discovery separately from its inference proxy.
const gatewayCatalog = deadline => sharedProbe('ai-gateway', deadline, own => providerJson(AI_GATEWAY_PROVIDERS_URL, {
  method: 'GET',
  headers: { Accept: 'application/json' },
}, own, CAPABILITY_TIMEOUT_MS), null);
const gatewayListedModels = (catalog, provider) => {
  const models = catalog?.providers?.[provider]?.models;
  return Array.isArray(models)
    ? new Set(models)
    : (models && typeof models === 'object' ? new Set(Object.keys(models)) : new Set());
};

const gatewayGeminiModels = async (deadline) => {
  if (!process.env.GOOGLE_GEMINI_BASE_URL) return [];
  const listed = gatewayListedModels(await gatewayCatalog(deadline), 'gemini');
  return GEMINI_MODEL_IDS.filter(id => listed.has(id));
};

const probeGeminiModels = async (deadline) => {
  try {
    let verified = await gatewayGeminiModels(deadline);
    if (!verified.length && !process.env.GOOGLE_GEMINI_BASE_URL) {
      const client = new GoogleGenAI({ apiKey: getApiKey() });
      const results = await Promise.allSettled(GEMINI_MODEL_IDS.map(model =>
        withPhase(deadline, CAPABILITY_TIMEOUT_MS, abortSignal => client.models.get({ model, config: { abortSignal } }))));
      verified = GEMINI_MODEL_IDS.filter((id, index) =>
        results[index].status === 'fulfilled' && modelNameMatches(results[index].value?.name, id));
    }
    const defaultModel = verified.includes(PRIMARY_MODEL)
      ? PRIMARY_MODEL
      : verified.includes(GEMINI_3_8_MODEL)
        ? GEMINI_3_8_MODEL
        : SECONDARY_MODEL;
    const value = {
      default_model: defaultModel,
      models: [
        ...(verified.includes(PRIMARY_MODEL) ? [{ id: PRIMARY_MODEL, label: 'Gemini 3.6 Flash' }] : []),
        ...(verified.includes(GEMINI_3_8_MODEL) ? [{ id: GEMINI_3_8_MODEL, label: 'Gemini 3.8 Flash' }] : []),
        { id: SECONDARY_MODEL, label: 'Gemini 2.5 Flash' },
      ],
      verified_models: verified,
    };
    if (verified.length) capabilityCache = { at: Date.now(), value };
    return value;
  } catch {
    return null;
  }
};
const verifiedCapabilities = async (deadline) => {
  if (!getApiKey()) return null;
  if (capabilityCache && Date.now() - capabilityCache.at < CAPABILITY_CACHE_MS) return capabilityCache.value;
  return sharedProbe('gemini', deadline, probeGeminiModels, null);
};
const fallbackCapabilities = () => ({
  default_model: SECONDARY_MODEL,
  models: [{ id: SECONDARY_MODEL, label: 'Gemini 2.5 Flash' }],
  verified_models: [],
});

const probeDeepseekModels = async (deadline) => {
  try {
    const result = await deepseekJson('/models', { method: 'GET' }, deadline, CAPABILITY_TIMEOUT_MS);
    if (!Array.isArray(result?.data)) return [];
    const models = DEEPSEEK_MODELS.filter(id => result.data.some(model => model?.id === id));
    // The automatic route requires both exact IDs; discovery makes no paid calls.
    if (models.length) deepseekCapabilityCache = { at: Date.now(), models };
    return models;
  } catch { return []; }
};
const verifiedDeepseekModels = async (deadline) => {
  if (!process.env.DEEPSEEK_API_KEY) return [];
  if (deepseekCapabilityCache && Date.now() - deepseekCapabilityCache.at < CAPABILITY_CACHE_MS) return deepseekCapabilityCache.models;
  return sharedProbe('deepseek', deadline, probeDeepseekModels, []);
};

const arkModelId = id => {
  const override = id === DOUBAO_MODEL ? process.env.ARK_DOUBAO_MODEL : '';
  return String(override || MODEL_REGISTRY[id].upstreamModel).trim();
};

const probeDoubaoModels = async (deadline) => {
  try {
    // Match only the configured version or exact catalog ID for each route.
    const result = await arkJson('/models', { method: 'GET' }, deadline, CAPABILITY_TIMEOUT_MS);
    if (!Array.isArray(result?.data)) return [];
    const listed = new Set(result.data.map(model => model?.id));
    const models = DOUBAO_MODEL_IDS.filter(id => listed.has(arkModelId(id)) || listed.has(id));
    doubaoCapabilityCache = { at: Date.now(), models };
    return models;
  } catch { return []; }
};
const verifiedDoubaoModels = async (deadline) => {
  if (!process.env.ARK_API_KEY) return [];
  if (doubaoCapabilityCache && Date.now() - doubaoCapabilityCache.at < CAPABILITY_CACHE_MS) return doubaoCapabilityCache.models;
  return sharedProbe('doubao', deadline, probeDoubaoModels, []);
};

const probeGatewayProvider = async (provider, deadline) => {
  const access = gatewayAccess(provider);
  if (!access) return { models: [], failed: false };
  const ids = GATEWAY_MODEL_IDS.filter(id => MODEL_REGISTRY[id].provider === provider);
  try {
    let listed;
    if (access.viaGateway) {
      const catalog = await gatewayCatalog(deadline);
      if (!catalog) return { models: [], failed: true };
      listed = gatewayListedModels(catalog, provider);
    } else {
      const path = provider === 'anthropic' ? '/models?limit=1000' : '/models';
      const result = await gatewayJson(provider, path, { method: 'GET' }, deadline, CAPABILITY_TIMEOUT_MS);
      if (!Array.isArray(result?.data)) return { models: [], failed: true };
      listed = new Set(result.data.map(model => model?.id));
    }
    return { models: ids.filter(id => listed.has(id)), failed: false };
  } catch {
    return { models: [], failed: true };
  }
};
const probeGatewayModels = async (deadline) => {
  const results = await Promise.all(Object.keys(GATEWAY_PROVIDERS).map(provider => probeGatewayProvider(provider, deadline)));
  const models = results.flatMap(result => result.models);
  if (models.length && !results.some(result => result.failed)) gatewayCapabilityCache = { at: Date.now(), models };
  return models;
};
const verifiedGatewayModels = async (deadline) => {
  if (!Object.keys(GATEWAY_PROVIDERS).some(gatewayAccess)) return [];
  if (gatewayCapabilityCache && Date.now() - gatewayCapabilityCache.at < CAPABILITY_CACHE_MS) return gatewayCapabilityCache.models;
  return sharedProbe('gateway-models', deadline, probeGatewayModels, []);
};

const capabilities = async (deadline) => {
  const [gemini, deepseek, doubao, gateway] = await Promise.all([
    verifiedCapabilities(deadline),
    verifiedDeepseekModels(deadline),
    verifiedDoubaoModels(deadline),
    verifiedGatewayModels(deadline),
  ]);
  const base = gemini || fallbackCapabilities();
  const others = [...doubao, ...gateway];
  const otherEntries = others.map(id => ({ id, label: MODEL_REGISTRY[id].label }));
  if (!deepseek.length) {
    return others.length ? { ...base, verified_models: [...base.verified_models, ...others], models: [...base.models, ...otherEntries] } : base;
  }
  return {
    default_model: deepseek.length === DEEPSEEK_MODELS.length ? DEEPSEEK_AUTO : deepseek[0],
    verified_models: [...deepseek, ...others, ...base.verified_models],
    models: [
      ...(deepseek.length === DEEPSEEK_MODELS.length ? [{ id: DEEPSEEK_AUTO, label: 'Automatic · DeepSeek by difficulty' }] : []),
      ...deepseek.map(id => ({ id, label: id === 'deepseek-flash' ? 'DeepSeek V4.1 Flash' : 'DeepSeek V4 Pro' })),
      ...otherEntries,
      ...base.models,
    ],
  };
};

let providerParser;
const parseJsonObject = async (text) => {
  providerParser ??= import('../../shared/providerJson.mjs');
  const { parseProviderJsonObject } = await providerParser;
  return parseProviderJsonObject(text);
};

class AdapterError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

const assertGuardAvailable = (decision) => {
  if (decision.storeError || decision.reason === 'store_error') {
    throw new AdapterError(503, 'GUARD_STORE_UNAVAILABLE');
  }
};

/** Replaces a reservation with its actual cost. If the store cannot confirm it, the full reservation stays charged. */
const settle = async (request, reservation, actualCostUsd) => {
  try {
    const result = await guardStore.settleDailySpend({
      scope: 'llm',
      day: reservation.day,
      reservationId: reservation.reservationId,
      storage: reservation.storage,
      actualCostUsd,
      ...guardOptions(request.deadline),
    });
    if (!result.settled || !Number.isFinite(result.actualCostUsd)) return false;
    request.costEstimate += result.actualCostUsd - reservation.reservedUsd;
    return true;
  } catch {
    return false;
  }
};

const isTokenCount = value => Number.isInteger(value) && value >= 0;

// Failed attempts and missing or implausible usage keep the full reservation.
// The reservation is an estimate: a Chinese prompt can have more tokens than it
// assumed and still cost less in total, so what decides is the cost.
const settleUsage = async (model, { input, output }, maxTokens, request, reservation) => {
  if (!isTokenCount(input) || !isTokenCount(output)) return;
  const cost = estimateCost(model, input, output);
  if (cost <= reservation.reservedUsd) {
    await settle(request, reservation, cost);
    return;
  }
  // A token is at least one byte, so a larger count is not real usage.
  if (input > promptBytes(request) || output > maxTokens) return;
  const overrun = cost - reservation.reservedUsd;
  try {
    await guardStore.adjustDailySpend({ scope: 'llm', day: reservation.day, deltaUsd: overrun, ...guardOptions(request.deadline) });
    request.costEstimate += overrun;
  } catch {
    // The reservation stays charged.
  }
};
const chatUsage = usage => ({ input: usage?.prompt_tokens, output: usage?.completion_tokens });
// Gemini bills thinking as output.
const geminiUsage = usage => ({
  input: usage?.promptTokenCount,
  output: isTokenCount(usage?.thoughtsTokenCount ?? 0) ? usage?.candidatesTokenCount + (usage?.thoughtsTokenCount ?? 0) : null,
});

const systemInstruction = (request, instruction) => request.responseMimeType === 'application/json'
  ? instruction : 'Return only the requested game dialogue.';

const chatRequest = (model, request, instruction, options) => ({
  model,
  messages: [
    { role: 'system', content: systemInstruction(request, instruction) },
    { role: 'user', content: request.prompt },
  ],
  ...options,
  ...(request.responseMimeType === 'application/json' ? { response_format: { type: 'json_object' } } : {}),
});

const completeChatText = (response, deepseek = false) => {
  const choice = response?.choices?.[0];
  const text = choice?.message?.content;
  const hasText = typeof text === 'string' && Boolean(text.trim());
  const reasoning = deepseek ? choice?.message?.reasoning_content : null;
  const hasReasoning = typeof reasoning === 'string' && Boolean(reasoning.trim());
  if (choice?.finish_reason === 'length') {
    throw new Error(!hasText && hasReasoning ? 'reasoning-exhausted' : 'truncated-response');
  }
  if (choice?.finish_reason !== 'stop' || !hasText) {
    throw new Error(hasReasoning && choice?.finish_reason === 'stop' ? 'reasoning-exhausted' : 'incomplete-response');
  }
  return text;
};

const normalizeText = async (text, request) => {
  if (typeof text !== 'string' || !text.trim()) throw new Error('empty-response');
  if (request.responseMimeType === 'application/json') {
    const parsed = await waitWithin(parseJsonObject(text), request.deadline.signal);
    return JSON.stringify(parsed);
  }
  return text;
};

const tryDeepseek = async (model, profile, request, reservation) => {
  const body = chatRequest(model, request,
    'Return one valid JSON object matching the dialogue schema with no markdown fences or extra text. Keep reasoning concise so complete JSON fits.',
    { thinking: { type: 'enabled' }, reasoning_effort: profile.effort, max_tokens: profile.maxTokens });
  const response = await deepseekJson('/chat/completions', {
    method: 'POST',
    body: JSON.stringify(body),
  }, request.deadline, MODEL_REGISTRY[model].timeout);
  const text = await normalizeText(completeChatText(response, true), request);
  await settleUsage(model, chatUsage(response.usage), profile.maxTokens, request, reservation);
  return text;
};

const tryDoubao = async (model, request, initialReservation, enforceSoftTier) => {
  const cfg = MODEL_REGISTRY[model];
  const body = chatRequest(arkModelId(model), request,
    'Return a complete JSON object matching the requested game dialogue schema. Do not include reasoning in the answer.',
    { max_tokens: cfg.maxOutputTokens, ...(cfg.thinking ? { thinking: cfg.thinking } : {}) });
  const send = (payload) => arkJson('/chat/completions', {
    method: 'POST',
    body: JSON.stringify(payload),
  }, request.deadline, cfg.timeout);

  let reservation = initialReservation;
  let response;
  try {
    response = await send(body);
  } catch (error) {
    if (Number(error?.status) !== 400) throw error;
    // Ark does not bill a rejected request, so the retry takes over its place in the budget.
    if (await settle(request, initialReservation, 0)) request.reservedUsd -= initialReservation.reservedUsd;
    if (request.deadline.remainingMs() < DOUBAO_RETRY_MIN_REMAINING_MS) throw error;

    const retry = await reserveSpend(request, initialReservation.reservedUsd, enforceSoftTier);
    assertGuardAvailable(retry);
    if (!retry.allowed) return { text: null, reason: retry.reason };
    reservation = retry;
    const minimalBody = { model: body.model, messages: body.messages, max_tokens: cfg.maxOutputTokens };
    if (model === 'doubao-seed-2.1-lite') minimalBody.thinking = cfg.thinking;
    incrementCounter(model);
    response = await send(minimalBody);
  }
  const text = await normalizeText(completeChatText(response), request);
  await settleUsage(model, chatUsage(response.usage), cfg.maxOutputTokens, request, reservation);
  return { text };
};

const tryGemini = async (model, request, reservation) => {
  const cfg = MODEL_REGISTRY[model];
  const client = new GoogleGenAI({ apiKey: getApiKey() });
  const config = { responseMimeType: request.responseMimeType, maxOutputTokens: cfg.maxOutputTokens };
  if (model === PRIMARY_MODEL) {
    config.thinkingConfig = { thinkingLevel: ThinkingLevel?.MINIMAL || 'MINIMAL' };
  } else if (model === GEMINI_3_8_MODEL) {
    config.thinkingConfig = { thinkingLevel: ThinkingLevel?.LOW || 'LOW' };
  }
  const response = await withPhase(request.deadline, cfg.timeout, abortSignal =>
    client.models.generateContent({ model, contents: request.prompt, config: { ...config, abortSignal } }));
  const finishReason = response?.candidates?.[0]?.finishReason;
  if (finishReason === 'MAX_TOKENS') throw new Error('truncated-response');
  if (finishReason && finishReason !== 'STOP') throw new Error('incomplete-response');
  const text = await normalizeText(response?.text, request);
  await settleUsage(model, geminiUsage(response.usageMetadata), cfg.maxOutputTokens, request, reservation);
  return text;
};

const GATEWAY_JSON_INSTRUCTION = 'Return exactly one complete JSON object matching the requested game dialogue schema. Do not include markdown fences, notes, or reasoning in the answer.';
const listOf = value => (Array.isArray(value) ? value : []);

const completeClaudeText = (response) => {
  const blocks = listOf(response?.content);
  const text = blocks.filter(block => block?.type === 'text' && typeof block.text === 'string').map(block => block.text).join('');
  if (response?.stop_reason === 'max_tokens') {
    throw new Error(!text.trim() && blocks.some(block => block?.type === 'thinking') ? 'reasoning-exhausted' : 'truncated-response');
  }
  if (response?.stop_reason !== 'end_turn' || !text.trim()) throw new Error('incomplete-response');
  return text;
};
// Claude reports cached input apart from input_tokens.
const claudeUsage = (usage) => {
  const cached = [usage?.cache_creation_input_tokens ?? 0, usage?.cache_read_input_tokens ?? 0];
  return {
    input: isTokenCount(usage?.input_tokens) && cached.every(isTokenCount) ? usage.input_tokens + cached[0] + cached[1] : null,
    output: usage?.output_tokens,
  };
};

const completeResponsesText = (response) => {
  const items = listOf(response?.output);
  const text = items.filter(item => item?.type === 'message')
    .flatMap(item => listOf(item.content))
    .filter(part => part?.type === 'output_text' && typeof part.text === 'string')
    .map(part => part.text).join('');
  if (response?.status === 'incomplete' && response.incomplete_details?.reason === 'max_output_tokens') {
    throw new Error(!text.trim() && items.some(item => item?.type === 'reasoning') ? 'reasoning-exhausted' : 'truncated-response');
  }
  if (response?.status !== 'completed' || !text.trim()) throw new Error('incomplete-response');
  return text;
};
// Grok can report reasoning outside output_tokens; total_tokens includes it.
const responsesUsage = (usage) => {
  const input = usage?.input_tokens;
  const output = usage?.output_tokens;
  if (!isTokenCount(input) || !isTokenCount(output)) return { input: null, output: null };
  return { input, output: isTokenCount(usage.total_tokens) ? Math.max(output, usage.total_tokens - input) : output };
};

const tryGatewayModel = async (model, request, reservation) => {
  const cfg = MODEL_REGISTRY[model];
  const claude = cfg.provider === 'anthropic';
  const instruction = systemInstruction(request, GATEWAY_JSON_INSTRUCTION);
  const body = claude ? {
    model,
    max_tokens: cfg.maxOutputTokens,
    system: instruction,
    messages: [{ role: 'user', content: request.prompt }],
    output_config: { effort: 'low' },
  } : {
    model,
    // JSON mode requires the word JSON inside an input message.
    input: [{ role: 'system', content: instruction }, { role: 'user', content: request.prompt }],
    max_output_tokens: cfg.maxOutputTokens,
    reasoning: { effort: cfg.effort },
    store: false,
    ...(request.responseMimeType === 'application/json' ? { text: { format: { type: 'json_object' } } } : {}),
  };
  const response = await gatewayJson(cfg.provider, claude ? '/messages' : '/responses', {
    method: 'POST',
    body: JSON.stringify(body),
  }, request.deadline, cfg.timeout);
  const text = await normalizeText(claude ? completeClaudeText(response) : completeResponsesText(response), request);
  await settleUsage(model, claude ? claudeUsage(response.usage) : responsesUsage(response.usage), cfg.maxOutputTokens, request, reservation);
  return text;
};

const attempt = async (model, request, profile, enforceSoftTier) => {
  const gemini = isGeminiModel(model);
  const doubao = isDoubaoModel(model);
  const gateway = isGatewayModel(model);
  const key = gemini ? getApiKey() : doubao ? process.env.ARK_API_KEY
    : gateway ? gatewayAccess(MODEL_REGISTRY[model].provider)?.key : process.env.DEEPSEEK_API_KEY;
  if (!key) return { text: null, skipped: 'no-key' };
  if (!circuitAllows(model)) return { text: null, skipped: 'circuit' };

  const inputTokens = gemini ? estimateTokens(request.prompt) : promptBytes(request);
  const cost = estimateCost(model, inputTokens, profile?.maxTokens);
  const reservation = await reserveSpend(request, cost, enforceSoftTier);
  assertGuardAvailable(reservation);
  if (!reservation.allowed) return { text: null, skipped: 'budget', reason: reservation.reason };
  try {
    request.deadline.signal.throwIfAborted();
    incrementCounter(model);
    const outcome = gemini ? { text: await tryGemini(model, request, reservation) }
      : doubao ? await tryDoubao(model, request, reservation, enforceSoftTier)
        : gateway ? { text: await tryGatewayModel(model, request, reservation) }
          : { text: await tryDeepseek(model, profile, request, reservation) };
    if (outcome.text) recordCircuitSuccess(model);
    return outcome;
  } catch (error) {
    if (error instanceof AdapterError || error instanceof guardStore.GuardStoreError) throw error;
    const cause = classifyError(error);
    recordCircuitFailure(model, error);
    logProviderEvent(PROVIDER_EVENT_BY_CAUSE[cause] || 'provider_fallback', model, cause, true);
    return { text: null, cause };
  }
};

const roundedCost = request => Math.max(0, Math.round(request.costEstimate * 1e6) / 1e6);

// Reported only when a daily limit shaped the reply, never for an outage.
// Every daily counter is keyed by UTC day, so all of them reset at midnight UTC.
const dailyQuota = (request, succeeded, soft) => {
  const kind = !succeeded && request.dailyBudgetExhausted ? 'site_daily_exhausted'
    : soft ? (request.ipSoftLimitReached ? 'network_daily' : 'site_daily')
      : null;
  if (!kind) return null;
  return { kind, resets_at: new Date(Date.parse(request.day + 'T00:00:00.000Z') + DAY_WINDOW_MS).toISOString() };
};

const finish = (request, { model, text, profile, fallbackReason, cause }) => {
  const succeeded = Boolean(text);
  const soft = fallbackReason === 'soft-tier';
  recordLlmTelemetry(request, {
    llm_calls: 1,
    [succeeded ? 'llm_success' : 'llm_fallbacks']: 1,
    ...(soft ? { llm_soft_downgrades: 1 } : {}),
    ...(succeeded ? { ['llm_model:' + model]: 1 } : {}),
  });
  const quota = dailyQuota(request, succeeded, soft);
  if (!succeeded) logProviderEvent('provider_fallback', LOCAL_FALLBACK, cause || 'unavailable', true);
  return {
    text: text || '',
    model_used: succeeded ? model : LOCAL_FALLBACK,
    cost_estimate: roundedCost(request),
    fallback_used: !succeeded || Boolean(fallbackReason),
    ...(fallbackReason ? { fallback_reason: fallbackReason } : {}),
    ...(profile && succeeded ? { reasoning_effort: profile.effort } : {}),
    ...(quota ? { quota } : {}),
  };
};

const trySoftDowngrade = async (request) => {
  const fallbackReason = 'soft-tier';
  if (!(await verifiedDoubaoModels(request.deadline)).includes(DOUBAO_MODEL)
    || request.deadline.remainingMs() < 1 || request.deadline.signal.aborted) {
    return finish(request, { fallbackReason });
  }
  const outcome = await attempt(DOUBAO_MODEL, request, null, false);
  return finish(request, { model: DOUBAO_MODEL, text: outcome.text, fallbackReason, cause: outcome.cause });
};

const generate = async (initialModel, requested, profile, request) => {
  const enforceSoftTier = requested !== DOUBAO_MODEL;
  if (enforceSoftTier && request.ipSoftLimitReached) return trySoftDowngrade(request);

  const initial = await attempt(initialModel, request, profile, enforceSoftTier);
  if (initial.reason === 'soft_limit') return trySoftDowngrade(request);
  if (initial.text) return finish(request, { model: initialModel, text: initial.text, profile });

  const canTryFlash = requested === DEEPSEEK_AUTO && initialModel === 'deepseek-v4-pro'
    && initial.skipped !== 'no-key' && initial.skipped !== 'budget'
    && initial.cause !== 'authentication' && initial.cause !== 'rate-limit'
    && request.deadline.remainingMs() >= DEEPSEEK_FALLBACK_MIN_REMAINING_MS;
  if (canTryFlash) {
    const fallbackProfile = DIFFICULTY_PROFILES.normal;
    const fallback = await attempt(fallbackProfile.model, request, fallbackProfile, enforceSoftTier);
    if (fallback.reason === 'soft_limit') return trySoftDowngrade(request);
    if (fallback.text) return finish(request, {
      model: fallbackProfile.model,
      text: fallback.text,
      profile: fallbackProfile,
      fallbackReason: 'deepseek-auto',
    });
    return finish(request, { cause: fallback.cause || initial.cause });
  }

  if (isGeminiModel(initialModel) && initialModel !== SECONDARY_MODEL && request.deadline.remainingMs() > 0) {
    const catalog = await verifiedCapabilities(request.deadline);
    if (catalog?.verified_models.includes(SECONDARY_MODEL) && request.deadline.remainingMs() > 0) {
      const fallback = await attempt(SECONDARY_MODEL, request, null, enforceSoftTier);
      if (fallback.reason === 'soft_limit') return trySoftDowngrade(request);
      if (fallback.text) return finish(request, { model: SECONDARY_MODEL, text: fallback.text, fallbackReason: 'verified-backup' });
      return finish(request, { cause: fallback.cause || initial.cause });
    }
  }

  return finish(request, { cause: initial.cause });
};

const jsonResult = (statusCode, headers, body) => ({ statusCode, headers, body: JSON.stringify(body) });

const parseRequest = (rawBody) => {
  let body;
  try { body = JSON.parse(rawBody || '{}'); } catch {
    throw new AdapterError(400, 'INVALID_JSON');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AdapterError(400, 'INVALID_JSON');
  const rawPrompt = typeof body.prompt === 'string' ? body.prompt : '';
  if (!rawPrompt.trim()) throw new AdapterError(400, 'MISSING_PROMPT');
  const requested = body.model || body.provider || PRIMARY_MODEL;
  if (!isGeminiModel(requested) && requested !== DEEPSEEK_AUTO
    && !isDoubaoModel(requested) && !isGatewayModel(requested) && !DEEPSEEK_MODELS.includes(requested)) {
    throw new AdapterError(400, 'INVALID_MODEL');
  }
  const difficulty = body.difficulty === undefined ? 'normal' : body.difficulty;
  if (!Object.hasOwn(DIFFICULTY_PROFILES, difficulty)) throw new AdapterError(400, 'INVALID_DIFFICULTY');
  return {
    requested,
    difficulty,
    prompt: rawPrompt.slice(0, MAX_PROMPT_LEN),
    responseMimeType: body.responseMimeType === 'application/json' ? 'application/json' : 'text/plain',
  };
};

const REQUEST_ERRORS = Object.freeze({
  INVALID_JSON: 'Invalid JSON',
  MISSING_PROMPT: 'Missing prompt',
  INVALID_MODEL: 'Model not in whitelist',
  INVALID_DIFFICULTY: 'Invalid difficulty',
});

const generationResult = async (event, headers, deadline, startedAt, day) => {
  const rawBody = await readEventBody(event, MAX_REQUEST_BYTES, deadline.signal);
  const { requested, difficulty, prompt, responseMimeType } = parseRequest(rawBody);
  const profile = requested === DEEPSEEK_AUTO || DEEPSEEK_MODELS.includes(requested)
    ? DIFFICULTY_PROFILES[difficulty] : null;
  const initialModel = requested === DEEPSEEK_AUTO ? profile.model : requested;
  const routeLimit = profile ? MODEL_REGISTRY[initialModel].timeout : REQUEST_TIMEOUT_MS;
  const remaining = Math.min(deadline.remainingMs(), routeLimit - (Date.now() - startedAt));
  if (remaining < 1) throw new AdapterError(504, 'REQUEST_TIMEOUT');
  const routeDeadline = createDeadline(remaining, deadline.signal);

  try {
    const ip = guardStore.clientIpFromHeaders(event.headers, event.platformIp);
    const dryRun = process.env.ADAPTER_DRY_RUN === 'true' && !guardStore.isProductionRuntime();
    if (dryRun) {
      const inputTokens = profile || isDoubaoModel(initialModel) || isGatewayModel(initialModel)
        ? promptBytes({ prompt }) : estimateTokens(prompt);
      return jsonResult(200, headers, {
        text: '[dry-run] mock response',
        model_used: initialModel,
        cost_estimate: estimateCost(initialModel, inputTokens, profile?.maxTokens),
        fallback_used: false,
        ...(profile ? { reasoning_effort: profile.effort } : {}),
      });
    }

    const rate = await checkRateLimit(ip, routeDeadline);
    assertGuardAvailable(rate);
    if (!rate.allowed) return jsonResult(429, { ...headers, ...retryAfter(rate.resetAt) }, { error: 'Rate limit exceeded' });

    const request = {
      event,
      day,
      deadline: routeDeadline,
      prompt,
      responseMimeType,
      ceilingUsd: profile ? DEEPSEEK_COST_CEILING_PER_CALL
        : MODEL_REGISTRY[initialModel].costCeilingUsd ?? COST_CEILING_PER_CALL,
      reservedUsd: 0,
      costEstimate: 0,
      ipSoftLimitReached: false,
      dailyBudgetExhausted: false,
    };
    if (requested !== DOUBAO_MODEL && process.env.ARK_API_KEY) {
      const softRate = await checkIpSoftTier(ip, request);
      assertGuardAvailable(softRate);
      request.ipSoftLimitReached = !softRate.allowed;
    }
    return jsonResult(200, headers, await generate(initialModel, requested, profile, request));
  } finally {
    routeDeadline.dispose();
  }
};

// Both the event fixture entry and the v2 aliases go through this admission
// path. Origin, method, and session checks run before the body reader.
const handleEvent = async (event = {}) => {
  const startedAt = Date.now();
  const deadline = createDeadline(REQUEST_TIMEOUT_MS, event.signal);
  const allowedOrigin = guardStore.resolveAllowedOrigin(event.headers, [], { targetOrigin: event.targetOrigin });
  const headers = headersFor(allowedOrigin);
  try {
    if (!allowedOrigin) return jsonResult(403, headers, { error: 'Forbidden' });
    const method = String(event.httpMethod || 'GET').toUpperCase();
    if (method === 'OPTIONS') return { statusCode: 204, headers, body: '' };
    if (method === 'GET') return jsonResult(200, headers, await capabilities(deadline));
    if (method !== 'POST') {
      return jsonResult(405, { ...headers, ...methodHeaders('GET', 'POST', 'OPTIONS') }, { error: 'Method not allowed' });
    }

    const secret = guardStore.getSessionSecret();
    if (!secret && guardStore.isProductionRuntime()) {
      return jsonResult(503, headers, { code: 'SESSION_NOT_CONFIGURED' });
    }
    if (secret && !guardStore.verifySessionToken(guardStore.getHeader(event.headers, 'x-session-token'))) {
      return jsonResult(401, headers, { error: 'Session token required', code: 'SESSION_TOKEN_REQUIRED' });
    }
    return await generationResult(event, headers, deadline, startedAt, guardStore.dayKey(new Date(startedAt)));
  } catch (error) {
    if (error instanceof AdapterError || error instanceof HttpBodyError) {
      return jsonResult(error.status, headers, { code: error.code, ...(REQUEST_ERRORS[error.code] ? { error: REQUEST_ERRORS[error.code] } : {}) });
    }
    if (deadline.signal.aborted || error?.name === 'AbortError' || error?.name === 'TimeoutError' || error?.code === 'guard-deadline') {
      return jsonResult(504, headers, { code: 'REQUEST_TIMEOUT' });
    }
    if (error instanceof guardStore.GuardStoreError) {
      return jsonResult(503, headers, { code: 'GUARD_STORE_UNAVAILABLE' });
    }
    return jsonResult(502, headers, { code: 'GENERATION_UNAVAILABLE' });
  } finally {
    deadline.dispose();
  }
};

exports.default = createV2Handler(handleEvent);
exports.handleEvent = handleEvent;
exports.MODEL_REGISTRY = MODEL_REGISTRY;
exports.PRIMARY_MODEL = PRIMARY_MODEL;
exports.GEMINI_3_8_MODEL = GEMINI_3_8_MODEL;
exports.GEMINI_MODEL_IDS = GEMINI_MODEL_IDS;
exports.SECONDARY_MODEL = SECONDARY_MODEL;
exports.LOCAL_FALLBACK = LOCAL_FALLBACK;
exports.COST_CEILING_PER_CALL = COST_CEILING_PER_CALL;
exports.DEEPSEEK_COST_CEILING_PER_CALL = DEEPSEEK_COST_CEILING_PER_CALL;
exports.DEFAULT_DAILY_BUDGET_USD = DEFAULT_DAILY_BUDGET_USD;
exports.DEFAULT_SOFT_DAILY_BUDGET_USD = DEFAULT_SOFT_DAILY_BUDGET_USD;
exports.DIFFICULTY_PROFILES = DIFFICULTY_PROFILES;
exports.MAX_PROMPT_LEN = MAX_PROMPT_LEN;
exports.MAX_REQUEST_BYTES = MAX_REQUEST_BYTES;
exports.classifyError = classifyError;
exports.parseJsonObject = parseJsonObject;
exports.DOUBAO_MODEL = DOUBAO_MODEL;
exports.DOUBAO_MODEL_IDS = DOUBAO_MODEL_IDS;
exports.GATEWAY_MODEL_IDS = GATEWAY_MODEL_IDS;
exports.getRequestCounters = () => Object.fromEntries(requestCounters);
exports.getCircuitState = () => Object.fromEntries(circuits);
exports.resetAdapterState = () => {
  capabilityCache = null;
  deepseekCapabilityCache = null;
  doubaoCapabilityCache = null;
  gatewayCapabilityCache = null;
  probes.clear();
  circuits.clear();
  requestCounters.clear();
  guardStore.resetGuardMemory();
};
