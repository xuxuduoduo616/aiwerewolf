import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUDIO_PREFS_KEY,
  clampAudioVolume,
  clampTtsRate,
  DEFAULT_AUDIO_PREFS,
  loadAudioPrefs,
  saveAudioPrefs,
} from './audioPrefs';

describe('audioPrefs helpers', () => {
  let storage: Map<string, string>;

  beforeEach(() => {
    storage = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('clamps volume to [0, 1] and TTS rate to [0.5, 2]', () => {
    expect(clampAudioVolume(-0.4)).toBe(0);
    expect(clampAudioVolume(0.65)).toBe(0.65);
    expect(clampAudioVolume(2.5)).toBe(1);

    expect(clampTtsRate(0.1)).toBe(0.5);
    expect(clampTtsRate(1.25)).toBe(1.25);
    expect(clampTtsRate(4)).toBe(2);
  });

  it('returns default prefs when localStorage is empty or corrupted', () => {
    expect(loadAudioPrefs()).toEqual(DEFAULT_AUDIO_PREFS);

    storage.set(AUDIO_PREFS_KEY, '{not valid json');
    expect(loadAudioPrefs()).toEqual(DEFAULT_AUDIO_PREFS);
  });

  it('loads stored prefs while clamping out-of-bounds numbers and defaulting wrong types', () => {
    storage.set(AUDIO_PREFS_KEY, JSON.stringify({ volume: 3, rate: 0.1, enabled: false }));
    expect(loadAudioPrefs()).toEqual({ volume: 1, rate: 0.5, enabled: false });

    storage.set(AUDIO_PREFS_KEY, JSON.stringify({ volume: 'loud', rate: null, enabled: 'yes' }));
    expect(loadAudioPrefs()).toEqual(DEFAULT_AUDIO_PREFS);
  });

  it('persists prefs via saveAudioPrefs and swallows storage errors cleanly', () => {
    saveAudioPrefs({ volume: 0.4, rate: 1.5, enabled: false });
    expect(JSON.parse(storage.get(AUDIO_PREFS_KEY)!)).toEqual({ volume: 0.4, rate: 1.5, enabled: false });

    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
      removeItem: () => { throw new Error('blocked'); },
    });
    expect(() => saveAudioPrefs({ volume: 0.5, rate: 1, enabled: true })).not.toThrow();
    expect(loadAudioPrefs()).toEqual(DEFAULT_AUDIO_PREFS);
  });
});
