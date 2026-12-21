import { describe, expect, it } from 'vitest';
import { resolveReducedMotion } from './motionPreference';

describe('reduced motion preference', () => {
  it('follows the system when the player has not chosen', () => {
    expect(resolveReducedMotion(null, true)).toBe(true);
    expect(resolveReducedMotion(undefined, false)).toBe(false);
    expect(resolveReducedMotion('system', true)).toBe(true);
  });
  it("lets the player's choice win over the system", () => {
    expect(resolveReducedMotion('reduced', false)).toBe(true);
    expect(resolveReducedMotion('full', true)).toBe(false);
  });
});
