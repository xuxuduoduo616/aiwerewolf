import { listReplays } from '../../replay/replayStore';

/**
 * Set once a first match has been finished, so the Star Terrace lamp stops
 * breathing brighter even if the replay store is cleared later.
 */
export const FIRST_NIGHT_STORAGE_KEY = 'aiwerewolf:village:first-night:v1';

/** The cue shows until the player has a finished match on record. */
export const shouldShowFirstVisitCue = (finishedMatches: number, storedFlag: string | null): boolean =>
  storedFlag !== 'done' && finishedMatches <= 0;

/**
 * Reads the local stores (finished replays plus the flag) and the account's
 * record count from App, so server records count too; never throws.
 */
export const readFirstVisitCue = (recordCount = 0): boolean => {
  if (typeof window === 'undefined') return false;
  let flag: string | null = null;
  try { flag = window.localStorage.getItem(FIRST_NIGHT_STORAGE_KEY); } catch { /* storage blocked */ }
  const show = shouldShowFirstVisitCue(Math.max(listReplays().length, recordCount), flag);
  if (!show && flag !== 'done') {
    try { window.localStorage.setItem(FIRST_NIGHT_STORAGE_KEY, 'done'); } catch { /* this visit only */ }
  }
  return show;
};

/**
 * Whether ambient motion may run: the player's choice on `html[data-motion]`
 * wins, otherwise the system's prefers-reduced-motion decides.
 */
export const motionAllowed = (attribute: string | null | undefined, systemPrefersReduced: boolean): boolean => {
  if (attribute === 'reduced') return false;
  if (attribute === 'full') return true;
  return !systemPrefersReduced;
};

export const readMotionAllowed = (): boolean => {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  const reduced = typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  return motionAllowed(document.documentElement.getAttribute('data-motion'), reduced);
};
