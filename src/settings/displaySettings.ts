/**
 * Display settings for this browser: brightness, Village Day or Night (or the
 * player's clock), text size and motion.
 *
 * All of them are applied on <html>, so the login page, lobby, game room, and
 * dialogs follow them. Brightness is drawn by DisplayBrightness as a layer
 * above the page; a CSS filter on an ancestor would break fixed-position
 * dialogs. Text size and motion are read by tokens.css through
 * html[data-text-size] and html[data-motion].
 */
import { useEffect, useState, useSyncExternalStore } from 'react';

/** What the village looks like right now. */
export type VillageTime = 'night' | 'day';
/** What the player chose: a fixed time, or follow the local clock. */
export type VillageTimeMode = VillageTime | 'auto';
export type TextSize = 'standard' | 'large' | 'largest';
export type MotionPreference = 'system' | 'full' | 'reduced';

/** The stored shape (`aiwerewolf:display:v1`). Older values hold only time and brightness. */
export interface DisplaySettings {
  /** The player's choice. Old saves hold 'night' or 'day', which stay valid. */
  time: VillageTimeMode;
  /** Percent. 100 leaves the artwork untouched. */
  brightness: number;
  textSize: TextSize;
  motion: MotionPreference;
}

/**
 * What components read. `time` is always the resolved night or day, so code
 * that picks scenes or themes never sees 'auto'; `timeMode` is the choice.
 */
export interface DisplaySnapshot extends Omit<DisplaySettings, 'time'> {
  time: VillageTime;
  timeMode: VillageTimeMode;
}

export const DISPLAY_STORAGE_KEY = 'aiwerewolf:display:v1';
/** Text keeps enough contrast in both modes inside this range. */
export const BRIGHTNESS_MIN = 80;
export const BRIGHTNESS_MAX = 120;
export const BRIGHTNESS_STEP = 5;
/** Following the clock: day from 06:00 up to (not including) 18:00 local time. */
export const DAY_START_HOUR = 6;
export const DAY_END_HOUR = 18;
/** How often 'auto' looks at the clock again. */
export const AUTO_TIME_CHECK_MS = 60_000;

export const DEFAULT_DISPLAY_SETTINGS: DisplaySettings = {
  time: 'night', brightness: 100, textSize: 'standard', motion: 'system',
};

const TIME_MODES: readonly VillageTimeMode[] = ['night', 'day', 'auto'];
const TEXT_SIZES: readonly TextSize[] = ['standard', 'large', 'largest'];
const MOTIONS: readonly MotionPreference[] = ['system', 'full', 'reduced'];

const pick = <T extends string>(allowed: readonly T[], value: unknown, fallback: T): T =>
  (allowed as readonly unknown[]).includes(value) ? value as T : fallback;

export const normalizeDisplaySettings = (value: unknown): DisplaySettings => {
  const input = (value && typeof value === 'object' ? value : {}) as Partial<Record<keyof DisplaySettings, unknown>>;
  const brightness = typeof input.brightness === 'number' && Number.isFinite(input.brightness)
    ? Math.min(BRIGHTNESS_MAX, Math.max(BRIGHTNESS_MIN, Math.round(input.brightness)))
    : DEFAULT_DISPLAY_SETTINGS.brightness;
  return {
    time: pick(TIME_MODES, input.time, DEFAULT_DISPLAY_SETTINGS.time),
    brightness,
    textSize: pick(TEXT_SIZES, input.textSize, DEFAULT_DISPLAY_SETTINGS.textSize),
    motion: pick(MOTIONS, input.motion, DEFAULT_DISPLAY_SETTINGS.motion),
  };
};

/** Night or day for a choice at a given moment. */
export const resolveVillageTime = (mode: VillageTimeMode, now: Date = new Date()): VillageTime => {
  if (mode !== 'auto') return mode;
  const hour = now.getHours();
  return hour >= DAY_START_HOUR && hour < DAY_END_HOUR ? 'day' : 'night';
};

/** The player's choice wins; 'system' follows prefers-reduced-motion. */
export const prefersReducedMotion = (motion: MotionPreference, systemReduced: boolean): boolean =>
  motion === 'reduced' || (motion === 'system' && systemReduced);

export const toSnapshot = (settings: DisplaySettings, now: Date = new Date()): DisplaySnapshot => ({
  ...settings,
  time: resolveVillageTime(settings.time, now),
  timeMode: settings.time,
});

/** The slice of an element the root attributes need, so tests can pass a stub. */
export interface RootLike {
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  style: { setProperty(name: string, value: string): void };
}

/** Writes the snapshot on <html>. Default text size and motion leave no attribute. */
export const applyDisplayAttributes = (root: RootLike, snapshot: DisplaySnapshot): void => {
  root.setAttribute('data-village-time', snapshot.time);
  root.style.setProperty('--display-brightness', String(snapshot.brightness / 100));
  if (snapshot.brightness !== 100) root.setAttribute('data-brightness-adjusted', '');
  else root.removeAttribute('data-brightness-adjusted');
  if (snapshot.textSize === 'standard') root.removeAttribute('data-text-size');
  else root.setAttribute('data-text-size', snapshot.textSize);
  if (snapshot.motion === 'system') root.removeAttribute('data-motion');
  else root.setAttribute('data-motion', snapshot.motion);
};

const load = (): DisplaySettings => {
  try {
    return normalizeDisplaySettings(JSON.parse(localStorage.getItem(DISPLAY_STORAGE_KEY) ?? 'null'));
  } catch {
    return DEFAULT_DISPLAY_SETTINGS;
  }
};

let settings: DisplaySettings = typeof localStorage === 'undefined' ? DEFAULT_DISPLAY_SETTINGS : load();
// One object per change: useSyncExternalStore needs a stable snapshot.
let snapshot: DisplaySnapshot = toSnapshot(settings);
const listeners = new Set<() => void>();
let clockTimer: ReturnType<typeof setInterval> | null = null;

const apply = () => {
  if (typeof document === 'undefined') return;
  applyDisplayAttributes(document.documentElement, snapshot);
};

const commit = (next: DisplaySettings) => {
  settings = next;
  snapshot = toSnapshot(settings);
  apply();
  listeners.forEach(listener => listener());
};

/** Re-reads the clock; commits only when 'auto' crosses 06:00 or 18:00. */
export const refreshVillageClock = (now: Date = new Date()): void => {
  if (resolveVillageTime(settings.time, now) !== snapshot.time) commit(settings);
};

/** Call once before the first render, so the page never flashes the wrong mode. */
export const startDisplaySettings = (): void => {
  apply();
  window.addEventListener('storage', event => {
    if (event.key === DISPLAY_STORAGE_KEY || event.key === null) commit(load());
  });
  if (clockTimer === null) clockTimer = setInterval(() => refreshVillageClock(), AUTO_TIME_CHECK_MS);
};

export const getDisplaySettings = (): DisplaySnapshot => snapshot;

export const updateDisplaySettings = (change: Partial<DisplaySettings>): void => {
  commit(normalizeDisplaySettings({ ...settings, ...change }));
  try { localStorage.setItem(DISPLAY_STORAGE_KEY, JSON.stringify(settings)); } catch { /* Applies to this visit only. */ }
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export const useDisplaySettings = (): DisplaySnapshot =>
  useSyncExternalStore(subscribe, getDisplaySettings, getDisplaySettings);

const REDUCED_QUERY = '(prefers-reduced-motion: reduce)';

const systemPrefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia(REDUCED_QUERY).matches;

/** Reduced motion from either source, for code outside React (canvas, WebGL setup). */
export const isMotionReduced = (): boolean => prefersReducedMotion(snapshot.motion, systemPrefersReducedMotion());

/**
 * True when motion should be reduced: the player chose Reduced, or chose
 * Follow system and the system asks for it. Updates when either changes.
 */
export const useReducedMotion = (): boolean => {
  const { motion } = useDisplaySettings();
  const [systemReduced, setSystemReduced] = useState(systemPrefersReducedMotion);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia(REDUCED_QUERY);
    const update = () => setSystemReduced(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  return prefersReducedMotion(motion, systemReduced);
};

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
