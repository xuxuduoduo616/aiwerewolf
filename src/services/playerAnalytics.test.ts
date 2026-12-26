import { describe, expect, it, beforeEach } from 'vitest';
import {
  getOrCreatePlayerKey,
  isAnalyticsOptedOut,
  parseCoarseDeviceContext,
  setAnalyticsOptOut,
} from './playerAnalytics';

describe('playerAnalytics', () => {
  beforeEach(() => {
    try { localStorage.clear(); } catch { /* node without storage */ }
  });

  it('parses coarse device, OS, browser, screen bucket, and safe referrer host', () => {
    expect(parseCoarseDeviceContext(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',
      390,
      'https://www.google.com/search?q=ai+werewolf',
      'ai-werewolf.net',
    )).toEqual({
      deviceType: 'mobile',
      osFamily: 'ios',
      browserFamily: 'safari',
      screenBucket: 'small',
      referrerHost: 'google.com',
    });

    expect(parseCoarseDeviceContext(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      1440,
      'https://ai-werewolf.net/lobby',
      'ai-werewolf.net',
    )).toEqual({
      deviceType: 'desktop',
      osFamily: 'macos',
      browserFamily: 'chrome',
      screenBucket: 'large',
      referrerHost: 'direct',
    });
  });

  it('persists a stable anonymous player UUID and honors opt-out', () => {
    const first = getOrCreatePlayerKey();
    const second = getOrCreatePlayerKey();
    expect(first).toBe(second);
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

    expect(isAnalyticsOptedOut()).toBe(false);
    setAnalyticsOptOut(true);
    expect(isAnalyticsOptedOut()).toBe(true);
    setAnalyticsOptOut(false);
    expect(isAnalyticsOptedOut()).toBe(false);
  });
});
