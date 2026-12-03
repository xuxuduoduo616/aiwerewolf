'use strict';

// Shared server-only security, rate-limit, budget, and anonymous daily telemetry
// state backed by Netlify Blobs with safe in-memory fallback (local dev, tests,
// or transient Blobs unavailability never interrupt gameplay).

const crypto = require('node:crypto');

const STORE_NAME = 'aiwerewolf-guards';
const SESSION_TOKEN_TTL_SECONDS = 2 * 60 * 60; // 2 hours
const BLOBS_TIMEOUT_MS = 1500;
const MAX_MEMORY_RATE_KEYS = 2000;

const memoryRateBuckets = new Map();
const memorySpendByKey = new Map();
const memoryTelemetryByDay = new Map();

let blobsModuleCache;
let injectedBlobsStore = null;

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

async function readBlobJson(store, key) {
  if (!store) return null;
  try {
    const raw = await withTimeout(store.get(key, { type: 'json' }), BLOBS_TIMEOUT_MS);
    return raw && typeof raw === 'object' ? raw : null;
  } catch {
    return null;
  }
}

async function writeBlobJson(store, key, value) {
  if (!store) return false;
  try {
    await withTimeout(store.setJSON(key, value), BLOBS_TIMEOUT_MS);
    return true;
  } catch {
    return false;
  }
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

async function checkRateLimit({ scope, identifier, limit, windowMs, nowMs = Date.now(), lambdaEvent = null }) {
  evictExpiredMemoryBuckets(nowMs);
  const hashed = hashIdentifier(identifier);
  const memKey = `${scope}:${hashed}`;
  const blobKey = `rl:${scope}:${hashed}`;
  const store = getBlobsStore(lambdaEvent);

  let bucket = store ? await readBlobJson(store, blobKey) : null;
  if (!bucket) bucket = memoryRateBuckets.get(memKey) || null;
  if (!bucket || !Number.isFinite(bucket.resetAt) || nowMs >= bucket.resetAt) {
    bucket = { count: 0, resetAt: nowMs + windowMs };
  }
  bucket.count += 1;
  memoryRateBuckets.set(memKey, { ...bucket });
  if (store) {
    await writeBlobJson(store, blobKey, bucket);
  }
  return {
    allowed: bucket.count <= limit,
    count: bucket.count,
    remaining: Math.max(0, limit - bucket.count),
    resetAt: bucket.resetAt,
  };
}

async function getDailySpend({ scope, day = dayKey(), lambdaEvent = null }) {
  const key = `budget:${scope}:${day}`;
  const store = getBlobsStore(lambdaEvent);
  const remote = store ? await readBlobJson(store, key) : null;
  const local = memorySpendByKey.get(key);
  const spent = Math.max(
    Number.isFinite(remote?.spent) ? remote.spent : 0,
    Number.isFinite(local?.spent) ? local.spent : 0,
  );
  memorySpendByKey.set(key, { day, spent });
  return spent;
}

async function adjustDailySpend({ scope, deltaUsd, day = dayKey(), lambdaEvent = null }) {
  if (!Number.isFinite(deltaUsd) || deltaUsd === 0) {
    return getDailySpend({ scope, day, lambdaEvent });
  }
  const key = `budget:${scope}:${day}`;
  const store = getBlobsStore(lambdaEvent);
  const current = await getDailySpend({ scope, day, lambdaEvent });
  const next = Math.max(0, Math.round((current + deltaUsd) * 1e6) / 1e6);
  memorySpendByKey.set(key, { day, spent: next });
  if (store) {
    await writeBlobJson(store, key, { day, spent: next, updatedAt: new Date().toISOString() });
  }
  return next;
}

async function incrementDailyTelemetry({ day = dayKey(), counters = {}, lambdaEvent = null }) {
  const key = `telemetry:${day}`;
  const store = getBlobsStore(lambdaEvent);
  const remote = store ? await readBlobJson(store, key) : null;
  const local = memoryTelemetryByDay.get(key);
  const base = { ...(remote || local || { day, counters: {} }) };
  const merged = { ...(base.counters || {}) };
  for (const [metric, delta] of Object.entries(counters)) {
    if (typeof metric !== 'string' || !Number.isFinite(delta) || delta === 0) continue;
    const prev = Number.isFinite(merged[metric]) ? merged[metric] : 0;
    merged[metric] = Math.round((prev + delta) * 1e6) / 1e6;
  }
  const record = { day, counters: merged, updatedAt: new Date().toISOString() };
  memoryTelemetryByDay.set(key, record);
  if (store) {
    await writeBlobJson(store, key, record);
  }
  return record;
}

async function readDailyTelemetry({ day = dayKey(), lambdaEvent = null }) {
  const key = `telemetry:${day}`;
  const store = getBlobsStore(lambdaEvent);
  const remote = store ? await readBlobJson(store, key) : null;
  const local = memoryTelemetryByDay.get(key);
  const record = remote || local || { day, counters: {} };
  const [llmSpent, ttsSpent, asrSpent] = await Promise.all([
    getDailySpend({ scope: 'llm', day, lambdaEvent }),
    getDailySpend({ scope: 'tts', day, lambdaEvent }),
    getDailySpend({ scope: 'asr', day, lambdaEvent }),
  ]);
  return {
    day,
    counters: record.counters || {},
    spendUSD: {
      llm: llmSpent,
      tts: ttsSpent,
      asr: asrSpent,
      total: Math.round((llmSpent + ttsSpent + asrSpent) * 1e6) / 1e6,
    },
    updatedAt: record.updatedAt || null,
  };
}

function resetGuardMemory() {
  memoryRateBuckets.clear();
  memorySpendByKey.clear();
  memoryTelemetryByDay.clear();
}

function setBlobsStoreForTest(store) {
  injectedBlobsStore = store;
}

module.exports = {
  SESSION_TOKEN_TTL_SECONDS,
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
  incrementDailyTelemetry,
  readDailyTelemetry,
  resetGuardMemory,
  setBlobsStoreForTest,
};
