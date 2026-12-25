import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const GUARD_STORE_PATH = require.resolve('../functions/_shared/guardStore.cjs');
const guardStore = require('../functions/_shared/guardStore.cjs');
const netlifyBlobs = require('@netlify/blobs');

function loadIsolatedGuardStore() {
  const saved = require.cache[GUARD_STORE_PATH];
  delete require.cache[GUARD_STORE_PATH];
  const isolated = require(GUARD_STORE_PATH);
  if (saved) {
    require.cache[GUARD_STORE_PATH] = saved;
  } else {
    delete require.cache[GUARD_STORE_PATH];
  }
  return isolated;
}

/**
 * In-memory Blobs backend implementing @netlify/blobs CAS semantics:
 * - `getWithMetadata(key, { type: 'json' })` -> `{ data, etag, metadata }` or `null`
 * - `set(key, rawString, { onlyIfNew | onlyIfMatch })` -> `{ modified, etag }`
 * - `setJSON(key, value, { onlyIfNew | onlyIfMatch })` -> `{ modified, etag }`
 *
 * Optional `readBarrierCount` forces the first N concurrent reads to complete
 * together before any write proceeds, deterministically triggering real CAS
 * conflicts across independent guardStore instances.
 */
function createCasBlobsMock({ delayMs = 2, readBarrierCount = 0, useSetOnly = false, setJsonOnly = false } = {}) {
  const entries = new Map();
  let version = 0;
  let conflicts = 0;
  let writes = 0;
  let reads = 0;
  let barrierWaiters = [];
  let barrierReleased = false;

  const delay = () => (delayMs > 0 ? new Promise(r => setTimeout(r, delayMs)) : Promise.resolve());

  const waitBarrierIfNeeded = async () => {
    if (readBarrierCount <= 0 || barrierReleased) return;
    if (barrierWaiters.length + 1 >= readBarrierCount) {
      barrierReleased = true;
      const waiters = barrierWaiters;
      barrierWaiters = [];
      waiters.forEach(resolve => resolve());
      return;
    }
    await new Promise(resolve => { barrierWaiters.push(resolve); });
  };

  const applyWrite = async (key, serialized, options = {}) => {
    await delay();
    const existing = entries.get(key);
    if (options.onlyIfNew) {
      if (existing) {
        conflicts += 1;
        return { modified: false };
      }
    } else if (options.onlyIfMatch) {
      if (!existing || existing.etag !== options.onlyIfMatch) {
        conflicts += 1;
        return { modified: false };
      }
    }
    version += 1;
    const etag = `etag-${version}`;
    entries.set(key, { raw: serialized, etag });
    writes += 1;
    return { modified: true, etag };
  };

  const store = {
    async getWithMetadata(key) {
      reads += 1;
      await delay();
      await waitBarrierIfNeeded();
      const entry = entries.get(key);
      if (!entry) return null;
      return {
        data: JSON.parse(entry.raw),
        etag: entry.etag,
        metadata: {},
      };
    },
    async get(key) {
      reads += 1;
      await delay();
      const entry = entries.get(key);
      return entry ? JSON.parse(entry.raw) : null;
    },
  };

  if (!setJsonOnly) {
    store.set = async (key, data, options = {}) => applyWrite(key, String(data), options);
  }
  if (!useSetOnly) {
    store.setJSON = async (key, value, options = {}) => applyWrite(key, JSON.stringify(value), options);
  }

  return {
    store,
    entries,
    stats: () => ({ reads, writes, conflicts }),
    readRaw: (key) => (entries.has(key) ? JSON.parse(entries.get(key).raw) : null),
    resetBarrier: (count) => {
      readBarrierCount = count;
      barrierReleased = false;
      barrierWaiters = [];
    },
  };
}

describe('guardStore atomic accounting, CAS retries, and failure policy', () => {
  const DAY = '2026-12-06';

  beforeEach(() => {
    guardStore.resetGuardMemory();
    guardStore.setBlobsStoreForTest(null);
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    guardStore.setGuardMemoryStoreForTest?.(false);
    guardStore.setBlobsStoreForTest(null);
    guardStore.resetGuardMemory();
    vi.unstubAllEnvs();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('requires a shared store under strict policy unless the test explicitly injects memory', async () => {
    const params = { scope: 'llm', day: DAY, costUsd: 0.01, limitUsd: 1 };
    await expect(guardStore.reserveDailySpend({ ...params, onStoreError: 'fail-closed' })).resolves.toMatchObject({
      allowed: false, reservationId: null, degraded: true, storeError: 'blobs-unavailable',
    });
    await expect(guardStore.reserveDailySpend({ ...params, onStoreError: 'throw' })).rejects.toMatchObject({
      name: 'GuardStoreError', code: 'blobs-unavailable',
    });
    guardStore.setGuardMemoryStoreForTest();
    await expect(guardStore.reserveDailySpend({ ...params, onStoreError: 'fail-closed' })).resolves.toMatchObject({
      allowed: true, storage: 'memory', spent: 0.01,
    });
  });

  it('treats an actual SDK conditional HTTP 403 as a write failure and does not retry it as a conflict', async () => {
    const mockFetch = vi.fn(async (_url, options) => {
      if (String(options.method).toUpperCase() === 'GET') {
        return Response.json({ day: DAY, spent: 0.01 }, { headers: { etag: '"version-1"' } });
      }
      expect(new Headers(options.headers).get('if-match')).toBe('"version-1"');
      return new Response(null, { status: 403 });
    });
    guardStore.setBlobsStoreForTest(netlifyBlobs.getStore({
      name: 'aiwerewolf-guards', siteID: 'fixture', token: 'synthetic-fixture',
      edgeURL: 'https://cached.audit.invalid', uncachedEdgeURL: 'https://strong.audit.invalid', fetch: mockFetch,
    }));
    await expect(guardStore.reserveDailySpend({
      scope: 'llm', day: DAY, costUsd: 0.01, limitUsd: 1, onStoreError: 'fail-closed',
    })).resolves.toMatchObject({ allowed: false, reservationId: null, storeError: 'blobs-write-error' });
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(await guardStore.getDailySpend({ scope: 'llm', day: DAY })).toBe(0.01);
  });

  it('never overwrites an existing budget record without an ETag', async () => {
    const set = vi.fn(async () => ({ modified: true }));
    guardStore.setBlobsStoreForTest({ getWithMetadata: async () => ({ data: { spent: 0.01 } }), set });
    await expect(guardStore.reserveDailySpend({
      scope: 'llm', day: DAY, costUsd: 0.01, limitUsd: 1, onStoreError: 'fail-closed',
    })).resolves.toMatchObject({ allowed: false, storeError: 'blobs-missing-etag' });
    expect(set).not.toHaveBeenCalled();
  });

  it('never applies a memory settlement to a restored shared ledger and makes shared settlement idempotent', async () => {
    const mock = createCasBlobsMock({ delayMs: 0 });
    guardStore.setGuardMemoryStoreForTest();
    const params = { scope: 'llm', day: DAY, limitUsd: 1, onStoreError: 'fail-closed' };
    const memory = await guardStore.reserveDailySpend({ ...params, costUsd: 0.02 });
    guardStore.setBlobsStoreForTest(mock.store);
    await guardStore.adjustDailySpend({ ...params, deltaUsd: 0.1 });
    const shared = await guardStore.reserveDailySpend({ ...params, costUsd: 0.02 });
    await guardStore.settleDailySpend({ ...params, reservationId: memory.reservationId, storage: memory.storage, actualCostUsd: 0.01 });
    expect(mock.readRaw(`budget:llm:${DAY}`).spent).toBe(0.12);
    const settle = { ...params, reservationId: shared.reservationId, storage: shared.storage, actualCostUsd: 0.01 };
    await expect(guardStore.settleDailySpend({ ...settle, day: '2026-12-07' })).resolves.toMatchObject({ settled: false });
    await Promise.all([guardStore.settleDailySpend(settle), guardStore.settleDailySpend(settle)]);
    expect(mock.readRaw(`budget:llm:${DAY}`).spent).toBe(0.11);
    expect(mock.readRaw('budget:llm:2026-12-07')).toBeNull();
  });

  it('evaluates the projected soft threshold atomically with concurrent reservations', async () => {
    const mock = createCasBlobsMock({ delayMs: 2, readBarrierCount: 2 });
    const a = loadIsolatedGuardStore();
    const b = loadIsolatedGuardStore();
    a.setBlobsStoreForTest(mock.store);
    b.setBlobsStoreForTest(mock.store);
    const params = { scope: 'llm', day: DAY, costUsd: 0.01, limitUsd: 1, softLimitUsd: 0.015, onStoreError: 'fail-closed' };
    const outcomes = await Promise.all([a.reserveDailySpend(params), b.reserveDailySpend(params)]);
    expect(outcomes.filter(r => r.allowed)).toHaveLength(1);
    expect(outcomes.filter(r => !r.allowed).map(r => r.reason)).toEqual(['soft_limit']);
    expect(mock.readRaw(`budget:llm:${DAY}`).spent).toBe(0.01);
  });

  describe('parallel overlapping adjustDailySpend', () => {
    it('rejects non-CAS stores under strict policy and serializes fallback accounting safely', async () => {
      const backing = new Map();
      guardStore.setBlobsStoreForTest({
        get: async (key) => {
          await new Promise(r => setTimeout(r, 4));
          return backing.has(key) ? structuredClone(backing.get(key)) : null;
        },
        setJSON: async (key, val) => {
          await new Promise(r => setTimeout(r, 4));
          backing.set(key, structuredClone(val));
        },
      });

      await expect(
        guardStore.adjustDailySpend({ scope: 'llm', deltaUsd: 0.01, day: DAY, onStoreError: 'throw' }),
      ).rejects.toMatchObject({ name: 'GuardStoreError', code: 'blobs-cas-unavailable' });

      // Under default fallback policy, overlapping in-process updates serialize cleanly in memory
      // without issuing unsafe unguarded writes to the non-CAS store.
      const results = await Promise.all([
        guardStore.adjustDailySpend({ scope: 'llm', deltaUsd: 0.01, day: DAY }),
        guardStore.adjustDailySpend({ scope: 'llm', deltaUsd: 0.01, day: DAY }),
      ]);

      expect(results.sort((a, b) => a - b)).toEqual([0.01, 0.02]);
      expect(backing.size).toBe(0);
    });

    it('recovers from CAS conflicts across independent instances on initial creation (onlyIfNew)', async () => {
      const mock = createCasBlobsMock({ delayMs: 2, readBarrierCount: 2 });
      const instanceA = loadIsolatedGuardStore();
      const instanceB = loadIsolatedGuardStore();
      instanceA.setBlobsStoreForTest(mock.store);
      instanceB.setBlobsStoreForTest(mock.store);

      const results = await Promise.all([
        instanceA.adjustDailySpend({ scope: 'llm', deltaUsd: 0.01, day: DAY }),
        instanceB.adjustDailySpend({ scope: 'llm', deltaUsd: 0.01, day: DAY }),
      ]);

      expect(results.sort((a, b) => a - b)).toEqual([0.01, 0.02]);
      expect(mock.stats().conflicts).toBeGreaterThanOrEqual(1);
      expect(mock.readRaw(`budget:llm:${DAY}`).spent).toBe(0.02);
      expect(await instanceA.getDailySpend({ scope: 'llm', day: DAY })).toBe(0.02);
      expect(await instanceB.getDailySpend({ scope: 'llm', day: DAY })).toBe(0.02);
    });

    it('recovers from CAS conflicts across independent instances on updates (onlyIfMatch) and rejects setJSON-only mocks', async () => {
      const setJsonOnlyMock = createCasBlobsMock({ delayMs: 0, setJsonOnly: true });
      guardStore.setBlobsStoreForTest(setJsonOnlyMock.store);
      await expect(
        guardStore.adjustDailySpend({ scope: 'llm', deltaUsd: 0.01, day: DAY, onStoreError: 'throw' }),
      ).rejects.toMatchObject({ name: 'GuardStoreError', code: 'blobs-cas-unavailable' });
      guardStore.setBlobsStoreForTest(null);

      const mock = createCasBlobsMock({ delayMs: 2 });
      const instanceA = loadIsolatedGuardStore();
      const instanceB = loadIsolatedGuardStore();
      instanceA.setBlobsStoreForTest(mock.store);
      instanceB.setBlobsStoreForTest(mock.store);

      await instanceA.adjustDailySpend({ scope: 'llm', deltaUsd: 0.05, day: DAY });
      mock.resetBarrier(2);

      await Promise.all([
        instanceA.adjustDailySpend({ scope: 'llm', deltaUsd: 0.01, day: DAY }),
        instanceB.adjustDailySpend({ scope: 'llm', deltaUsd: 0.01, day: DAY }),
      ]);

      expect(mock.stats().conflicts).toBeGreaterThanOrEqual(1);
      expect(mock.readRaw(`budget:llm:${DAY}`).spent).toBe(0.07);

      // Negative settlement delta reduces shared spend accurately across instances.
      await instanceB.adjustDailySpend({ scope: 'llm', deltaUsd: -0.02, day: DAY });
      expect(await instanceA.getDailySpend({ scope: 'llm', day: DAY })).toBe(0.05);
    });
  });

  describe('real @netlify/blobs Store wire-level CAS integration', () => {
    it('sends If-None-Match / If-Match headers and retries HTTP 412 with real @netlify/blobs Store', async () => {
      const serverEntries = new Map();
      let serverVersion = 0;
      const observedConditions = [];
      let preconditionFailures = 0;
      let getCount = 0;
      let barrierWaiters = [];
      let barrierDone = false;

      const mockFetch = async (url, options = {}) => {
        const method = String(options.method || 'GET').toUpperCase();
        const headers = Object.fromEntries(
          Object.entries(options.headers || {}).map(([k, v]) => [k.toLowerCase(), v]),
        );
        const key = new URL(url).pathname;

        if (method === 'GET') {
          getCount += 1;
          // Hold the first two GETs so both instances read the same version.
          if (!barrierDone) {
            if (barrierWaiters.length + 1 >= 2) {
              barrierDone = true;
              const waiters = barrierWaiters;
              barrierWaiters = [];
              waiters.forEach(r => r());
            } else {
              await new Promise(r => { barrierWaiters.push(r); });
            }
          }
          const entry = serverEntries.get(key);
          if (!entry) return new Response(null, { status: 404 });
          return new Response(entry.body, {
            status: 200,
            headers: { etag: entry.etag, 'content-type': 'application/json' },
          });
        }

        if (method === 'PUT') {
          observedConditions.push({
            ifMatch: headers['if-match'] || null,
            ifNoneMatch: headers['if-none-match'] || null,
          });
          const existing = serverEntries.get(key);
          if (headers['if-none-match'] === '*' && existing) {
            preconditionFailures += 1;
            return new Response(null, { status: 412 });
          }
          if (headers['if-match'] && (!existing || existing.etag !== headers['if-match'])) {
            preconditionFailures += 1;
            return new Response(null, { status: 412 });
          }
          serverVersion += 1;
          const etag = `"v${serverVersion}"`;
          serverEntries.set(key, { body: String(options.body), etag });
          return new Response(null, { status: 200, headers: { etag } });
        }

        return new Response(null, { status: 405 });
      };

      const realStore = netlifyBlobs.getStore({
        name: 'aiwerewolf-guards',
        siteID: 'test-site',
        token: 'test-token',
        edgeURL: 'https://blobs.test',
        uncachedEdgeURL: 'https://uncached.blobs.test',
        fetch: mockFetch,
      });

      const instanceA = loadIsolatedGuardStore();
      const instanceB = loadIsolatedGuardStore();
      instanceA.setBlobsStoreForTest(realStore);
      instanceB.setBlobsStoreForTest(realStore);

      await Promise.all([
        instanceA.adjustDailySpend({ scope: 'llm', deltaUsd: 0.01, day: DAY }),
        instanceB.adjustDailySpend({ scope: 'llm', deltaUsd: 0.01, day: DAY }),
      ]);

      expect(getCount).toBeGreaterThanOrEqual(3);
      expect(preconditionFailures).toBeGreaterThanOrEqual(1);
      expect(observedConditions.some(c => c.ifNoneMatch === '*')).toBe(true);
      expect(observedConditions.some(c => c.ifMatch === '"v1"')).toBe(true);
      expect(await instanceA.getDailySpend({ scope: 'llm', day: DAY })).toBe(0.02);
    });

    it('falls back gracefully when BlobsConsistencyError is thrown on strong reads (Lambda v1)', async () => {
      const backing = new Map();
      const consistencyError = new Error('strong consistency unavailable');
      consistencyError.name = 'BlobsConsistencyError';

      guardStore.setBlobsStoreForTest({
        getWithMetadata: async (key, opts) => {
          if (opts?.consistency === 'strong') throw consistencyError;
          const entry = backing.get(key);
          return entry ? { data: JSON.parse(entry.raw), etag: entry.etag, metadata: {} } : null;
        },
        set: async (key, data) => {
          const etag = `e-${backing.size + 1}`;
          backing.set(key, { raw: String(data), etag });
          return { modified: true, etag };
        },
      });

      const spent = await guardStore.adjustDailySpend({ scope: 'asr', deltaUsd: 0.005, day: DAY });
      expect(spent).toBe(0.005);
      expect(await guardStore.getDailySpend({ scope: 'asr', day: DAY })).toBe(0.005);
    });
  });

  describe('parallel overlapping checkRateLimit and incrementDailyTelemetry', () => {
    it('enforces exact rate-limit counts under concurrent requests across independent instances', async () => {
      const mock = createCasBlobsMock({ delayMs: 2, readBarrierCount: 2 });
      const instanceA = loadIsolatedGuardStore();
      const instanceB = loadIsolatedGuardStore();
      instanceA.setBlobsStoreForTest(mock.store);
      instanceB.setBlobsStoreForTest(mock.store);

      const now = 1_700_000_000_000;
      const calls = [
        instanceA.checkRateLimit({ scope: 'llm-rpm', identifier: '198.51.100.9', limit: 3, windowMs: 60_000, nowMs: now }),
        instanceB.checkRateLimit({ scope: 'llm-rpm', identifier: '198.51.100.9', limit: 3, windowMs: 60_000, nowMs: now }),
        instanceA.checkRateLimit({ scope: 'llm-rpm', identifier: '198.51.100.9', limit: 3, windowMs: 60_000, nowMs: now }),
        instanceB.checkRateLimit({ scope: 'llm-rpm', identifier: '198.51.100.9', limit: 3, windowMs: 60_000, nowMs: now }),
        instanceA.checkRateLimit({ scope: 'llm-rpm', identifier: '198.51.100.9', limit: 3, windowMs: 60_000, nowMs: now }),
        instanceB.checkRateLimit({ scope: 'llm-rpm', identifier: '198.51.100.9', limit: 3, windowMs: 60_000, nowMs: now }),
      ];

      const results = await Promise.all(calls);
      const allowedCount = results.filter(r => r.allowed).length;
      const deniedCount = results.filter(r => !r.allowed).length;
      const counts = results.map(r => r.count).sort((a, b) => a - b);

      expect(allowedCount).toBe(3);
      expect(deniedCount).toBe(3);
      expect(counts).toEqual([1, 2, 3, 4, 5, 6]);
      expect(mock.stats().conflicts).toBeGreaterThanOrEqual(1);
    });

    it('preserves all concurrent incrementDailyTelemetry updates across independent instances', async () => {
      const mock = createCasBlobsMock({ delayMs: 2, readBarrierCount: 2 });
      const instanceA = loadIsolatedGuardStore();
      const instanceB = loadIsolatedGuardStore();
      instanceA.setBlobsStoreForTest(mock.store);
      instanceB.setBlobsStoreForTest(mock.store);

      await Promise.all([
        instanceA.incrementDailyTelemetry({ day: DAY, counters: { llm_calls: 1, llm_success: 1 } }),
        instanceB.incrementDailyTelemetry({ day: DAY, counters: { llm_calls: 1, llm_fallbacks: 1 } }),
        instanceA.incrementDailyTelemetry({ day: DAY, counters: { llm_calls: 1, llm_success: 1 } }),
        instanceB.incrementDailyTelemetry({ day: DAY, counters: { llm_calls: 1, llm_soft_downgrades: 1 } }),
      ]);

      const summary = await instanceA.readDailyTelemetry({ day: DAY });
      expect(summary.counters).toEqual({
        llm_calls: 4,
        llm_success: 2,
        llm_fallbacks: 1,
        llm_soft_downgrades: 1,
      });
      expect(mock.stats().conflicts).toBeGreaterThanOrEqual(1);
    });
  });

  describe('atomic reserveDailySpend', () => {
    it('enforces daily budget atomically under concurrent requests across independent instances', async () => {
      const mock = createCasBlobsMock({ delayMs: 2, readBarrierCount: 2 });
      const instanceA = loadIsolatedGuardStore();
      const instanceB = loadIsolatedGuardStore();
      instanceA.setBlobsStoreForTest(mock.store);
      instanceB.setBlobsStoreForTest(mock.store);

      const reservations = await Promise.all([
        instanceA.reserveDailySpend({ scope: 'llm', costUsd: 0.01, limitUsd: 0.03, ceilingUsd: 0.05, day: DAY }),
        instanceB.reserveDailySpend({ scope: 'llm', costUsd: 0.01, limitUsd: 0.03, ceilingUsd: 0.05, day: DAY }),
        instanceA.reserveDailySpend({ scope: 'llm', costUsd: 0.01, limitUsd: 0.03, ceilingUsd: 0.05, day: DAY }),
        instanceB.reserveDailySpend({ scope: 'llm', costUsd: 0.01, limitUsd: 0.03, ceilingUsd: 0.05, day: DAY }),
        instanceA.reserveDailySpend({ scope: 'llm', costUsd: 0.01, limitUsd: 0.03, ceilingUsd: 0.05, day: DAY }),
        instanceB.reserveDailySpend({ scope: 'llm', costUsd: 0.01, limitUsd: 0.03, ceilingUsd: 0.05, day: DAY }),
      ]);

      const allowed = reservations.filter(r => r.allowed);
      const denied = reservations.filter(r => !r.allowed);

      expect(allowed).toHaveLength(3);
      expect(denied).toHaveLength(3);
      expect(denied.every(r => r.reason === 'budget_exceeded' && r.reservedUsd === 0)).toBe(true);
      expect(mock.readRaw(`budget:llm:${DAY}`).spent).toBe(0.03);
      // Only the 3 allowed reservations wrote to Blobs.
      expect(mock.stats().writes).toBe(3);
      expect(mock.stats().conflicts).toBeGreaterThanOrEqual(1);
    });

    it('rejects per-call ceiling violations and invalid costs without touching Blobs', async () => {
      const mock = createCasBlobsMock({ delayMs: 0 });
      guardStore.setBlobsStoreForTest(mock.store);

      const overCeiling = await guardStore.reserveDailySpend({
        scope: 'llm',
        costUsd: 0.06,
        limitUsd: 2.0,
        ceilingUsd: 0.05,
        day: DAY,
      });
      expect(overCeiling.allowed).toBe(false);
      expect(overCeiling.reason).toBe('cost_ceiling_exceeded');
      expect(overCeiling.reservedUsd).toBe(0);

      const invalid = await guardStore.reserveDailySpend({
        scope: 'llm',
        costUsd: -0.01,
        limitUsd: 2.0,
        ceilingUsd: 0.05,
        day: DAY,
      });
      expect(invalid.allowed).toBe(false);
      expect(invalid.reason).toBe('invalid_cost');

      expect(mock.stats().reads).toBe(0);
      expect(mock.stats().writes).toBe(0);
    });

    it('frees unused reserved budget after negative settlement adjustment', async () => {
      const mock = createCasBlobsMock({ delayMs: 0 });
      guardStore.setBlobsStoreForTest(mock.store);

      const first = await guardStore.reserveDailySpend({
        scope: 'llm',
        costUsd: 0.03,
        limitUsd: 0.03,
        day: DAY,
      });
      expect(first.allowed).toBe(true);
      expect(first.remainingUsd).toBe(0);

      // Settle actual usage at $0.01 (refund $0.02).
      const afterSettle = await guardStore.adjustDailySpend({
        scope: 'llm',
        deltaUsd: -0.02,
        day: DAY,
      });
      expect(afterSettle).toBe(0.01);

      // Another $0.02 reservation now fits cleanly within $0.03 (no float drift bug).
      const second = await guardStore.reserveDailySpend({
        scope: 'llm',
        costUsd: 0.02,
        limitUsd: 0.03,
        day: DAY,
      });
      expect(second.allowed).toBe(true);
      expect(second.spent).toBe(0.03);
      expect(second.remainingUsd).toBe(0);
    });
  });

  describe('explicit store failure policy (fallback / fail-closed / throw)', () => {
    const failingReadStore = {
      getWithMetadata: async () => { throw new Error('network down'); },
      set: async () => { throw new Error('network down'); },
    };

    const failingWriteStore = {
      getWithMetadata: async () => null,
      set: async () => { throw new Error('disk full'); },
    };

    const alwaysConflictStore = {
      getWithMetadata: async () => ({ data: { day: DAY, spent: 0.01 }, etag: 'stale', metadata: {} }),
      set: async () => ({ modified: false }),
    };

    it('defaults to fallback without corrupting in-memory state when Blobs reads or writes throw', async () => {
      // Seed memory with known spend first (no store).
      await guardStore.adjustDailySpend({ scope: 'llm', deltaUsd: 0.02, day: DAY });

      guardStore.setBlobsStoreForTest(failingReadStore);
      expect(await guardStore.getDailySpend({ scope: 'llm', day: DAY })).toBe(0.02);

      const res = await guardStore.reserveDailySpend({
        scope: 'llm',
        costUsd: 0.01,
        limitUsd: 0.03,
        day: DAY,
      });
      expect(res.allowed).toBe(true);
      expect(res.spent).toBe(0.03);
      expect(res.degraded).toBe(true);
      expect(res.storeError).toBe('blobs-read-error');

      // Budget still enforced in-memory on fallback.
      const over = await guardStore.reserveDailySpend({
        scope: 'llm',
        costUsd: 0.01,
        limitUsd: 0.03,
        day: DAY,
      });
      expect(over.allowed).toBe(false);
      expect(over.reason).toBe('budget_exceeded');
      expect(over.degraded).toBe(true);

      // Rate limit falls back cleanly with degraded metadata.
      const rl = await guardStore.checkRateLimit({
        scope: 'llm-rpm',
        identifier: '198.51.100.1',
        limit: 2,
        windowMs: 60_000,
      });
      expect(rl.allowed).toBe(true);
      expect(rl.count).toBe(1);
      expect(rl.degraded).toBe(true);
      expect(rl.storeError).toBe('blobs-read-error');
    });

    it('denies admission and preserves local state under fail-closed policy', async () => {
      await guardStore.adjustDailySpend({ scope: 'llm', deltaUsd: 0.01, day: DAY });
      guardStore.setBlobsStoreForTest(failingWriteStore);

      const reserve = await guardStore.reserveDailySpend({
        scope: 'llm',
        costUsd: 0.01,
        limitUsd: 1.0,
        day: DAY,
        onStoreError: guardStore.STORE_FAILURE_POLICIES.FAIL_CLOSED,
      });
      expect(reserve.allowed).toBe(false);
      expect(reserve.reservedUsd).toBe(0);
      expect(reserve.reason).toBe('store_error');
      expect(reserve.degraded).toBe(true);
      expect(reserve.storeError).toBe('blobs-write-error');

      const rl = await guardStore.checkRateLimit({
        scope: 'llm-rpm',
        identifier: '198.51.100.2',
        limit: 5,
        windowMs: 60_000,
        onStoreError: guardStore.STORE_FAILURE_POLICIES.FAIL_CLOSED,
      });
      expect(rl.allowed).toBe(false);
      expect(rl.remaining).toBe(0);
      expect(rl.degraded).toBe(true);
      expect(rl.storeError).toBe('blobs-write-error');

      await expect(
        guardStore.adjustDailySpend({
          scope: 'llm',
          deltaUsd: 0.01,
          day: DAY,
          onStoreError: guardStore.STORE_FAILURE_POLICIES.FAIL_CLOSED,
        }),
      ).rejects.toMatchObject({
        name: 'GuardStoreError',
        code: 'blobs-write-error',
        operation: 'adjustDailySpend',
      });

      await expect(
        guardStore.incrementDailyTelemetry({
          day: DAY,
          counters: { llm_calls: 1 },
          onStoreError: guardStore.STORE_FAILURE_POLICIES.FAIL_CLOSED,
        }),
      ).rejects.toMatchObject({
        name: 'GuardStoreError',
        code: 'blobs-write-error',
        operation: 'incrementDailyTelemetry',
      });

      // Local in-memory state was NOT corrupted by the failed writes.
      guardStore.setBlobsStoreForTest(null);
      expect(await guardStore.getDailySpend({ scope: 'llm', day: DAY })).toBe(0.01);
      const cleanRl = await guardStore.checkRateLimit({
        scope: 'llm-rpm',
        identifier: '198.51.100.2',
        limit: 5,
        windowMs: 60_000,
      });
      expect(cleanRl.count).toBe(1);
    });

    it('handles CAS retry exhaustion and GUARD_STORE_FAILURE_POLICY env override', async () => {
      vi.stubEnv('GUARD_STORE_FAILURE_POLICY', 'throw');
      guardStore.setBlobsStoreForTest(alwaysConflictStore);

      await expect(
        guardStore.reserveDailySpend({
          scope: 'llm',
          costUsd: 0.01,
          limitUsd: 1.0,
          day: DAY,
        }),
      ).rejects.toMatchObject({
        name: 'GuardStoreError',
        code: 'blobs-cas-exhausted',
        operation: 'reserveDailySpend',
      });

      // Explicit per-call override supersedes env policy.
      const denied = await guardStore.reserveDailySpend({
        scope: 'llm',
        costUsd: 0.01,
        limitUsd: 1.0,
        day: DAY,
        onStoreError: guardStore.STORE_FAILURE_POLICIES.FAIL_CLOSED,
      });
      expect(denied.allowed).toBe(false);
      expect(denied.reason).toBe('store_error');
      expect(denied.storeError).toBe('blobs-cas-exhausted');
    });

    it('classifies hung Blobs calls as blobs-timeout', async () => {
      vi.useFakeTimers();
      guardStore.setBlobsStoreForTest({
        getWithMetadata: () => new Promise(() => {}),
        set: () => new Promise(() => {}),
      });

      const pending = guardStore.reserveDailySpend({
        scope: 'llm',
        costUsd: 0.01,
        limitUsd: 1.0,
        day: DAY,
        onStoreError: guardStore.STORE_FAILURE_POLICIES.FAIL_CLOSED,
      });

      await vi.advanceTimersByTimeAsync(1600);
      const result = await pending;
      expect(result.allowed).toBe(false);
      expect(result.reason).toBe('store_error');
      expect(result.storeError).toBe('blobs-timeout');
    });
  });
});

/** A real SDK store whose requests go to `fetch`, as on Netlify. */
const sdkStore = (fetch, name = 'aiwerewolf-tickets', overrides = {}) => netlifyBlobs.getStore({
  name, siteID: 'fixture', token: 'synthetic-fixture',
  edgeURL: 'https://cached.blobs.invalid', uncachedEdgeURL: 'https://strong.blobs.invalid', fetch, ...overrides,
});

describe('private key listing', () => {
  const list = (options = {}) => guardStore.listPrivateKeys({ storeName: 'aiwerewolf-tickets', prefix: 'ticket:', ...options });
  const pageOf = (count, from = 0) => Array.from({ length: count }, (_, index) => ({ key: `ticket:${from + index}`, etag: 'e' }));

  afterEach(() => {
    guardStore.setBlobsStoreForTest(null);
    vi.useRealTimers();
  });

  it('follows every cursor of the real SDK store, so nothing past the first 1,000 keys is lost', async () => {
    const requests = [];
    guardStore.setBlobsStoreForTest(sdkStore(async (url) => {
      const { searchParams } = new URL(url);
      requests.push([searchParams.get('prefix'), searchParams.get('cursor')]);
      const start = Number(searchParams.get('cursor') ?? 0);
      const blobs = pageOf(Math.min(1_000, 2_500 - start), start);
      return Response.json({ blobs, ...(start + 1_000 < 2_500 ? { next_cursor: String(start + 1_000) } : {}) });
    }));
    const keys = await list();
    expect(new Set(keys).size).toBe(2_500);
    expect(requests).toEqual([['ticket:', null], ['ticket:', '1000'], ['ticket:', '2000']]);
  });

  it('hands over each page as it arrives', async () => {
    guardStore.setBlobsStoreForTest({
      getWithMetadata: async () => null, set: async () => ({ modified: true }),
      async* list() { yield { blobs: pageOf(2) }; yield { blobs: pageOf(1, 2) }; throw new Error('offline'); },
    });
    const seen = [];
    await expect((async () => {
      for await (const keys of guardStore.listPrivateKeyPages({ storeName: 'aiwerewolf-tickets', prefix: 'ticket:' })) seen.push(keys);
    })()).rejects.toThrow('offline');
    expect(seen).toEqual([['ticket:0', 'ticket:1'], ['ticket:2']]);
    await expect(list()).rejects.toThrow('offline');
  });

  it('stops asking for pages once the deadline has passed or the caller has left', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: 0 });
    let pages = 0;
    guardStore.setBlobsStoreForTest({
      getWithMetadata: async () => null, set: async () => ({ modified: true }),
      async* list() { while (true) { pages += 1; vi.setSystemTime(pages * 1_000); yield { blobs: pageOf(1) }; } },
    });
    await expect(list({ deadlineMs: 2_500 })).rejects.toMatchObject({ name: 'GuardStoreError', code: 'guard-deadline' });
    expect(pages).toBe(3);

    pages = 0;
    await expect(list({ deadlineMs: 60_000, signal: AbortSignal.abort() })).rejects.toMatchObject({ code: 'guard-deadline' });
    expect(pages).toBe(0);
  });

  it('gives each page its own time limit', async () => {
    vi.useFakeTimers();
    guardStore.setBlobsStoreForTest({
      getWithMetadata: async () => null, set: async () => ({ modified: true }),
      list: () => ({ [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }) }),
    });
    const pending = list({ deadlineMs: Date.now() + 60_000 });
    const outcome = expect(pending).rejects.toMatchObject({ code: 'blobs-timeout', operation: 'listPrivateKeys' });
    await vi.advanceTimersByTimeAsync(8_000);
    await outcome;
  });

  it('fails instead of returning part of a listing that has no end', async () => {
    guardStore.setBlobsStoreForTest({
      getWithMetadata: async () => null, set: async () => ({ modified: true }),
      async* list() { while (true) yield { blobs: pageOf(1_000) }; },
    });
    await expect(list()).rejects.toMatchObject({ name: 'GuardStoreError', code: 'blobs-list-limit' });
  });
});

describe('test store injection', () => {
  const memoryStore = () => createCasBlobsMock({ delayMs: 0 });
  afterEach(() => { guardStore.setBlobsStoreForTest(null); });

  it('keeps stores apart by name, so equal keys in two stores do not collide', async () => {
    const tickets = memoryStore();
    const mail = memoryStore();
    guardStore.setBlobsStoreForTest(tickets.store, 'aiwerewolf-tickets');
    guardStore.setBlobsStoreForTest(mail.store, 'aiwerewolf-mail');
    expect(await guardStore.createPrivateRecord({ storeName: 'aiwerewolf-tickets', key: 'same', value: { from: 'tickets' } })).toBe(true);
    expect(await guardStore.createPrivateRecord({ storeName: 'aiwerewolf-mail', key: 'same', value: { from: 'mail' } })).toBe(true);
    expect(await guardStore.readPrivateRecord({ storeName: 'aiwerewolf-tickets', key: 'same' })).toEqual({ from: 'tickets' });
    expect(await guardStore.readPrivateRecord({ storeName: 'aiwerewolf-mail', key: 'same' })).toEqual({ from: 'mail' });
    // A store without a replacement stays unavailable instead of borrowing another one.
    await expect(guardStore.readPrivateRecord({ storeName: 'aiwerewolf-other', key: 'same' })).rejects.toMatchObject({ code: 'blobs-unavailable' });
  });

  it('prefers a named store to the general one, and null removes them all', async () => {
    const general = memoryStore();
    const tickets = memoryStore();
    guardStore.setBlobsStoreForTest(tickets.store, 'aiwerewolf-tickets');
    guardStore.setBlobsStoreForTest(general.store);
    await guardStore.createPrivateRecord({ storeName: 'aiwerewolf-tickets', key: 'a', value: {} });
    await guardStore.createPrivateRecord({ storeName: 'aiwerewolf-mail', key: 'b', value: {} });
    expect([[...tickets.entries.keys()], [...general.entries.keys()]]).toEqual([['a'], ['b']]);
    guardStore.setBlobsStoreForTest(null, 'aiwerewolf-tickets');
    await guardStore.createPrivateRecord({ storeName: 'aiwerewolf-tickets', key: 'c', value: {} });
    expect([...general.entries.keys()]).toEqual(['b', 'c']);
    guardStore.setBlobsStoreForTest(null);
    await expect(guardStore.readPrivateRecord({ storeName: 'aiwerewolf-tickets', key: 'a' })).rejects.toMatchObject({ code: 'blobs-unavailable' });
  });
});

// guardStore sends its own conditional requests through two internals of this
// SDK, because the SDK's public writes cannot be trusted with a precondition.
// When one of these tests fails after an upgrade, check sdkRequest again.
describe('@netlify/blobs conditional transport contract', () => {
  const recorded = (respond) => {
    const calls = [];
    return [calls, async (url, options = {}) => {
      calls.push({ url, ...options, headers: new Headers(options.headers) });
      return respond(options);
    }];
  };
  const record = value => Response.json(value, { headers: { etag: '"v1"' } });

  afterEach(() => { guardStore.setBlobsStoreForTest(null); });

  it('is written against the installed version', () => {
    expect(require('@netlify/blobs/package.json').version).toBe('10.7.9');
    const store = sdkStore(async () => new Response(null));
    expect(store.name).toBe('site:aiwerewolf-tickets');
    expect(typeof store.client.getFinalRequest).toBe('function');
    expect(typeof store.client.fetch).toBe('function');
  });

  it('reads strongly and writes with exactly one precondition, a signal, and no redirects', async () => {
    const [calls, fetch] = recorded(({ method }) => (method === 'get' ? record({ n: 1 }) : new Response(null, { status: 200 })));
    guardStore.setBlobsStoreForTest(sdkStore(fetch));
    const target = { storeName: 'aiwerewolf-tickets', key: 'ticket:A' };
    expect(await guardStore.createPrivateRecord({ ...target, value: { n: 1 } })).toBe(true);
    await guardStore.updatePrivateRecord({ ...target, compute: current => ({ write: true, next: { n: current.n + 1 } }) });

    expect(calls.map(({ method, url }) => [method, new URL(url).host])).toEqual([
      ['put', 'cached.blobs.invalid'], ['get', 'strong.blobs.invalid'], ['put', 'cached.blobs.invalid'],
    ]);
    expect(calls.map(({ headers }) => [headers.get('if-none-match'), headers.get('if-match')])).toEqual([['*', null], [null, null], [null, '"v1"']]);
    expect(calls.every(({ redirect, signal }) => redirect === 'error' && signal instanceof AbortSignal)).toBe(true);
    expect(calls.every(({ headers }) => headers.get('authorization') === 'Bearer synthetic-fixture')).toBe(true);
    expect(calls[2].body).toBe('{"n":2}');
  });

  it('keeps the precondition when the API answers with a signed upload URL', async () => {
    const [calls, fetch] = recorded(({ headers, method }) => (new Headers(headers).get('accept')?.includes('signed-url')
      ? Response.json({ url: `https://signed.blobs.invalid/${method}` }) : new Response(null, { status: 412 })));
    guardStore.setBlobsStoreForTest(sdkStore(fetch, 'aiwerewolf-tickets', { edgeURL: undefined, uncachedEdgeURL: undefined }));
    expect(await guardStore.createPrivateRecord({ storeName: 'aiwerewolf-tickets', key: 'ticket:A', value: {} })).toBe(false);
    expect(calls.map(({ url }) => new URL(url).host)).toEqual(['api.netlify.com', 'signed.blobs.invalid']);
    expect(calls[1].headers.get('if-none-match')).toBe('*');
    expect(calls[1].headers.get('authorization')).toBeNull();
  });

  it('documents why the public writes are not used', async () => {
    const [calls, fetch] = recorded(() => new Response(null, { status: 403 }));
    const store = sdkStore(fetch);
    expect(await store.set('k', '{}', { onlyIfNew: true })).toMatchObject({ modified: true });
    expect(await store.setJSON('k', {}, { onlyIfNew: true })).toMatchObject({ modified: true });
    expect(calls.map(({ headers }) => headers.get('if-none-match'))).toEqual(['*', null]);
  });
});
