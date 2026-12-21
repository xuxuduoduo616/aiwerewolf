/**
 * "Guided first night": the Star Terrace switch that turns on quiet coach marks
 * for one match. UI state only; it never reaches the engine or GameSetup.
 *
 * Stored per principal as `on` / `off`. With nothing stored, the switch is on
 * for a player with no finished match and off for everyone else.
 */
export const GUIDED_NIGHT_KEY_PREFIX = 'aiwerewolf:guided-night:v1:';

export const guidedNightKey = (principalId: string): string => `${GUIDED_NIGHT_KEY_PREFIX}${principalId}`;

export const GUIDED_NIGHT_LABEL = 'Guided first night';
export const GUIDED_NIGHT_LINE = 'Short hints during your first match. You can turn them off at any time.';
export const GUIDED_NIGHT_END_NOTE = 'That was one night the armillary foretold. Every match is another.';

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

const defaultStorage = (): StorageLike | null => {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
};

/** The switch's starting value: the stored choice, else on only before a first finished match. */
export const defaultGuidedNight = (stored: string | null, hasFinishedMatch: boolean): boolean => {
  if (stored === 'on') return true;
  if (stored === 'off') return false;
  return !hasFinishedMatch;
};

export const readGuidedNight = (
  principalId: string | null | undefined,
  hasFinishedMatch: boolean,
  storage: StorageLike | null = defaultStorage(),
): boolean => {
  let stored: string | null = null;
  if (principalId && storage) {
    try { stored = storage.getItem(guidedNightKey(principalId)); } catch { /* storage blocked */ }
  }
  return defaultGuidedNight(stored, hasFinishedMatch);
};

export const writeGuidedNight = (
  principalId: string | null | undefined,
  on: boolean,
  storage: StorageLike | null = defaultStorage(),
): void => {
  if (!principalId || !storage) return;
  try { storage.setItem(guidedNightKey(principalId), on ? 'on' : 'off'); } catch { /* this visit only */ }
};
