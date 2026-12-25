'use strict';

// Shared server-only rate limits, budget reservations, and aggregate telemetry.
const crypto = require('node:crypto');
const { isIP } = require('node:net');

const STORE_NAME = 'aiwerewolf-guards';
const SESSION_TOKEN_TTL_SECONDS = 2 * 60 * 60;
const BLOBS_TIMEOUT_MS = 1_500;
const PRIVATE_RECORD_TIMEOUT_MS = 8_000;
const GUARD_TIMEOUT_MS = 5_000;
const MAX_MEMORY_RATE_KEYS = 2_000;
const MAX_MEMORY_DAY_KEYS = 128;
const DAY_RETENTION_MS = 7 * 86_400_000;
const MAX_PENDING_RESERVATIONS = 2_048;
const MAX_SETTLED_RESERVATIONS = 512;
const RESERVATION_TTL_MS = 5 * 60_000;
const CAS_MAX_ATTEMPTS = 8;
const CAS_BASE_BACKOFF_MS = process.env.VITEST || process.env.NODE_ENV === 'test' ? 1 : 5;
const CAS_MAX_BACKOFF_MS = process.env.VITEST || process.env.NODE_ENV === 'test' ? 5 : 40;
// Well above what the site-wide ticket limit can add within the retention period.
const MAX_LISTED_KEYS = 50_000;

const STORE_FAILURE_POLICIES = Object.freeze({ FALLBACK: 'fallback', FAIL_CLOSED: 'fail-closed', THROW: 'throw' });
const VALID_FAILURE_POLICIES = new Set(Object.values(STORE_FAILURE_POLICIES));

class GuardStoreError extends Error {
  constructor(code, { operation = 'unknown', key = '', cause } = {}) {
    super(`Guard store ${operation} failed (${code})`);
    this.name = 'GuardStoreError';
    this.code = code;
    this.operation = operation;
    this.key = key;
    if (cause !== undefined) this.cause = cause;
  }
}

const memoryRateBuckets = new Map();
const memorySpendByKey = new Map();
const memoryTelemetryByDay = new Map();
const keyOperationQueues = new Map();
let lastDaySweep = null;
let blobsModuleCache;
// Test replacements by store name; ANY_STORE answers for names without their own.
const ANY_STORE = '*';
const injectedBlobsStores = new Map();
let injectedMemoryStore = false;

// A process-only key supports offline development without turning the stored
// fingerprint into a plain IP hash. A deployed runtime without a configured
// HMAC key shares one conservative bucket and persists no IP-derived value.
const localKeySymbol = Symbol.for('aiwerewolf.guard.local-hmac-key');

const roundMicro = value => Math.round(value * 1e6) / 1e6;
const ceilMicro = value => Math.max(0, Math.ceil(value * 1e6 - 1e-8) / 1e6);
const floorMicro = value => Math.floor(value * 1e6 + 1e-8) / 1e6;
const isTestRuntime = () => Boolean(process.env.VITEST) || process.env.NODE_ENV === 'test';
const isDeployedRuntime = () => isProductionRuntime() || process.env.NETLIFY === 'true' || Boolean(process.env.CONTEXT);

function resolveStoreFailurePolicy(override) {
  if (VALID_FAILURE_POLICIES.has(override)) return override;
  const envPolicy = String(process.env.GUARD_STORE_FAILURE_POLICY || '').trim().toLowerCase();
  return VALID_FAILURE_POLICIES.has(envPolicy) ? envPolicy : STORE_FAILURE_POLICIES.FALLBACK;
}

function operationBudget(deadlineMs, signal) {
  return { deadlineMs: Number.isFinite(deadlineMs) ? deadlineMs : Date.now() + GUARD_TIMEOUT_MS, signal };
}

function budgetError({ operation, key }) {
  return new GuardStoreError('guard-deadline', { operation, key });
}

// Race operations that do not support cancellation (including mutex waits),
// while also aborting transport and clearing the timer on every exit.
function bounded(work, budget, { limitMs = Infinity, operation, key } = {}) {
  const remainingMs = budget.deadlineMs - Date.now();
  if (remainingMs <= 0 || budget.signal?.aborted) {
    return Promise.reject(budgetError({ operation, key }));
  }
  const controller = new AbortController();
  let timer;
  let abort;
  const interrupted = new Promise((_, reject) => {
    abort = () => {
      reject(budgetError({ operation, key }));
      controller.abort();
    };
    timer = setTimeout(() => {
      const error = remainingMs <= limitMs
        ? budgetError({ operation, key })
        : new GuardStoreError('blobs-timeout', { operation, key });
      reject(error);
      controller.abort();
    }, Math.min(remainingMs, limitMs));
    budget.signal?.addEventListener('abort', abort, { once: true });
  });
  return Promise.race([interrupted, Promise.resolve().then(async () => {
    controller.signal.throwIfAborted();
    const result = await work(controller.signal);
    if (budget.signal?.aborted || Date.now() >= budget.deadlineMs) throw budgetError({ operation, key });
    return result;
  })]).finally(() => {
    clearTimeout(timer);
    budget.signal?.removeEventListener('abort', abort);
  });
}

async function withKeyLock(key, budget, operation, fn) {
  const previous = keyOperationQueues.get(key) || Promise.resolve();
  let release;
  const current = new Promise(resolve => { release = resolve; });
  const tail = previous.then(() => current);
  keyOperationQueues.set(key, tail);
  try {
    await bounded(() => previous, budget, { operation, key });
    if (budget.signal?.aborted || Date.now() >= budget.deadlineMs) throw budgetError({ operation, key });
    return await fn();
  } finally {
    release();
    // A cancelled waiter may finish before the previous owner. Leave its
    // tail in the queue until that owner releases, so no later caller barges in.
    void tail.then(() => {
      if (keyOperationQueues.get(key) === tail) keyOperationQueues.delete(key);
    });
  }
}

function sleep(ms, signal) {
  return new Promise(resolve => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish, { once: true });
  });
}

function loadBlobsModule() {
  if (blobsModuleCache !== undefined) return blobsModuleCache;
  try {
    blobsModuleCache = require('@netlify/blobs');
  } catch {
    blobsModuleCache = null;
  }
  return blobsModuleCache;
}

function hasSdkTransport(store) {
  return typeof store?.name === 'string'
    && typeof store.client?.getFinalRequest === 'function'
    && typeof store.client.fetch === 'function';
}

function getBlobsStore(name = STORE_NAME) {
  const injected = injectedBlobsStores.get(name) ?? injectedBlobsStores.get(ANY_STORE);
  if (injected) return injected;
  if (isTestRuntime()) return null;
  const mod = loadBlobsModule();
  if (!mod || typeof mod.getStore !== 'function') return null;
  try {
    const store = mod.getStore({ name });
    return hasSdkTransport(store) ? store : null;
  } catch {
    return null;
  }
}

function isPreconditionFailedError(error) {
  return Number(error?.status || error?.statusCode || 0) === 412;
}

function hasCompareAndSwap(store) {
  return hasSdkTransport(store)
    || (typeof store?.getWithMetadata === 'function' && typeof store.set === 'function');
}

function parseStoredObject(value) {
  const parsed = typeof value === 'string' ? JSON.parse(value) : value;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new GuardStoreError('blobs-invalid-record');
  }
  return parsed;
}

// @netlify/blobs 10.7.9 drops preconditions in setJSON, and conditional set
// treats every final response except 412 as success. Reuse the pinned SDK's
// endpoint/auth resolution, then inspect the actual HTTP response and pass
// the request signal. The SDK's implicit HTTP retries are intentionally bypassed.
async function sdkRequest(store, key, { method, consistency, headers, body, signal }) {
  const client = store.client;
  const resolvingClient = Object.create(client);
  resolvingClient.fetch = (url, options) => client.fetch(url, { ...options, signal, redirect: 'error' });
  const target = await resolvingClient.getFinalRequest({ key, method, consistency, storeName: store.name });
  signal.throwIfAborted();
  return client.fetch(target.url, {
    method,
    headers: { ...target.headers, ...headers },
    body,
    signal,
    redirect: 'error',
  });
}

async function readBlobWithEtag(store, key, budget, limitMs = BLOBS_TIMEOUT_MS) {
  return bounded(async signal => {
    const get = async consistency => {
      if (hasSdkTransport(store)) {
        const response = await sdkRequest(store, key, {
          method: 'get', consistency, signal, headers: { 'cache-control': 'no-cache' },
        });
        if (response.status === 404) return null;
        if (!response.ok) throw new GuardStoreError('blobs-read-error');
        return { data: await response.json(), etag: response.headers.get('etag') };
      }
      // Non-SDK adapters are explicit test injections.
      if (typeof store.getWithMetadata === 'function') {
        return store.getWithMetadata(key, { type: 'json', consistency, signal });
      }
      const data = await store.get(key, { type: 'json', consistency, signal });
      return data == null ? null : { data };
    };
    let response;
    try {
      response = await get('strong');
    } catch (error) {
      if (error?.name !== 'BlobsConsistencyError') throw error;
      // Functions v2 always has an uncached edge URL. Without one, a possibly
      // stale read can only seed a server-validated CAS; repeated conflicts
      // deny admission.
      signal.throwIfAborted();
      response = await get('eventual');
    }
    if (!response) return { exists: false, data: null, etag: null };
    return {
      exists: true,
      data: parseStoredObject(response.data),
      etag: typeof response.etag === 'string' && response.etag.trim() ? response.etag : null,
    };
  }, budget, { key, limitMs });
}

function writeBlobConditional(store, key, value, condition, budget, limitMs = BLOBS_TIMEOUT_MS) {
  return bounded(async signal => {
    if (hasSdkTransport(store)) {
      const headers = condition.onlyIfNew ? { 'if-none-match': '*' } : { 'if-match': condition.onlyIfMatch };
      const response = await sdkRequest(store, key, {
        method: 'put', signal, body: JSON.stringify(value),
        headers: { ...headers, 'content-type': 'application/json', 'cache-control': 'max-age=0, stale-while-revalidate=60' },
      });
      if (response.status === 412) return false;
      if (!response.ok) throw new GuardStoreError('blobs-write-error');
      return true;
    }
    try {
      const result = await store.set(key, JSON.stringify(value), { ...condition, signal });
      if (typeof result?.modified !== 'boolean') throw new GuardStoreError('blobs-unconfirmed-write');
      return result.modified;
    } catch (error) {
      if (isPreconditionFailedError(error)) return false;
      throw error;
    }
  }, budget, { key, limitMs });
}

function failed(error, fallbackCode) {
  return { ok: false, errorCode: error instanceof GuardStoreError ? error.code : fallbackCode, cause: error };
}

async function readBlobRecord(store, key, budget) {
  if (!store) return failed(null, 'blobs-unavailable');
  try {
    return { ok: true, ...await readBlobWithEtag(store, key, budget) };
  } catch (error) {
    return failed(error, 'blobs-read-error');
  }
}

async function mutateBlobJson(store, key, compute, budget) {
  if (!store) return failed(null, 'blobs-unavailable');
  if (!hasCompareAndSwap(store)) return failed(null, 'blobs-cas-unavailable');

  for (let attempt = 0; attempt < CAS_MAX_ATTEMPTS; attempt += 1) {
    const entry = await readBlobRecord(store, key, budget);
    if (!entry.ok) return entry;
    if (entry.exists && !entry.etag) return failed(null, 'blobs-missing-etag');
    try {
      const decision = compute(entry.data);
      if (!decision.write) return { ok: true, ...decision };
      const condition = entry.exists ? { onlyIfMatch: entry.etag } : { onlyIfNew: true };
      if (await writeBlobConditional(store, key, decision.next, condition, budget)) return { ok: true, ...decision };
      if (attempt + 1 < CAS_MAX_ATTEMPTS) {
        const delay = Math.min(CAS_MAX_BACKOFF_MS, CAS_BASE_BACKOFF_MS * (attempt + 1));
        await bounded(signal => sleep(delay + Math.floor(Math.random() * (CAS_BASE_BACKOFF_MS + 1)), signal), budget, { key });
      }
    } catch (error) {
      return failed(error, 'blobs-write-error');
    }
  }
  return failed(null, 'blobs-cas-exhausted');
}

function dayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function getHeader(headers, name) {
  const target = name.toLowerCase();
  if (typeof headers?.get === 'function') return headers.get(target) || '';
  for (const [key, value] of Object.entries(headers || {})) {
    if (key.toLowerCase() === target && typeof value === 'string') return value;
  }
  return '';
}

function resolveAllowedOrigin(headers, extraOrigins = [], { allowedOrigins, targetOrigin, requireSameOrigin = false } = {}) {
  const configured = allowedOrigins ?? String(process.env.ALLOWED_ORIGIN || '').split(',');
  const allowed = [...new Set([...configured, ...extraOrigins].filter(Boolean).map(value => value.trim()))];
  const origin = getHeader(headers, 'origin').trim();
  const fetchSite = getHeader(headers, 'sec-fetch-site').trim().toLowerCase();
  const host = getHeader(headers, 'host').trim().toLowerCase();
  const referer = getHeader(headers, 'referer').trim();
  if (origin) {
    if (!allowed.includes(origin)) return null;
    if (requireSameOrigin && (origin !== targetOrigin || (fetchSite && fetchSite !== 'same-origin'))) return null;
    return origin;
  }
  if (fetchSite && fetchSite !== 'same-origin') return null;

  let refererOrigin;
  try {
    refererOrigin = referer ? new URL(referer).origin : '';
  } catch {
    return null;
  }
  for (const candidate of allowed) {
    try {
      const parsed = new URL(candidate);
      if (targetOrigin ? candidate !== targetOrigin : parsed.host !== host) continue;
      if (host && parsed.host !== host) continue;
      if (refererOrigin && refererOrigin !== candidate) continue;
      if (fetchSite === 'same-origin' || refererOrigin === candidate) return candidate;
    } catch {
      // Invalid configured origins do not participate in fallback matching.
    }
  }
  return null;
}

function clientIpFromHeaders(headers, platformIp) {
  for (const value of [platformIp, getHeader(headers, 'x-nf-client-connection-ip')]) {
    const ip = typeof value === 'string' ? value.trim().toLowerCase() : '';
    if (!isIP(ip) || ip.includes('%')) continue;
    if (isIP(ip) === 4) return ip;
    const normalized = new URL(`http://[${ip}]`).hostname.slice(1, -1);
    const mapped = /^::ffff:([a-f0-9]{1,4}):([a-f0-9]{1,4})$/.exec(normalized);
    if (!mapped) return normalized;
    const high = Number.parseInt(mapped[1], 16);
    const low = Number.parseInt(mapped[2], 16);
    return [high >> 8, high & 255, low >> 8, low & 255].join('.');
  }
  return 'unknown';
}

function hashIdentifier(value) {
  const dedicated = String(process.env.GUARD_RATE_LIMIT_SECRET || '').trim();
  const configured = dedicated.length >= 16 ? dedicated : getSessionSecret();
  if (!configured && isDeployedRuntime()) return 'unconfigured';
  const key = configured || (globalThis[localKeySymbol] ??= crypto.randomBytes(32));
  return crypto.createHmac('sha256', key)
    .update('aiwerewolf-rate-limit-v2\0').update(String(value || 'unknown')).digest('hex').slice(0, 32);
}

function getSessionSecret() {
  const secret = String(process.env.SESSION_TOKEN_SECRET || '').trim();
  return secret.length >= 16 ? secret : '';
}

function isProductionRuntime() {
  return process.env.CONTEXT === 'production' || process.env.NETLIFY_ENV === 'production';
}

function signPayload(payload, secret) {
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

function timingSafeEqualString(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function issueSessionToken(nowMs = Date.now()) {
  const secret = getSessionSecret();
  if (!secret) return null;
  const iat = Math.floor(nowMs / 1000);
  const exp = iat + SESSION_TOKEN_TTL_SECONDS;
  const sid = crypto.randomBytes(12).toString('hex');
  const payload = `v1.${iat}.${exp}.${sid}`;
  const sig = signPayload(payload, secret);
  return {
    token: `${payload}.${sig}`,
    sid,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

function verifySessionToken(token, nowMs = Date.now()) {
  const secret = getSessionSecret();
  if (!secret || typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 5 || parts[0] !== 'v1') return null;
  const [, iatRaw, expRaw, sid, sig] = parts;
  if (!/^\d+$/.test(iatRaw) || !/^\d+$/.test(expRaw) || !/^[a-f0-9]{16,32}$/.test(sid)) return null;
  const iat = Number(iatRaw);
  const exp = Number(expRaw);
  const nowSec = Math.floor(nowMs / 1000);
  if (!Number.isFinite(iat) || !Number.isFinite(exp) || exp <= iat || exp < nowSec || iat > nowSec + 60) {
    return null;
  }
  const payload = `v1.${iatRaw}.${expRaw}.${sid}`;
  const expected = signPayload(payload, secret);
  if (!timingSafeEqualString(sig, expected)) return null;
  return { sid, iat, exp };
}

function capSet(map, key, value, capacity) {
  map.delete(key);
  if (map.size >= capacity) map.delete(map.keys().next().value);
  map.set(key, value);
}

function sweepPreviousDays(nowMs = Date.now()) {
  const today = dayKey(new Date(nowMs));
  if (today === lastDaySweep) return;
  lastDaySweep = today;
  const oldest = dayKey(new Date(nowMs - DAY_RETENTION_MS));
  for (const map of [memorySpendByKey, memoryTelemetryByDay]) {
    for (const [key, value] of map) {
      if (value.day < oldest) map.delete(key);
    }
  }
}

function useTestMemory(store) {
  return !store && injectedMemoryStore && isTestRuntime();
}

function allowLocalFallback(policy, error, explicitlyLocal) {
  return explicitlyLocal || (policy === STORE_FAILURE_POLICIES.FALLBACK && error.errorCode !== 'guard-deadline');
}

function throwStoreError(error, operation, key) {
  if (error.cause instanceof GuardStoreError && error.cause.operation === operation) throw error.cause;
  throw new GuardStoreError(error.errorCode, { operation, key, cause: error.cause });
}

async function checkRateLimit({
  scope, identifier, limit, windowMs, nowMs = Date.now(), onStoreError, deadlineMs, signal,
}) {
  const operation = 'checkRateLimit';
  const policy = resolveStoreFailurePolicy(onStoreError);
  const key = `rl:${scope}:${hashIdentifier(identifier)}`;
  const store = getBlobsStore();
  const budget = operationBudget(deadlineMs, signal);
  const explicitlyLocal = useTestMemory(store);
  const nextBucket = base => {
    const active = base && Number.isFinite(base.resetAt) && Number.isFinite(base.count) && nowMs < base.resetAt;
    return active ? { ...base, count: base.count + 1 } : { count: 1, resetAt: nowMs + windowMs };
  };
  const result = (bucket, error = null) => ({
    allowed: bucket.count <= limit,
    count: bucket.count,
    remaining: Math.max(0, limit - bucket.count),
    resetAt: bucket.resetAt,
    degraded: Boolean(error),
    storeError: error,
  });

  return withKeyLock(key, budget, operation, async () => {
    const cas = await mutateBlobJson(store, key, base => ({ write: true, next: nextBucket(base) }), budget);
    if (cas.ok) return result(cas.next);
    if (!allowLocalFallback(policy, cas, explicitlyLocal)) {
      if (policy === STORE_FAILURE_POLICIES.THROW) throwStoreError(cas, operation, key);
      return { ...result({ count: limit, resetAt: nowMs + windowMs }, cas.errorCode), allowed: false };
    }
    const bucket = nextBucket(memoryRateBuckets.get(key));
    capSet(memoryRateBuckets, key, bucket, MAX_MEMORY_RATE_KEYS);
    return result(bucket, explicitlyLocal || (!store && !isDeployedRuntime()) ? null : cas.errorCode);
  });
}

function spendRecord(record, day) {
  if (record != null && (!Number.isFinite(record.spent) || record.spent < 0 || (record.day && record.day !== day))) {
    throw new GuardStoreError('blobs-invalid-record');
  }
  return {
    day,
    spent: roundMicro(record?.spent ?? 0),
    pending: record?.pending || {},
    settled: record?.settled || {},
  };
}

function cacheSpend(key, record) {
  capSet(memorySpendByKey, key, record, MAX_MEMORY_DAY_KEYS);
}

function updateSpendRecord(record, spent, additions = {}) {
  return { ...record, ...additions, spent, updatedAt: new Date().toISOString() };
}

async function getDailySpend({ scope, day = dayKey(), onStoreError, deadlineMs, signal }) {
  const operation = 'getDailySpend';
  const policy = resolveStoreFailurePolicy(onStoreError);
  const key = `budget:${scope}:${day}`;
  const store = getBlobsStore();
  const budget = operationBudget(deadlineMs, signal);
  return withKeyLock(key, budget, operation, async () => {
    sweepPreviousDays();
    const remote = await readBlobRecord(store, key, budget);
    if (remote.ok) return spendRecord(remote.data, day).spent;
    if (!allowLocalFallback(policy, remote, useTestMemory(store))) throwStoreError(remote, operation, key);
    return spendRecord(memorySpendByKey.get(key), day).spent;
  });
}

// For cost beyond a reservation, and administrative accounting. Settlement
// uses settleDailySpend so a refund is tied to the original reservation.
async function adjustDailySpend({ scope, deltaUsd, day = dayKey(), onStoreError, deadlineMs, signal }) {
  if (!Number.isFinite(deltaUsd) || deltaUsd === 0) {
    return getDailySpend({ scope, day, onStoreError, deadlineMs, signal });
  }
  const operation = 'adjustDailySpend';
  const policy = resolveStoreFailurePolicy(onStoreError);
  const key = `budget:${scope}:${day}`;
  const store = getBlobsStore();
  const budget = operationBudget(deadlineMs, signal);
  const compute = base => {
    const record = spendRecord(base, day);
    return { write: true, next: updateSpendRecord(record, Math.max(0, roundMicro(record.spent + deltaUsd))) };
  };

  return withKeyLock(key, budget, operation, async () => {
    sweepPreviousDays();
    const cas = await mutateBlobJson(store, key, compute, budget);
    if (cas.ok) return cas.next.spent;
    if (!allowLocalFallback(policy, cas, useTestMemory(store))) throwStoreError(cas, operation, key);
    const { next } = compute(memorySpendByKey.get(key));
    cacheSpend(key, next);
    return next.spent;
  });
}

async function reserveDailySpend({
  scope, costUsd, limitUsd, ceilingUsd = Infinity, softLimitUsd, day = dayKey(),
  onStoreError, deadlineMs, signal,
}) {
  const operation = 'reserveDailySpend';
  const policy = resolveStoreFailurePolicy(onStoreError);
  const key = `budget:${scope}:${day}`;
  const limit = Number.isFinite(limitUsd) && limitUsd >= 0 ? floorMicro(limitUsd) : 0;
  const cost = ceilMicro(costUsd);
  const softLimit = Number.isFinite(softLimitUsd) && softLimitUsd >= 0 ? floorMicro(softLimitUsd) : Infinity;
  const result = ({ spent = 0, reason = null, reservationId = null, storage = null, error = null }) => ({
    allowed: !reason,
    reservedUsd: reason ? 0 : cost,
    spent,
    limitUsd: limit,
    remainingUsd: error && reason === 'store_error' ? 0 : roundMicro(Math.max(0, limit - spent)),
    day,
    reason,
    reservationId,
    storage,
    degraded: Boolean(error),
    storeError: error,
  });
  if (!Number.isFinite(costUsd) || costUsd < 0) return result({ reason: 'invalid_cost' });
  if (ceilingUsd != null && Number.isFinite(ceilingUsd) && (costUsd > ceilingUsd || cost > floorMicro(ceilingUsd))) {
    return result({ reason: 'cost_ceiling_exceeded' });
  }
  if (!Number.isFinite(limitUsd) || limitUsd < 0) return result({ reason: 'budget_exceeded' });

  const store = getBlobsStore();
  const budget = operationBudget(deadlineMs, signal);
  const reservationId = crypto.randomUUID();
  const compute = base => {
    const record = spendRecord(base, day);
    const projected = roundMicro(record.spent + cost);
    if (projected > limit) return { write: false, spent: record.spent, reason: 'budget_exceeded' };
    if (record.spent >= softLimit || projected > softLimit) {
      return { write: false, spent: record.spent, reason: 'soft_limit' };
    }
    const now = Date.now();
    const pending = Object.fromEntries(Object.entries(record.pending).filter(([, entry]) => entry?.expiresAtMs > now));
    if (Object.keys(pending).length >= MAX_PENDING_RESERVATIONS) {
      return { write: false, spent: record.spent, reason: 'reservation_capacity' };
    }
    pending[reservationId] = { reservedUsd: cost, expiresAtMs: now + RESERVATION_TTL_MS };
    return { write: true, next: updateSpendRecord(record, projected, { pending }), spent: projected, reservationId };
  };

  return withKeyLock(key, budget, operation, async () => {
    sweepPreviousDays();
    const cas = await mutateBlobJson(store, key, compute, budget);
    if (cas.ok) return result({ ...cas, storage: cas.write ? 'blobs' : null });
    const explicitlyLocal = useTestMemory(store);
    if (!allowLocalFallback(policy, cas, explicitlyLocal) || (isDeployedRuntime() && !explicitlyLocal)) {
      if (policy === STORE_FAILURE_POLICIES.THROW) throwStoreError(cas, operation, key);
      return result({ reason: 'store_error', error: cas.errorCode });
    }
    const decision = compute(memorySpendByKey.get(key));
    if (decision.write) cacheSpend(key, decision.next);
    return result({
      ...decision,
      storage: decision.write ? 'memory' : null,
      error: explicitlyLocal || !store ? null : cas.errorCode,
    });
  });
}

async function settleDailySpend({
  scope, day, reservationId, storage, actualCostUsd, onStoreError, deadlineMs, signal,
}) {
  const operation = 'settleDailySpend';
  const policy = resolveStoreFailurePolicy(onStoreError);
  const key = `budget:${scope}:${day}`;
  const budget = operationBudget(deadlineMs, signal);
  const refused = (reason, storeError = null) => ({ settled: false, alreadySettled: false, reason, storeError });
  if (!reservationId || !day || !Number.isFinite(actualCostUsd) || actualCostUsd < 0
    || (storage !== 'blobs' && storage !== 'memory')) return refused('invalid_settlement');

  const compute = base => {
    const record = spendRecord(base, day);
    if (Object.hasOwn(record.settled, reservationId)) {
      return {
        write: false,
        result: {
          settled: true, alreadySettled: true, spent: record.spent,
          actualCostUsd: record.settled[reservationId], reason: null, storeError: null,
        },
      };
    }
    const entry = Object.hasOwn(record.pending, reservationId) && record.pending[reservationId];
    if (!entry || entry.expiresAtMs <= Date.now()) return { write: false, result: refused('reservation_not_found') };
    const charged = ceilMicro(actualCostUsd);
    if (charged > entry.reservedUsd) return { write: false, result: refused('invalid_settlement') };
    const pending = { ...record.pending };
    delete pending[reservationId];
    const settled = Object.fromEntries([
      ...Object.entries(record.settled).slice(-(MAX_SETTLED_RESERVATIONS - 1)),
      [reservationId, charged],
    ]);
    const spent = Math.max(0, roundMicro(record.spent - entry.reservedUsd + charged));
    return {
      write: true,
      next: updateSpendRecord(record, spent, { pending, settled }),
      result: { settled: true, alreadySettled: false, spent, actualCostUsd: charged, reason: null, storeError: null },
    };
  };

  return withKeyLock(key, budget, operation, async () => {
    sweepPreviousDays();
    if (storage === 'memory') {
      const decision = compute(memorySpendByKey.get(key));
      if (decision.write) cacheSpend(key, decision.next);
      return decision.result;
    }
    const cas = await mutateBlobJson(getBlobsStore(), key, compute, budget);
    if (cas.ok) return cas.result;
    if (policy === STORE_FAILURE_POLICIES.THROW) throwStoreError(cas, operation, key);
    return refused('store_error', cas.errorCode);
  });
}

async function incrementDailyTelemetry({
  day = dayKey(), counters = {}, onStoreError, deadlineMs, signal,
}) {
  const operation = 'incrementDailyTelemetry';
  const policy = resolveStoreFailurePolicy(onStoreError);
  const key = `telemetry:${day}`;
  const store = getBlobsStore();
  const budget = operationBudget(deadlineMs, signal);
  const deltas = Object.entries(counters || {}).filter(([, delta]) => Number.isFinite(delta) && delta !== 0);
  const compute = record => {
    const merged = { ...record?.counters };
    for (const [metric, delta] of deltas) {
      const previous = Number.isFinite(merged[metric]) ? merged[metric] : 0;
      Object.defineProperty(merged, metric, { value: roundMicro(previous + delta), enumerable: true, configurable: true });
    }
    return { write: deltas.length > 0, next: { day, counters: merged, updatedAt: new Date().toISOString() } };
  };

  return withKeyLock(key, budget, operation, async () => {
    sweepPreviousDays();
    const cas = await mutateBlobJson(store, key, compute, budget);
    if (cas.ok) return { ...cas.next, degraded: false };
    if (!allowLocalFallback(policy, cas, useTestMemory(store))) throwStoreError(cas, operation, key);
    const { next } = compute(memoryTelemetryByDay.get(key));
    capSet(memoryTelemetryByDay, key, next, MAX_MEMORY_DAY_KEYS);
    return { ...next, degraded: !useTestMemory(store) && Boolean(store || isDeployedRuntime()) };
  });
}

async function readDailyTelemetry({ day = dayKey(), onStoreError, deadlineMs, signal } = {}) {
  const operation = 'readDailyTelemetry';
  const policy = resolveStoreFailurePolicy(onStoreError);
  const key = `telemetry:${day}`;
  const store = getBlobsStore();
  const budget = operationBudget(deadlineMs, signal);
  const explicitlyLocal = useTestMemory(store);
  const budgets = ['llm', 'tts', 'asr'];
  const read = async (recordKey, localMap) => withKeyLock(recordKey, budget, operation, async () => {
    const result = await readBlobRecord(store, recordKey, budget);
    if (result.ok) return { data: result.data, degraded: false };
    if (!allowLocalFallback(policy, result, explicitlyLocal)) throwStoreError(result, operation, recordKey);
    return { data: localMap.get(recordKey), degraded: !explicitlyLocal && Boolean(store || isDeployedRuntime()) };
  });
  sweepPreviousDays();
  const [summary, ...spend] = await Promise.all([
    read(key, memoryTelemetryByDay),
    ...budgets.map(scope => read(`budget:${scope}:${day}`, memorySpendByKey)),
  ]);
  const [llm, tts, asr] = spend.map(record => spendRecord(record.data, day).spent);
  return {
    day,
    counters: summary.data?.counters || {},
    spendUSD: { llm, tts, asr, total: roundMicro(llm + tts + asr) },
    updatedAt: summary.data?.updatedAt || null,
    degraded: summary.degraded || spend.some(result => result.degraded),
  };
}

function privateStore(storeName, operation, key) {
  const store = getBlobsStore(storeName);
  if (!store || !hasCompareAndSwap(store)) throw new GuardStoreError('blobs-unavailable', { operation, key });
  return store;
}

// Private records have no memory fallback: callers may only report success
// for a write the store confirmed. Returns false when the key already exists.
async function createPrivateRecord({ storeName, key, value, deadlineMs, signal }) {
  const store = privateStore(storeName, 'createPrivateRecord', key);
  return writeBlobConditional(
    store, key, value, { onlyIfNew: true }, operationBudget(deadlineMs, signal), PRIVATE_RECORD_TIMEOUT_MS,
  );
}

async function readPrivateRecord({ storeName, key, deadlineMs, signal }) {
  const store = privateStore(storeName, 'readPrivateRecord', key);
  return (await readBlobWithEtag(store, key, operationBudget(deadlineMs, signal), PRIVATE_RECORD_TIMEOUT_MS)).data;
}

// Yields the keys under a prefix one page at a time, so a caller can work on
// what has arrived. A listing that cannot be finished rejects: it never ends
// early without saying so.
async function* listPrivateKeyPages({ storeName, prefix, deadlineMs, signal }) {
  const operation = 'listPrivateKeys';
  const store = privateStore(storeName, operation, prefix);
  const budget = operationBudget(deadlineMs, signal);
  const listing = store.list({ prefix, paginate: true });
  // A test store may answer with one promised page instead of an iterator.
  const pages = listing[Symbol.asyncIterator]?.() ?? [listing].values();
  let listed = 0;
  while (true) {
    const { done, value } = await bounded(async () => {
      const page = await pages.next();
      return { done: page.done, value: await page.value };
    }, budget, { key: prefix, operation, limitMs: PRIVATE_RECORD_TIMEOUT_MS });
    if (done) return;
    listed += value.blobs.length;
    if (listed > MAX_LISTED_KEYS) throw new GuardStoreError('blobs-list-limit', { operation, key: prefix });
    yield value.blobs.map(blob => blob.key);
  }
}

async function listPrivateKeys(options) {
  const keys = [];
  for await (const page of listPrivateKeyPages(options)) keys.push(...page);
  return keys;
}

// Compare-and-swap update. `compute(current)` gets null for a missing record
// and returns { write, next }, as in the guard records above.
async function updatePrivateRecord({ storeName, key, compute, deadlineMs, signal }) {
  const operation = 'updatePrivateRecord';
  const store = privateStore(storeName, operation, key);
  const outcome = await mutateBlobJson(store, key, compute, operationBudget(deadlineMs, signal));
  if (!outcome.ok) throwStoreError(outcome, operation, key);
  return outcome;
}

async function deletePrivateRecord({ storeName, key, deadlineMs, signal }) {
  const store = privateStore(storeName, 'deletePrivateRecord', key);
  await bounded(
    () => store.delete(key), operationBudget(deadlineMs, signal),
    { key, operation: 'deletePrivateRecord', limitMs: PRIVATE_RECORD_TIMEOUT_MS },
  );
}

function resetGuardMemory() {
  memoryRateBuckets.clear();
  memorySpendByKey.clear();
  memoryTelemetryByDay.clear();
  lastDaySweep = null;
}

/** Replaces one store, or every store without a replacement of its own when no name is given. Null alone removes them all. */
function setBlobsStoreForTest(store, storeName = ANY_STORE) {
  if (store) injectedBlobsStores.set(storeName, store);
  else if (storeName === ANY_STORE) injectedBlobsStores.clear();
  else injectedBlobsStores.delete(storeName);
}

function setGuardMemoryStoreForTest(enabled = true) {
  injectedMemoryStore = enabled;
}

module.exports = {
  SESSION_TOKEN_TTL_SECONDS,
  CAS_MAX_ATTEMPTS,
  STORE_FAILURE_POLICIES,
  GuardStoreError,
  resolveStoreFailurePolicy,
  dayKey,
  getHeader,
  resolveAllowedOrigin,
  clientIpFromHeaders,
  hashIdentifier,
  getSessionSecret,
  isProductionRuntime,
  timingSafeEqualString,
  issueSessionToken,
  verifySessionToken,
  checkRateLimit,
  getDailySpend,
  adjustDailySpend,
  reserveDailySpend,
  settleDailySpend,
  incrementDailyTelemetry,
  readDailyTelemetry,
  createPrivateRecord,
  readPrivateRecord,
  listPrivateKeyPages,
  listPrivateKeys,
  updatePrivateRecord,
  deletePrivateRecord,
  resetGuardMemory,
  setBlobsStoreForTest,
  setGuardMemoryStoreForTest,
};
