import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Role } from '../types';
import { getRoleShowcaseSpec } from '../services/roleShowcaseConfig';
import { createRoleShowcaseSession, SHOWCASE_POST_MEDIA_HOLD_MS } from '../services/roleShowcaseController';
import { isMotionReduced, updateDisplaySettings } from '../settings/displaySettings';

/** The match ceremony, skill overlay and role reveal follow the player's Motion setting, not only the system query. */
const stubSystem = (reduce: boolean) => {
  vi.stubGlobal('window', { matchMedia: (query: string) => ({ matches: reduce && query.includes('reduce') }) });
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  updateDisplaySettings({ motion: 'system' });
});

describe('motion preference in the match overlays', () => {
  it('reduces when the player chose Reduced and the system has no preference', () => {
    stubSystem(false);
    updateDisplaySettings({ motion: 'reduced' });
    expect(isMotionReduced()).toBe(true);
  });

  it('keeps full motion when the player chose Full and the system asks to reduce', () => {
    stubSystem(true);
    updateDisplaySettings({ motion: 'full' });
    expect(isMotionReduced()).toBe(false);
    updateDisplaySettings({ motion: 'system' });
    expect(isMotionReduced()).toBe(true);
  });

  it('the role showcase session takes the reduced path from the player setting alone', async () => {
    vi.useFakeTimers();
    stubSystem(false);
    updateDisplaySettings({ motion: 'reduced' });
    const spec = getRoleShowcaseSpec(Role.IDIOT);
    const onComplete = vi.fn();
    const session = createRoleShowcaseSession({
      mode: 'initial', role: Role.IDIOT, language: 'en', isMuted: true, ttsEnabled: true, audioVolume: 1, onComplete,
    });
    session.start();
    await vi.advanceTimersByTimeAsync(spec.presetDurationMs + SHOWCASE_POST_MEDIA_HOLD_MS);
    expect(onComplete).toHaveBeenCalledWith('auto-end');
    session.dispose();
  });

  it.each([
    'NightSkillEffectOverlay.tsx',
    'RoleShowcaseModal.tsx',
    '../services/roleShowcaseController.ts',
  ])('%s reads isMotionReduced instead of the bare media query', file => {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    expect(source).toContain("import { isMotionReduced } from '../settings/displaySettings';");
    expect(source).not.toContain("matchMedia('(prefers-reduced-motion: reduce)')");
  });
});
