import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const verified = {
  default_model: 'deepseek-flash',
  models: [{ id: 'deepseek-flash', label: 'Flash' }],
  verified_models: ['deepseek-flash'],
};
const answer = (body: unknown) => ({ ok: true, json: async () => body });
const load = () => import('./providerCapabilities');

describe('model discovery', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.stubGlobal('window', { location: { port: '' } });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('shares one request and reuses a verified catalog for a minute', async () => {
    const fetchMock = vi.fn(async () => answer(verified));
    vi.stubGlobal('fetch', fetchMock);
    const { fetchAvailableExpressionModels, getKnownExpressionModels } = await load();
    expect(getKnownExpressionModels()).toBeNull();
    const [first, second] = await Promise.all([fetchAvailableExpressionModels(), fetchAvailableExpressionModels()]);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(second).toBe(first);
    expect(getKnownExpressionModels()).toBe(first);
    vi.advanceTimersByTime(60_000);
    expect(getKnownExpressionModels()).toBeNull();
    await fetchAvailableExpressionModels();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries after a failed or empty answer', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(answer({ ...verified, verified_models: [] }))
      .mockResolvedValueOnce(answer(verified));
    vi.stubGlobal('fetch', fetchMock);
    const { fetchAvailableExpressionModels, getKnownExpressionModels } = await load();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      expect((await fetchAvailableExpressionModels()).some(model => model.available)).toBe(false);
      expect(getKnownExpressionModels()).toBeNull();
    }
    expect((await fetchAvailableExpressionModels()).some(model => model.available)).toBe(true);
  });

  it('gives up on a request that never answers', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
    const { fetchAvailableExpressionModels } = await load();
    const pending = fetchAvailableExpressionModels();
    await vi.advanceTimersByTimeAsync(12_000);
    expect((await pending).every(model => model.available === false)).toBe(true);
  });
});
