/**
 * The intro page greets each new visit once. "Seen" lives in sessionStorage,
 * so a reload or a sign-out in the same tab goes straight to the login page,
 * while a fresh tab or a return visit gets the welcome again.
 */
export const INTRO_SEEN_KEY = 'aiwerewolf:intro-seen:v1';

type SessionStore = Pick<Storage, 'getItem' | 'setItem'>;

export const getSessionStore = (): SessionStore | null => {
  try { return globalThis.sessionStorage ?? null; } catch { return null; }
};

export const shouldShowIntro = (store: SessionStore | null): boolean => {
  if (!store) return true;
  try { return store.getItem(INTRO_SEEN_KEY) !== '1'; } catch { return true; }
};

export const markIntroSeen = (store: SessionStore | null): void => {
  try { store?.setItem(INTRO_SEEN_KEY, '1'); } catch {
    // Storage blocked: the intro simply shows again on the next reload.
  }
};
