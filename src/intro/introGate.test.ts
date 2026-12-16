import { describe, expect, it } from 'vitest';
import { INTRO_SEEN_KEY, markIntroSeen, shouldShowIntro } from './introGate';

const memoryStore = () => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
};

describe('intro gate', () => {
  it('shows the intro once per tab session', () => {
    const store = memoryStore();
    expect(shouldShowIntro(store)).toBe(true);
    markIntroSeen(store);
    expect(store.getItem(INTRO_SEEN_KEY)).toBe('1');
    expect(shouldShowIntro(store)).toBe(false);
  });

  it('still shows the intro when storage is missing or blocked', () => {
    const blocked = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
    };
    expect(shouldShowIntro(null)).toBe(true);
    expect(shouldShowIntro(blocked)).toBe(true);
    expect(() => markIntroSeen(blocked)).not.toThrow();
    expect(() => markIntroSeen(null)).not.toThrow();
  });
});
