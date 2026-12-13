/**
 * Display settings for this browser: brightness, and Village Day or Night.
 *
 * Both are applied on <html>, so the login page, lobby, game room, and dialogs
 * all follow them. Brightness is drawn by DisplayBrightness as a layer above
 * the page; a CSS filter on an ancestor would break fixed-position dialogs.
 */
import { useSyncExternalStore } from 'react';

export type VillageTime = 'night' | 'day';

export interface DisplaySettings {
  time: VillageTime;
  /** Percent. 100 leaves the artwork untouched. */
  brightness: number;
}

export const DISPLAY_STORAGE_KEY = 'aiwerewolf:display:v1';
/** Text keeps enough contrast in both modes inside this range. */
export const BRIGHTNESS_MIN = 80;
export const BRIGHTNESS_MAX = 120;
export const BRIGHTNESS_STEP = 5;
export const DEFAULT_DISPLAY_SETTINGS: DisplaySettings = { time: 'night', brightness: 100 };

export const normalizeDisplaySettings = (value: unknown): DisplaySettings => {
  const input = (value && typeof value === 'object' ? value : {}) as Partial<Record<keyof DisplaySettings, unknown>>;
  const brightness = typeof input.brightness === 'number' && Number.isFinite(input.brightness)
    ? Math.min(BRIGHTNESS_MAX, Math.max(BRIGHTNESS_MIN, Math.round(input.brightness)))
    : DEFAULT_DISPLAY_SETTINGS.brightness;
  return { time: input.time === 'day' ? 'day' : 'night', brightness };
};

const load = (): DisplaySettings => {
  try {
    return normalizeDisplaySettings(JSON.parse(localStorage.getItem(DISPLAY_STORAGE_KEY) ?? 'null'));
  } catch {
    return DEFAULT_DISPLAY_SETTINGS;
  }
};

let current: DisplaySettings = load();
const listeners = new Set<() => void>();

const apply = () => {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.villageTime = current.time;
  root.style.setProperty('--display-brightness', String(current.brightness / 100));
  root.toggleAttribute('data-brightness-adjusted', current.brightness !== 100);
};

const commit = (next: DisplaySettings) => {
  current = next;
  apply();
  listeners.forEach(listener => listener());
};

/** Call once before the first render, so the page never flashes the wrong mode. */
export const startDisplaySettings = (): void => {
  apply();
  window.addEventListener('storage', event => {
    if (event.key === DISPLAY_STORAGE_KEY || event.key === null) commit(load());
  });
};

export const getDisplaySettings = (): DisplaySettings => current;

export const updateDisplaySettings = (change: Partial<DisplaySettings>): void => {
  commit(normalizeDisplaySettings({ ...current, ...change }));
  try { localStorage.setItem(DISPLAY_STORAGE_KEY, JSON.stringify(current)); } catch { /* Applies to this visit only. */ }
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export const useDisplaySettings = (): DisplaySettings =>
  useSyncExternalStore(subscribe, getDisplaySettings, getDisplaySettings);

/**
 * Layer style equal to brightness(b): black at 1-b darkens, and a color-dodge
 * grey of 1-1/b brightens without washing out the night blacks.
 */
export const brightnessLayerStyle = (brightness: number): { background: string; mixBlendMode?: 'color-dodge' } | null => {
  const level = brightness / 100;
  if (level === 1) return null;
  if (level < 1) return { background: `rgba(0, 0, 0, ${(1 - level).toFixed(3)})` };
  const grey = Math.round((1 - 1 / level) * 255);
  return { background: `rgb(${grey}, ${grey}, ${grey})`, mixBlendMode: 'color-dodge' };
};
