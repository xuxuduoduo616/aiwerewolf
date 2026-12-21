import { describe, expect, it } from 'vitest';
import { Role } from '../../types';
import { HOW_TO_PLAY } from './folkContent';
import { initialFolkEntry } from './VillageFolkView';
import {
  GUEST_STAMP_HOLD_MS,
  guestHoldMs,
  parseFolkDeepLink,
  placeOpenerSelector,
  resolvePlaceOpener,
} from './villageNavigation';

/** A focused element stand-in: `matches` lists the selectors its ancestry satisfies. */
const element = (matches: Record<string, string | null>) => ({
  closest: (selector: string) => (selector in matches
    ? { getAttribute: (name: string) => (name === 'data-place' ? matches[selector] : null) }
    : null),
});

describe('guest stamp hold', () => {
  it('holds the entry scene so the seal slam lands and rests, and not at all under reduced motion', () => {
    expect(GUEST_STAMP_HOLD_MS).toBe(1050);
    expect(guestHoldMs(true)).toBe(1050);
    expect(guestHoldMs(false)).toBe(0);
  });
});

describe('Village Folk deep link', () => {
  it('opens a role scroll or the rules scroll, in any letter case', () => {
    expect(parseFolkDeepLink('#/folk/seer')).toEqual({ entry: Role.SEER });
    expect(parseFolkDeepLink('#/folk/Seer')).toEqual({ entry: Role.SEER });
    expect(parseFolkDeepLink('#/folk/WEREWOLF/')).toEqual({ entry: Role.WEREWOLF });
    expect(parseFolkDeepLink('#/folk/how-to-play')).toEqual({ entry: HOW_TO_PLAY });
  });

  it('leaves bare #/folk and other routes to the route parser, and opens Folk for an unknown scroll', () => {
    expect(parseFolkDeepLink('#/folk')).toBeNull();
    expect(parseFolkDeepLink('#/lodging/records')).toBeNull();
    expect(parseFolkDeepLink('')).toBeNull();
    expect(parseFolkDeepLink('#/folk/dragon')).toEqual({ entry: undefined });
  });

  it('starts the gallery on the linked scroll', () => {
    expect(initialFolkEntry(HOW_TO_PLAY)).toBe(HOW_TO_PLAY);
    expect(initialFolkEntry(Role.SEER)).toBe(Role.SEER);
    expect(initialFolkEntry(undefined)).toBe(Role.WEREWOLF);
  });
});

describe('place focus return', () => {
  it('returns to the control that opened the place', () => {
    expect(resolvePlaceOpener(element({ '[data-tour-target="start-game"]': null }), 'terrace')).toBe('start');
    expect(resolvePlaceOpener(element({ '.village-places [data-place]': 'terrace' }), 'terrace')).toBe('terrace');
    expect(resolvePlaceOpener(element({ '.village-places [data-place]': 'folk' }), 'folk')).toBe('folk');
    expect(resolvePlaceOpener(element({ '.village-identity__self': null }), 'lodging')).toBe('identity');
  });

  it('falls back to the legend row, or the Start Game seal for the terrace', () => {
    expect(resolvePlaceOpener(null, 'terrace')).toBe('start');
    expect(resolvePlaceOpener(element({}), 'folk')).toBe('folk');
    expect(resolvePlaceOpener(element({ '.village-places [data-place]': 'moon' }), 'lodging')).toBe('lodging');
  });

  it('finds the opener in the remounted village home, never the aria-hidden painting', () => {
    expect(placeOpenerSelector('start')).toBe('.village-home [data-tour-target="start-game"]');
    expect(placeOpenerSelector('folk')).toBe('.village-home .village-places [data-place="folk"]');
    expect(resolvePlaceOpener(null, 'menu')).toBe('menu');
    expect(placeOpenerSelector('menu')).toBe('.vhud-menu');
    expect(placeOpenerSelector('identity')).toBe('.village-home .village-identity__self');
  });
});
