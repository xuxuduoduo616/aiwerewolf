import { useEffect, useState } from 'react';

/** How the player points: a finger ('coarse') or a mouse or trackpad ('fine'). */
export type PointerKind = 'fine' | 'coarse';

type MediaQueryReader = (query: string) => Pick<MediaQueryList, 'matches'>;

const COARSE_QUERY = '(pointer: coarse)';

/**
 * The primary pointer, from `(pointer: coarse)`. Without matchMedia (server
 * render, tests) it answers 'fine', the desktop wording.
 */
export const readPointerKind = (
  matchMedia: MediaQueryReader | undefined = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia.bind(window)
    : undefined,
): PointerKind => (matchMedia?.(COARSE_QUERY).matches ? 'coarse' : 'fine');

/** The skip line under a full-screen intro: touch taps, a desktop clicks or presses Esc. */
export const skipIntroPrompt = (kind: PointerKind): string =>
  kind === 'coarse' ? 'Tap anywhere to skip' : 'Click anywhere or press Esc to skip';

/**
 * Rewrites touch copy for the player's device: every whole-word "tap"/"Tap"
 * becomes "click"/"Click" with a fine pointer. Touch copy is the source text.
 */
export const forPointer = (text: string, kind: PointerKind): string =>
  kind === 'coarse' ? text : text.replace(/\b([Tt])ap\b/g, (_, t: string) => (t === 'T' ? 'Click' : 'click'));

/** The live pointer kind; follows a change (a tablet docking to a keyboard and trackpad). */
export const usePointerKind = (): PointerKind => {
  const [kind, setKind] = useState<PointerKind>(() => readPointerKind());
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia(COARSE_QUERY);
    const update = () => setKind(query.matches ? 'coarse' : 'fine');
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);
  return kind;
};
