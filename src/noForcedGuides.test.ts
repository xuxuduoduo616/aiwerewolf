import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * No guide takes control: nothing opens a modal tour, dims the screen or steals
 * focus. The only guide is the opt-in "Guided first night": quiet CoachMark
 * hints in the match's own flow, which the player can close or turn off.
 */
const srcDir = fileURLToPath(new URL('./', import.meta.url));
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const productionSources = (readdirSync(srcDir, { recursive: true }) as string[])
  .filter(path => /\.(ts|tsx)$/.test(path) && !/\.test\.(ts|tsx)$/.test(path))
  .map(path => ({ path, source: readFileSync(`${srcDir}${path}`, 'utf8') }));

// Code without comments, so a comment that says "no backdrop" does not trip the checks.
const stripComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

// The economy hooks define the tutorial actions.
const TUTORIAL_ACTION_OWNERS = ['hooks/useEconomy.ts', 'hooks/useGuestEconomy.ts', 'hooks/useAccountEconomy.ts'];
// The one place that grants the old new-player reward: the end of a guided match.
const GUIDED_NIGHT_REWARD_OWNER = 'hooks/useGuidedNightEnd.ts';

describe('no automatic guides', () => {
  it('removes the auto-opening guide components', () => {
    for (const path of [
      './components/OnboardingSpotlight.tsx',
      './components/OnboardingStageSpotlight.tsx',
      './components/GameControlsGuide.tsx',
    ]) {
      expect(existsSync(new URL(path, import.meta.url))).toBe(false);
    }
  });

  it('keeps every guide trigger out of App and the game screen', () => {
    for (const source of [read('./App.tsx'), read('./screens/GameScreen.tsx')]) {
      for (const trigger of [
        'OnboardingSpotlight',
        'OnboardingStageSpotlight',
        'GameControlsGuide',
        'setIsTutorialOpen',
        'tutorialSeen',
        'first-start-guide',
        'game-controls-guide',
        'skipTutorial',
        'finishTutorial',
      ]) {
        expect(source).not.toContain(trigger);
      }
    }
  });

  it('mounts no spotlight or tour component anywhere in the app', () => {
    const importers = productionSources
      .filter(({ source }) => /from ['"][^'"]*(?:Spotlight|Tour|ControlsGuide)['"]/.test(source))
      .map(({ path }) => path);
    expect(importers).toEqual([]);
  });

  it('never skips the tutorial, and only a finished guided match finishes it', () => {
    const skippers = productionSources
      .filter(({ path }) => !TUTORIAL_ACTION_OWNERS.some(owner => path.endsWith(owner)))
      .filter(({ source }) => /\bskipTutorial\b/.test(source))
      .map(({ path }) => path);
    expect(skippers).toEqual([]);
    const finishers = productionSources
      .filter(({ path }) => !TUTORIAL_ACTION_OWNERS.some(owner => path.endsWith(owner)))
      .filter(({ source }) => /\bfinishTutorial\b/.test(source))
      .map(({ path }) => path);
    expect(finishers).toEqual([GUIDED_NIGHT_REWARD_OWNER]);
    const owner = read(`./${GUIDED_NIGHT_REWARD_OWNER}`);
    expect(owner).toContain('GamePhase.GAME_OVER');
    expect(owner).toMatch(/if \(!guided \|\|/);
  });

  it('keeps CoachMark non-modal: no dialog, backdrop, dimming or focus steal', () => {
    const guideSources = productionSources.filter(({ path }) => /village\/(?:CoachMark\.tsx|useCoachMarks\.ts|coachMarks\.ts)$/.test(path));
    expect(guideSources).toHaveLength(3);
    for (const { source: raw } of guideSources) {
      const source = stripComments(raw);
      expect(source).not.toMatch(/role=["']dialog|aria-modal|AccessibleDialog|Drawer|createPortal|\.focus\(|autoFocus|inert/);
      expect(source).not.toMatch(/backdrop|overlay|dim|scrim|spotlight/i);
    }
    const css = stripComments(read('./styles/village/guide.css'));
    expect(css).not.toMatch(/position:\s*fixed|z-index|backdrop|--scrim|box-shadow:\s*0 0 0 9999/);
    expect(read('./components/village/CoachMark.tsx')).toContain('aria-live="polite"');
  });

  it('shows coach marks only in a match the player chose to guide', () => {
    const game = read('./screens/GameScreen.tsx');
    expect(game).toMatch(/useCoachMarks\(guided,/);
    expect(game).toContain('guided = false');
    // Nothing else in the app renders a CoachMark.
    const renderers = productionSources
      .filter(({ path, source }) => !path.includes('village/CoachMark') && /<CoachMark\b/.test(source))
      .map(({ path }) => path);
    expect(renderers).toEqual(['screens/GameScreen.tsx']);
  });

  it('dims nothing: no production markup adds a guide backdrop or dim layer', () => {
    const offenders = productionSources
      .filter(({ source }) => /className=["'`][^"'`]*(?:guide|coach|tour|onboarding)[\w-]*(?:backdrop|dim|overlay|mask)/i.test(source))
      .map(({ path }) => path);
    expect(offenders).toEqual([]);
  });
});
