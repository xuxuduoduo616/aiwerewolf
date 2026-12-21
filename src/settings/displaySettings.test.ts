import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyDisplayAttributes, brightnessLayerStyle, normalizeDisplaySettings, prefersReducedMotion,
  resolveVillageTime, toSnapshot, type RootLike,
} from './displaySettings';
import { clampVolume, normalizeAudioSettings, volumePercent } from './audioSettings';

const at = (hour: number, minute = 0) => new Date(2026, 11, 19, hour, minute);

const stubRoot = () => {
  const attrs = new Map<string, string>();
  const props = new Map<string, string>();
  const root: RootLike = {
    setAttribute: (name, value) => { attrs.set(name, value); },
    removeAttribute: name => { attrs.delete(name); },
    style: { setProperty: (name, value) => { props.set(name, value); } },
  };
  return { root, attrs, props };
};

describe('display settings', () => {
  it('defaults to the original night look', () => {
    expect(normalizeDisplaySettings(null)).toEqual({ time: 'night', brightness: 100, textSize: 'standard', motion: 'system' });
    expect(brightnessLayerStyle(100)).toBeNull();
  });
  it('keeps the settings independent and the brightness in its readable range', () => {
    expect(normalizeDisplaySettings({ time: 'day' })).toMatchObject({ time: 'day', brightness: 100 });
    expect(normalizeDisplaySettings({ brightness: 5 })).toMatchObject({ time: 'night', brightness: 80 });
    expect(normalizeDisplaySettings({ time: 'dusk', brightness: 900 })).toMatchObject({ time: 'night', brightness: 120 });
  });
  it('reads settings saved before text size, motion and clock time existed', () => {
    expect(normalizeDisplaySettings({ time: 'day', brightness: 90 }))
      .toEqual({ time: 'day', brightness: 90, textSize: 'standard', motion: 'system' });
    expect(normalizeDisplaySettings({ time: 'auto', textSize: 'largest', motion: 'reduced' }))
      .toMatchObject({ time: 'auto', textSize: 'largest', motion: 'reduced' });
    expect(normalizeDisplaySettings({ textSize: 'huge', motion: 'slow' }))
      .toMatchObject({ textSize: 'standard', motion: 'system' });
  });
  it('darkens with black and brightens without a white veil', () => {
    expect(brightnessLayerStyle(80)).toEqual({ background: 'rgba(0, 0, 0, 0.200)' });
    expect(brightnessLayerStyle(120)).toMatchObject({ mixBlendMode: 'color-dodge' });
  });
});

describe('village time', () => {
  it('follows the clock: day from 06:00 up to 18:00', () => {
    expect(resolveVillageTime('auto', at(5, 59))).toBe('night');
    expect(resolveVillageTime('auto', at(6, 0))).toBe('day');
    expect(resolveVillageTime('auto', at(17, 59))).toBe('day');
    expect(resolveVillageTime('auto', at(18, 0))).toBe('night');
    expect(resolveVillageTime('day', at(23))).toBe('day');
    expect(resolveVillageTime('night', at(12))).toBe('night');
  });
  it('gives components a resolved time and keeps the choice apart', () => {
    const snapshot = toSnapshot(normalizeDisplaySettings({ time: 'auto' }), at(9));
    expect(snapshot).toMatchObject({ time: 'day', timeMode: 'auto' });
  });
});

describe('the running store', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
      removeItem: (key: string) => { store.delete(key); },
    });
    vi.stubGlobal('window', { addEventListener: () => undefined });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('switches day and night by the clock while "Follow my clock" is chosen', async () => {
    vi.setSystemTime(at(17, 58));
    const display = await import('./displaySettings');
    display.startDisplaySettings();
    display.updateDisplaySettings({ time: 'auto' });
    expect(display.getDisplaySettings().time).toBe('day');
    const before = display.getDisplaySettings();
    vi.advanceTimersByTime(display.AUTO_TIME_CHECK_MS);
    expect(display.getDisplaySettings()).toBe(before); // 17:59: no change, same snapshot
    vi.advanceTimersByTime(display.AUTO_TIME_CHECK_MS);
    expect(display.getDisplaySettings()).toMatchObject({ time: 'night', timeMode: 'auto' });
  });

  it('persists every setting in the same key', async () => {
    const display = await import('./displaySettings');
    display.updateDisplaySettings({ textSize: 'large', motion: 'full', time: 'auto' });
    expect(JSON.parse(localStorage.getItem(display.DISPLAY_STORAGE_KEY) ?? '{}'))
      .toEqual({ time: 'auto', brightness: 100, textSize: 'large', motion: 'full' });
  });
});

describe('html attributes', () => {
  it('writes text size and motion, and removes them at their defaults', () => {
    const { root, attrs, props } = stubRoot();
    applyDisplayAttributes(root, toSnapshot(normalizeDisplaySettings({ textSize: 'largest', motion: 'reduced', brightness: 90 })));
    expect(attrs.get('data-text-size')).toBe('largest');
    expect(attrs.get('data-motion')).toBe('reduced');
    expect(attrs.get('data-village-time')).toBe('night');
    expect(attrs.has('data-brightness-adjusted')).toBe(true);
    expect(props.get('--display-brightness')).toBe('0.9');

    applyDisplayAttributes(root, toSnapshot(normalizeDisplaySettings({ textSize: 'large', motion: 'full' })));
    expect(attrs.get('data-text-size')).toBe('large');
    expect(attrs.get('data-motion')).toBe('full');

    applyDisplayAttributes(root, toSnapshot(normalizeDisplaySettings(null)));
    expect(attrs.has('data-text-size')).toBe(false);
    expect(attrs.has('data-motion')).toBe(false);
    expect(attrs.has('data-brightness-adjusted')).toBe(false);
  });
  it('writes the resolved time, never "auto"', () => {
    const { root, attrs } = stubRoot();
    applyDisplayAttributes(root, toSnapshot(normalizeDisplaySettings({ time: 'auto' }), at(20)));
    expect(attrs.get('data-village-time')).toBe('night');
  });
});

describe('reduced motion', () => {
  it('honours the system setting unless the player chose', () => {
    expect(prefersReducedMotion('system', true)).toBe(true);
    expect(prefersReducedMotion('system', false)).toBe(false);
    expect(prefersReducedMotion('reduced', false)).toBe(true);
    expect(prefersReducedMotion('full', true)).toBe(false);
  });
});

describe('audio settings', () => {
  it('reads a missing or broken value as full music volume', () => {
    expect(normalizeAudioSettings(null)).toEqual({ musicVolume: 1 });
    expect(normalizeAudioSettings({ musicVolume: 'loud' })).toEqual({ musicVolume: 1 });
    expect(normalizeAudioSettings({ musicVolume: 0.35 })).toEqual({ musicVolume: 0.35 });
    expect(clampVolume(4)).toBe(1);
    expect(volumePercent(0.35)).toBe('35%');
  });
});
