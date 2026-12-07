'use strict';

// Shared server-only security, rate-limit, budget, and anonymous daily telemetry
// state backed by Netlify Blobs with safe in-memory fallback (local dev, tests,
// or transient Blobs unavailability never interrupt gameplay).

const crypto = require('node:crypto');

const STORE_NAME = 'aiwerewolf-guards';
const SESSION_TOKEN_TTL_SECONDS = 2 * 60 * 60; // 2 hours
const BLOBS_TIMEOUT_MS = 1500;
const MAX_MEMORY_RATE_KEYS = 2000;
const CAS_MAX_ATTEMPTS = 8;
const CAS_BASE_BACKOFF_MS = process.env.VITEST || process.env.NODE_ENV === 'test' ? 1 : 5;
const CAS_MAX_BACKOFF_MS = process.env.VITEST || process.env.NODE_ENV === 'test' ? 5 : 40;

const STORE_FAILURE_POLICIES = Object.freeze({
  FALLBACK: 'fallback',
  FAIL_CLOSED: 'fail-closed',
  THROW: 'throw',
});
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

let blobsModuleCache;
let injectedBlobsStore = null;

function roundMicro(value) {
  return Math.round(value * 1e6) / 1e6;
}

function resolveStoreFailurePolicy(override) {
  if (typeof override === 'string' && VALID_FAILURE_POLICIES.has(override)) {
    return override;
  }
  const envPolicy = String(process.env.GUARD_STORE_FAILURE_POLICY || '').trim().toLowerCase();
  if (VALID_FAILURE_POLICIES.has(envPolicy)) {
    return envPolicy;
  }
  return STORE_FAILURE_POLICIES.FALLBACK;
}

async function withKeyLock(key, fn) {
  const prev = keyOperationQueues.get(key) || Promise.resolve();
  let release;
  const current = new Promise(resolve => { release = resolve; });
  const tail = prev.then(() => current);
  keyOperationQueues.set(key, tail);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (keyOperationQueues.get(key) === tail) {
      keyOperationQueues.delete(key);
    }
  }
}

function sleep(ms) {
  if (ms <= 0) return Promise.resolve();
  return new Promise(resolve => setTimeout(resolve, ms));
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

function getBlobsStore(lambdaEvent) {
  if (injectedBlobsStore) return injectedBlobsStore;
  // Never hit remote Blobs during Vitest / local unit tests unless explicitly injected.
  if (process.env.VITEST || process.env.NODE_ENV === 'test') return null;
  const mod = loadBlobsModule();
  if (!mod || typeof mod.getStore !== 'function') return null;
  try {
    if (lambdaEvent && typeof mod.connectLambda === 'function') {
      mod.connectLambda(lambdaEvent);
    }
    return mod.getStore({ name: STORE_NAME });
  } catch {
    return null;
  }
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('blobs-timeout')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

function classifyStoreError(error, fallbackCode) {
  if (error && error.message === 'blobs-timeout') return 'blobs-timeout';
  return fallbackCode;
}

function isPreconditionFailedError(error) {
  const status = Number(error?.status || error?.statusCode || 0);
  return status === 412;
}

function supportsCas(store) {
  return Boolean(
    store
    && typeof store.getWithMetadata === 'function'
    && (typeof store.set === 'function' || typeof store.setJSON === 'function')
  );
}

function parseJsonObjectMaybe(value) {
  if (value && typeof value === 'object') return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

async function readBlobWithEtag(store, key) {
  if (typeof store.getWithMetadata === 'function') {
    let res;
    try {
      res = await withTimeout(
        store.getWithMetadata(key, { type: 'json', consistency: 'strong' }),
        BLOBS_TIMEOUT_MS,
      );
    } catch (error) {
      if (error && error.name === 'BlobsConsistencyError') {
        res = await withTimeout(
          store.getWithMetadata(key, { type: 'json' }),
          BLOBS_TIMEOUT_MS,
        );
      } else {
        throw error;
      }
    }
    if (!res) return { exists: false, data: null, etag: null };
    return {
      exists: true,
      data: parseJsonObjectMaybe(res.data),
      etag: typeof res.etag === 'string' && res.etag ? res.etag : null,
    };
  }

  let raw;
  try {
    raw = await withTimeout(
      store.get(key, { type: 'json', consistency: 'strong' }),
      BLOBS_TIMEOUT_MS,
    );
  } catch (error) {
    if (error && error.name === 'BlobsConsistencyError') {
      raw = await withTimeout(store.get(key, { type: 'json' }), BLOBS_TIMEOUT_MS);
    } else {
      throw error;
    }
  }
  const data = parseJsonObjectMaybe(raw);
  return {
    exists: data !== null,
    data,
    etag: null,
  };
}

async function writeBlobConditional(store, key, value, condition) {
  const writeOptions = condition || undefined;
  // In @netlify/blobs@10.7.9, Store.prototype.setJSON spreads `...conditions`
  // instead of passing `{ conditions }` to client.makeRequest, silently dropping
  // If-Match / If-None-Match headers. Store.prototype.set passes `conditions`
  // properly, so prefer `store.set` with serialized JSON for conditional writes
  // whenever available, while remaining compatible with setJSON-only mocks.
  let res;
  try {
    if (condition && typeof store.set === 'function') {
      res = await withTimeout(
        store.set(key, JSON.stringify(value), writeOptions),
        BLOBS_TIMEOUT_MS,
      );
    } else if (typeof store.setJSON === 'function') {
      res = await withTimeout(
        writeOptions ? store.setJSON(key, value, writeOptions) : store.setJSON(key, value),
        BLOBS_TIMEOUT_MS,
      );
    } else if (typeof store.set === 'function') {
      res = await withTimeout(
        writeOptions ? store.set(key, JSON.stringify(value), writeOptions) : store.set(key, JSON.stringify(value)),
        BLOBS_TIMEOUT_MS,
      );
    } else {
      throw new Error('blobs-store-missing-write-method');
    }
  } catch (error) {
    if (condition && isPreconditionFailedError(error)) {
      return { modified: false, etag: null };
    }
    throw error;
  }

  if (res && typeof res === 'object' && res.modified === false) {
    return { modified: false, etag: null };
  }
  return {
    modified: true,
    etag: res && typeof res.etag === 'string' ? res.etag : null,
  };
}

async function readBlobRecord(store, key) {
  if (!store) return { status: 'no-store', exists: false, data: null };
  try {
    const entry = await readBlobWithEtag(store, key);
    return { status: 'ok', exists: entry.exists, data: entry.data, etag: entry.etag };
  } catch (error) {
    return {
      status: 'error',
      errorCode: classifyStoreError(error, 'blobs-read-error'),
      cause: error,
    };
  }
}

async function mutateBlobJson({ store, key, compute, maxAttempts = CAS_MAX_ATTEMPTS }) {
  if (!store) return { status: 'no-store' };

  if (!supportsCas(store)) {
    let entry;
    try {
      entry = await readBlobWithEtag(store, key);
    } catch (error) {
      return {
        status: 'error',
        errorCode: classifyStoreError(error, 'blobs-read-error'),
        cause: error,
      };
    }
    const decision = compute(entry.data, { exists: entry.exists, etag: null, attempt: 0 });
    if (!decision.write) {
      return { status: 'ok', written: false, data: entry.data, result: decision.result, attempts: 1 };
    }
    try {
      const writeResult = await writeBlobConditional(store, key, decision.nextValue, null);
      return {
        status: 'ok',
        written: true,
        value: decision.nextValue,
        etag: writeResult.etag,
        result: decision.result,
        attempts: 1,
      };
    } catch (error) {
      return {
        status: 'error',
        errorCode: classifyStoreError(error, 'blobs-write-error'),
        cause: error,
      };
    }
  }

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    let entry;
    try {
      entry = await readBlobWithEtag(store, key);
    } catch (error) {
      return {
        status: 'error',
        errorCode: classifyStoreError(error, 'blobs-read-error'),
        cause: error,
      };
    }
    const decision = compute(entry.data, { exists: entry.exists, etag: entry.etag, attempt });
    if (!decision.write) {
      return { status: 'ok', written: false, data: entry.data, result: decision.result, attempts: attempt + 1 };
    }
    const condition = !entry.exists
      ? { onlyIfNew: true }
      : (entry.etag ? { onlyIfMatch: entry.etag } : null);
    let writeResult;
    try {
      writeResult = await writeBlobConditional(store, key, decision.nextValue, condition);
    } catch (error) {
      return {
        status: 'error',
        errorCode: classifyStoreError(error, 'blobs-write-error'),
        cause: error,
      };
    }
    if (writeResult.modified) {
      return {
        status: 'ok',
        written: true,
        value: decision.nextValue,
        etag: writeResult.etag,
        result: decision.result,
        attempts: attempt + 1,
      };
    }
    if (attempt + 1 < maxAttempts) {
      const baseDelay = Math.min(CAS_MAX_BACKOFF_MS, CAS_BASE_BACKOFF_MS * (attempt + 1));
      const jitter = Math.floor(Math.random() * (CAS_BASE_BACKOFF_MS + 1));
      await sleep(baseDelay + jitter);
    }
  }

  return {
    status: 'error',
    errorCode: 'blobs-cas-exhausted',
    cause: new Error('blobs-cas-exhausted'),
  };
}

function dayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function getHeader(headers, name) {
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers || {})) {
    if (key.toLowerCase() === target && typeof value === 'string') return value;
  }
  return '';
}

function resolveAllowedOrigin(headers, extraOrigins = []) {
  const configured = (process.env.ALLOWED_ORIGIN || '')
    .split(',')
    .map(value => value.trim())
    .filter(Boolean);
  const allowed = [...new Set([...configured, ...extraOrigins.filter(Boolean)])];
  if (!allowed.length) return null;

  const origin = getHeader(headers, 'origin');
  if (origin) return allowed.includes(origin) ? origin : null;

  const host = getHeader(headers, 'host');
  const fetchSite = getHeader(headers, 'sec-fetch-site').toLowerCase();
  const referer = getHeader(headers, 'referer');
  for (const allowedOrigin of allowed) {
    try {
      const parsed = new URL(allowedOrigin);
      if (parsed.host !== host) continue;
      if (fetchSite === 'same-origin' || fetchSite === 'same-site') return allowedOrigin;
      if (referer && new URL(referer).origin === allowedOrigin) return allowedOrigin;
    } catch {
      // Invalid configured origin never widens access.
    }
  }
  return null;
}

function clientIpFromHeaders(headers) {
  const raw = getHeader(headers, 'x-nf-client-connection-ip')
    || getHeader(headers, 'x-forwarded-for')
    || 'unknown';
  return String(raw).split(',')[0].trim() || 'unknown';
}

function hashIdentifier(value) {
  return crypto.createHash('sha256').update(String(value || 'unknown')).digest('hex').slice(0, 16);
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

function evictExpiredMemoryBuckets(nowMs) {
  if (memoryRateBuckets.size < MAX_MEMORY_RATE_KEYS) return;
  for (const [key, bucket] of memoryRateBuckets.entries()) {
    if (!bucket || bucket.resetAt <= nowMs) memoryRateBuckets.delete(key);
  }
}

async function checkRateLimit({
  scope,
  identifier,
  limit,
  windowMs,
  nowMs = Date.now(),
  lambdaEvent = null,
  onStoreError,
}) {
  const policy = resolveStoreFailurePolicy(onStoreError);
  const hashed = hashIdentifier(identifier);
  const memKey = `${scope}:${hashed}`;
  const blobKey = `rl:${scope}:${hashed}`;
  const store = getBlobsStore(lambdaEvent);

  const computeNextBucket = (base) => {
    let bucket = base && typeof base === 'object' ? { ...base } : null;
    if (!bucket || !Number.isFinite(bucket.resetAt) || !Number.isFinite(bucket.count) || nowMs >= bucket.resetAt) {
      bucket = { count: 0, resetAt: nowMs + windowMs };
    }
    bucket.count += 1;
    return bucket;
  };

  return withKeyLock(blobKey, async () => {
    evictExpiredMemoryBuckets(nowMs);

    if (store) {
      const cas = await mutateBlobJson({
        store,
        key: blobKey,
        compute: (remote, { exists }) => {
          const base = exists && remote ? remote : (memoryRateBuckets.get(memKey) || null);
          const bucket = computeNextBucket(base);
          return { write: true, nextValue: bucket, result: bucket };
        },
      });
      if (cas.status === 'ok') {
        const bucket = cas.result;
        memoryRateBuckets.set(memKey, { ...bucket });
        return {
          allowed: bucket.count <= limit,
          count: bucket.count,
          remaining: Math.max(0, limit - bucket.count),
          resetAt: bucket.resetAt,
          degraded: false,
          storeError: null,
        };
      }
      if (cas.status === 'error') {
        if (policy === STORE_FAILURE_POLICIES.THROW) {
          throw new GuardStoreError(cas.errorCode, {
            operation: 'checkRateLimit',
            key: blobKey,
            cause: cas.cause,
          });
        }
        if (policy === STORE_FAILURE_POLICIES.FAIL_CLOSED) {
          return {
            allowed: false,
            count: limit,
            remaining: 0,
            resetAt: nowMs + windowMs,
            degraded: true,
            storeError: cas.errorCode,
          };
        }
        const bucket = computeNextBucket(memoryRateBuckets.get(memKey) || null);
        memoryRateBuckets.set(memKey, { ...bucket });
        return {
          allowed: bucket.count <= limit,
          count: bucket.count,
          remaining: Math.max(0, limit - bucket.count),
          resetAt: bucket.resetAt,
          degraded: true,
          storeError: cas.errorCode,
        };
      }
    }

    const bucket = computeNextBucket(memoryRateBuckets.get(memKey) || null);
    memoryRateBuckets.set(memKey, { ...bucket });
    return {
      allowed: bucket.count <= limit,
      count: bucket.count,
      remaining: Math.max(0, limit - bucket.count),
      resetAt: bucket.resetAt,
      degraded: false,
      storeError: null,
    };
  });
}

async function getDailySpend({ scope, day = dayKey(), lambdaEvent = null, onStoreError }) {
  const policy = resolveStoreFailurePolicy(onStoreError);
  const key = `budget:${scope}:${day}`;
  const store = getBlobsStore(lambdaEvent);

  return withKeyLock(key, async () => {
    const local = memorySpendByKey.get(key);
    const localSpent = Number.isFinite(local?.spent) ? local.spent : 0;
    if (!store) {
      return localSpent;
    }
    const read = await readBlobRecord(store, key);
    if (read.status === 'error') {
      if (policy === STORE_FAILURE_POLICIES.THROW || policy === STORE_FAILURE_POLICIES.FAIL_CLOSED) {
        throw new GuardStoreError(read.errorCode, {
          operation: 'getDailySpend',
          key,
          cause: read.cause,
        });
      }
      return localSpent;
    }
    if (read.exists && Number.isFinite(read.data?.spent)) {
      const spent = Math.max(0, roundMicro(read.data.spent));
      memorySpendByKey.set(key, { day, spent });
      return spent;
    }
    return localSpent;
  });
}

async function adjustDailySpend({ scope, deltaUsd, day = dayKey(), lambdaEvent = null, onStoreError }) {
  if (!Number.isFinite(deltaUsd) || deltaUsd === 0) {
    return getDailySpend({ scope, day, lambdaEvent, onStoreError });
  }
  const policy = resolveStoreFailurePolicy(onStoreError);
  const key = `budget:${scope}:${day}`;
  const store = getBlobsStore(lambdaEvent);

  return withKeyLock(key, async () => {
    const local = memorySpendByKey.get(key);
    const localSpent = Number.isFinite(local?.spent) ? local.spent : 0;

    if (store) {
      const cas = await mutateBlobJson({
        store,
        key,
        compute: (remote, { exists }) => {
          const base = exists && Number.isFinite(remote?.spent) ? remote.spent : localSpent;
          const next = Math.max(0, roundMicro(base + deltaUsd));
          return {
            write: true,
            nextValue: { day, spent: next, updatedAt: new Date().toISOString() },
            result: next,
          };
        },
      });
      if (cas.status === 'ok') {
        memorySpendByKey.set(key, { day, spent: cas.result });
        return cas.result;
      }
      if (cas.status === 'error') {
        if (policy === STORE_FAILURE_POLICIES.THROW || policy === STORE_FAILURE_POLICIES.FAIL_CLOSED) {
          throw new GuardStoreError(cas.errorCode, {
            operation: 'adjustDailySpend',
            key,
            cause: cas.cause,
          });
        }
        const next = Math.max(0, roundMicro(localSpent + deltaUsd));
        memorySpendByKey.set(key, { day, spent: next });
        return next;
      }
    }

    const next = Math.max(0, roundMicro(localSpent + deltaUsd));
    memorySpendByKey.set(key, { day, spent: next });
    return next;
  });
}

async function reserveDailySpend({
  scope,
  costUsd,
  limitUsd,
  ceilingUsd = Infinity,
  day = dayKey(),
  lambdaEvent = null,
  onStoreError,
}) {
  const policy = resolveStoreFailurePolicy(onStoreError);
  const key = `budget:${scope}:${day}`;
  const normalizedLimit = Number.isFinite(limitUsd) && limitUsd >= 0 ? roundMicro(limitUsd) : 0;

  if (!Number.isFinite(costUsd) || costUsd < 0) {
    const localSpent = Number.isFinite(memorySpendByKey.get(key)?.spent) ? memorySpendByKey.get(key).spent : 0;
    return {
      allowed: false,
      reservedUsd: 0,
      spent: localSpent,
      limitUsd: normalizedLimit,
      remainingUsd: roundMicro(Math.max(0, normalizedLimit - localSpent)),
      day,
      reason: 'invalid_cost',
      degraded: false,
      storeError: null,
    };
  }

  if (ceilingUsd !== undefined && ceilingUsd !== null && Number.isFinite(ceilingUsd) && costUsd > ceilingUsd) {
    const localSpent = Number.isFinite(memorySpendByKey.get(key)?.spent) ? memorySpendByKey.get(key).spent : 0;
    return {
      allowed: false,
      reservedUsd: 0,
      spent: localSpent,
      limitUsd: normalizedLimit,
      remainingUsd: roundMicro(Math.max(0, normalizedLimit - localSpent)),
      day,
      reason: 'cost_ceiling_exceeded',
      degraded: false,
      storeError: null,
    };
  }

  if (!Number.isFinite(limitUsd) || limitUsd < 0) {
    const localSpent = Number.isFinite(memorySpendByKey.get(key)?.spent) ? memorySpendByKey.get(key).spent : 0;
    return {
      allowed: false,
      reservedUsd: 0,
      spent: localSpent,
      limitUsd: 0,
      remainingUsd: 0,
      day,
      reason: 'budget_exceeded',
      degraded: false,
      storeError: null,
    };
  }

  const store = getBlobsStore(lambdaEvent);

  return withKeyLock(key, async () => {
    const local = memorySpendByKey.get(key);
    const localSpent = Number.isFinite(local?.spent) ? local.spent : 0;

    const evaluate = (baseSpent) => {
      const safeBase = Math.max(0, roundMicro(baseSpent));
      const next = roundMicro(safeBase + costUsd);
      if (next > normalizedLimit) {
        return {
          allowed: false,
          write: false,
          nextSpent: safeBase,
          reservedUsd: 0,
          reason: 'budget_exceeded',
        };
      }
      return {
        allowed: true,
        write: costUsd > 0,
        nextSpent: next,
        reservedUsd: roundMicro(costUsd),
        reason: null,
      };
    };

    if (store) {
      const cas = await mutateBlobJson({
        store,
        key,
        compute: (remote, { exists }) => {
          const base = exists && Number.isFinite(remote?.spent) ? remote.spent : localSpent;
          const decision = evaluate(base);
          if (!decision.write) {
            return { write: false, nextValue: null, result: decision };
          }
          return {
            write: true,
            nextValue: { day, spent: decision.nextSpent, updatedAt: new Date().toISOString() },
            result: decision,
          };
        },
      });
      if (cas.status === 'ok') {
        const decision = cas.result;
        memorySpendByKey.set(key, { day, spent: decision.nextSpent });
        return {
          allowed: decision.allowed,
          reservedUsd: decision.reservedUsd,
          spent: decision.nextSpent,
          limitUsd: normalizedLimit,
          remainingUsd: roundMicro(Math.max(0, normalizedLimit - decision.nextSpent)),
          day,
          reason: decision.reason,
          degraded: false,
          storeError: null,
        };
      }
      if (cas.status === 'error') {
        if (policy === STORE_FAILURE_POLICIES.THROW) {
          throw new GuardStoreError(cas.errorCode, {
            operation: 'reserveDailySpend',
            key,
            cause: cas.cause,
          });
        }
        if (policy === STORE_FAILURE_POLICIES.FAIL_CLOSED) {
          return {
            allowed: false,
            reservedUsd: 0,
            spent: localSpent,
            limitUsd: normalizedLimit,
            remainingUsd: 0,
            day,
            reason: 'store_error',
            degraded: true,
            storeError: cas.errorCode,
          };
        }
        const decision = evaluate(localSpent);
        if (decision.allowed && decision.write) {
          memorySpendByKey.set(key, { day, spent: decision.nextSpent });
        }
        return {
          allowed: decision.allowed,
          reservedUsd: decision.reservedUsd,
          spent: decision.nextSpent,
          limitUsd: normalizedLimit,
          remainingUsd: roundMicro(Math.max(0, normalizedLimit - decision.nextSpent)),
          day,
          reason: decision.reason,
          degraded: true,
          storeError: cas.errorCode,
        };
      }
    }

    const decision = evaluate(localSpent);
    if (decision.allowed && decision.write) {
      memorySpendByKey.set(key, { day, spent: decision.nextSpent });
    }
    return {
      allowed: decision.allowed,
      reservedUsd: decision.reservedUsd,
      spent: decision.nextSpent,
      limitUsd: normalizedLimit,
      remainingUsd: roundMicro(Math.max(0, normalizedLimit - decision.nextSpent)),
      day,
      reason: decision.reason,
      degraded: false,
      storeError: null,
    };
  });
}

async function incrementDailyTelemetry({ day = dayKey(), counters = {}, lambdaEvent = null, onStoreError }) {
  const policy = resolveStoreFailurePolicy(onStoreError);
  const key = `telemetry:${day}`;
  const store = getBlobsStore(lambdaEvent);
  const deltas = [];
  for (const [metric, delta] of Object.entries(counters || {})) {
    if (typeof metric !== 'string' || !Number.isFinite(delta) || delta === 0) continue;
    deltas.push([metric, delta]);
  }

  const applyDeltas = (baseRecord) => {
    const merged = { ...(baseRecord?.counters || {}) };
    for (const [metric, delta] of deltas) {
      const prev = Number.isFinite(merged[metric]) ? merged[metric] : 0;
      merged[metric] = roundMicro(prev + delta);
    }
    return { day, counters: merged, updatedAt: new Date().toISOString() };
  };

  return withKeyLock(key, async () => {
    const local = memoryTelemetryByDay.get(key) || { day, counters: {} };

    if (store) {
      const cas = await mutateBlobJson({
        store,
        key,
        compute: (remote, { exists }) => {
          const base = exists && remote ? remote : local;
          if (!deltas.length) {
            return {
              write: false,
              nextValue: null,
              result: {
                day,
                counters: { ...(base.counters || {}) },
                updatedAt: base.updatedAt || new Date().toISOString(),
              },
            };
          }
          const record = applyDeltas(base);
          return { write: true, nextValue: record, result: record };
        },
      });
      if (cas.status === 'ok') {
        memoryTelemetryByDay.set(key, cas.result);
        return cas.result;
      }
      if (cas.status === 'error') {
        if (policy === STORE_FAILURE_POLICIES.THROW || policy === STORE_FAILURE_POLICIES.FAIL_CLOSED) {
          throw new GuardStoreError(cas.errorCode, {
            operation: 'incrementDailyTelemetry',
            key,
            cause: cas.cause,
          });
        }
        const record = deltas.length
          ? applyDeltas(local)
          : { day, counters: { ...(local.counters || {}) }, updatedAt: local.updatedAt || new Date().toISOString() };
        memoryTelemetryByDay.set(key, record);
        return record;
      }
    }

    const record = deltas.length
      ? applyDeltas(local)
      : { day, counters: { ...(local.counters || {}) }, updatedAt: local.updatedAt || new Date().toISOString() };
    memoryTelemetryByDay.set(key, record);
    return record;
  });
}

async function readDailyTelemetry({ day = dayKey(), lambdaEvent = null, onStoreError }) {
  const policy = resolveStoreFailurePolicy(onStoreError);
  const key = `telemetry:${day}`;
  const store = getBlobsStore(lambdaEvent);

  const record = await withKeyLock(key, async () => {
    const local = memoryTelemetryByDay.get(key) || { day, counters: {} };
    if (!store) return local;
    const read = await readBlobRecord(store, key);
    if (read.status === 'error') {
      if (policy === STORE_FAILURE_POLICIES.THROW || policy === STORE_FAILURE_POLICIES.FAIL_CLOSED) {
        throw new GuardStoreError(read.errorCode, {
          operation: 'readDailyTelemetry',
          key,
          cause: read.cause,
        });
      }
      return local;
    }
    if (read.exists && read.data) {
      memoryTelemetryByDay.set(key, read.data);
      return read.data;
    }
    return local;
  });

  const [llmSpent, ttsSpent, asrSpent] = await Promise.all([
    getDailySpend({ scope: 'llm', day, lambdaEvent, onStoreError }),
    getDailySpend({ scope: 'tts', day, lambdaEvent, onStoreError }),
    getDailySpend({ scope: 'asr', day, lambdaEvent, onStoreError }),
  ]);
  return {
    day,
    counters: record.counters || {},
    spendUSD: {
      llm: llmSpent,
      tts: ttsSpent,
      asr: asrSpent,
      total: roundMicro(llmSpent + ttsSpent + asrSpent),
    },
    updatedAt: record.updatedAt || null,
  };
}

function resetGuardMemory() {
  memoryRateBuckets.clear();
  memorySpendByKey.clear();
  memoryTelemetryByDay.clear();
  keyOperationQueues.clear();
}

function setBlobsStoreForTest(store) {
  injectedBlobsStore = store;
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
  incrementDailyTelemetry,
  readDailyTelemetry,
  resetGuardMemory,
  setBlobsStoreForTest,
};
