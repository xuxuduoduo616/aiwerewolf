/**
 * Sound settings that had no home before the Settings panel: the music level.
 *
 * Music on/off stays in `aiwerewolf:lobby-bgm:v1` (services/bgmPrefs) and the
 * AI voice switch and level stay in `werewolf_audio_prefs` (gameState/audioPrefs);
 * their keys and formats are unchanged. This key only adds what was missing.
 * A missing or older value reads as full music volume, the level players had.
 */
import { useSyncExternalStore } from 'react';

export const AUDIO_SETTINGS_KEY = 'aiwerewolf:audio:v1';

export interface AudioSettings {
  /** 0–1, multiplies the soundtrack's own mix level. */
  musicVolume: number;
}

export const DEFAULT_AUDIO_SETTINGS: AudioSettings = { musicVolume: 1 };
export const VOLUME_STEP = 0.05;

export const clampVolume = (value: number): number => Math.min(1, Math.max(0, value));

export const normalizeAudioSettings = (value: unknown): AudioSettings => {
  const input = (value && typeof value === 'object' ? value : {}) as Partial<Record<keyof AudioSettings, unknown>>;
  return {
    musicVolume: typeof input.musicVolume === 'number' && Number.isFinite(input.musicVolume)
      ? clampVolume(input.musicVolume)
      : DEFAULT_AUDIO_SETTINGS.musicVolume,
  };
};

const load = (): AudioSettings => {
  try {
    return normalizeAudioSettings(JSON.parse(localStorage.getItem(AUDIO_SETTINGS_KEY) ?? 'null'));
  } catch {
    return DEFAULT_AUDIO_SETTINGS;
  }
};

let current: AudioSettings = typeof localStorage === 'undefined' ? DEFAULT_AUDIO_SETTINGS : load();
const listeners = new Set<() => void>();

export const getAudioSettings = (): AudioSettings => current;

export const updateAudioSettings = (change: Partial<AudioSettings>): void => {
  current = normalizeAudioSettings({ ...current, ...change });
  try { localStorage.setItem(AUDIO_SETTINGS_KEY, JSON.stringify(current)); } catch { /* This visit only. */ }
  listeners.forEach(listener => listener());
};

export const subscribeAudioSettings = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export const useAudioSettings = (): AudioSettings =>
  useSyncExternalStore(subscribeAudioSettings, getAudioSettings, getAudioSettings);

/** Percent text for sliders and their aria-valuetext. */
export const volumePercent = (value: number): string => `${Math.round(clampVolume(value) * 100)}%`;
