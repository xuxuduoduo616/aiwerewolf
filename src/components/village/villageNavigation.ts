import { FOLK_ENTRIES, type FolkEntry } from './folkContent';

/**
 * How long the entry scene stays up after "Play as Guest" so the bold 客 seal
 * slam (450 ms) lands and lingers for a beat (~600 ms) before entering the
 * village. Reduced motion skips the hold. Only the view switch waits; the guest
 * sign-in itself runs at once.
 */
export const GUEST_STAMP_HOLD_MS = 1050;

export const guestHoldMs = (motionAllowed: boolean): number => (motionAllowed ? GUEST_STAMP_HOLD_MS : 0);

/**
 * `#/folk/<role>` and `#/folk/how-to-play` open Village Folk on that scroll.
 * Returns null for any other hash (bare `#/folk` stays with the economy route
 * parser, so it does not reset a role chosen in the village). An unknown
 * entry still opens Folk, on its first scroll.
 */
export const parseFolkDeepLink = (hash: string): { entry: FolkEntry | undefined } | null => {
  const path = (hash.startsWith('#') ? hash.slice(1) : hash).split('?')[0].replace(/^\/+|\/+$/g, '');
  const match = /^folk\/([^/]+)$/i.exec(path);
  if (!match) return null;
  let wanted = match[1];
  try { wanted = decodeURIComponent(wanted); } catch { /* keep it raw */ }
  const entry = FOLK_ENTRIES.find(item => item.toLowerCase() === wanted.toLowerCase());
  return { entry };
};

/** The village control that opened a place, so closing it can hand focus back. */
export type PlaceOpener = 'start' | 'terrace' | 'folk' | 'lodging' | 'identity' | 'menu';
/** `menu`: a place reached from a Menu row, so focus goes back to the HUD Menu button. */
export type OpenedPlace = 'terrace' | 'folk' | 'lodging' | 'menu';

interface ElementLike {
  closest(selector: string): { getAttribute(name: string): string | null } | null;
}

const PLACE_IDS: readonly OpenedPlace[] = ['terrace', 'folk', 'lodging'];

/**
 * Which control opened the place: the focused element when it is one of the
 * village's own (Start Game seal, a legend row, the identity corner),
 * otherwise the legend row for that place (a pointer click on the painting),
 * or the Start Game seal for the terrace.
 */
export const resolvePlaceOpener = (active: ElementLike | null | undefined, place: OpenedPlace): PlaceOpener => {
  if (place === 'menu') return 'menu';
  if (active && typeof active.closest === 'function') {
    if (active.closest('.village-identity__self')) return 'identity';
    if (active.closest('[data-tour-target="start-game"]')) return 'start';
    const row = active.closest('.village-places [data-place]');
    const id = row?.getAttribute('data-place');
    if (id && (PLACE_IDS as readonly string[]).includes(id)) return id as OpenedPlace;
  }
  return place === 'terrace' ? 'start' : place;
};

/** The selector for the opener once the village home is back on screen. */
export const placeOpenerSelector = (opener: PlaceOpener): string => {
  switch (opener) {
    case 'start':
      return '.village-home [data-tour-target="start-game"]';
    case 'menu':
      return '.vhud-menu';
    case 'identity':
      return '.village-home .village-identity__self';
    default:
      return `.village-home .village-places [data-place="${opener}"]`;
  }
};
