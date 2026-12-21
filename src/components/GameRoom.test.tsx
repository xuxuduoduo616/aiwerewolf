import React from 'react';
import { readFileSync } from 'node:fs';
import postcss, { type AtRule, type Rule } from 'postcss';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import GameRoom, { bindResponsiveRoomScrollReset, GamePlayerSeat, LOW_TIME_SECONDS, MatchTimer, isLowTime } from './GameRoom';

class ControlledMediaQuery {
  matches: boolean;
  private readonly listeners = new Set<(event: { matches: boolean }) => void>();

  constructor(matches: boolean) {
    this.matches = matches;
  }

  addEventListener(_type: 'change', listener: (event: { matches: boolean }) => void) {
    this.listeners.add(listener);
  }

  removeEventListener(_type: 'change', listener: (event: { matches: boolean }) => void) {
    this.listeners.delete(listener);
  }

  setMatches(matches: boolean) {
    this.matches = matches;
    this.listeners.forEach(listener => listener({ matches }));
  }

  get listenerCount() {
    return this.listeners.size;
  }
}

class ControlledAnimationFrames {
  private nextId = 1;
  private readonly callbacks = new Map<number, FrameRequestCallback>();
  readonly cancelled: number[] = [];

  request = (callback: FrameRequestCallback) => {
    const id = this.nextId;
    this.nextId += 1;
    this.callbacks.set(id, callback);
    return id;
  };

  cancel = (id: number) => {
    this.cancelled.push(id);
    this.callbacks.delete(id);
  };

  flush() {
    const queued = [...this.callbacks.entries()];
    this.callbacks.clear();
    queued.forEach(([, callback]) => callback(0));
  }

  get pendingCount() {
    return this.callbacks.size;
  }
}

const responsiveCss = readFileSync(new URL('../styles/game-responsive.css', import.meta.url), 'utf8');
const legacyCss = readFileSync(new URL('../../index.css', import.meta.url), 'utf8');
// The in-game board moved from App into the lazy GameScreen.
const appSource = readFileSync(new URL('../screens/GameScreen.tsx', import.meta.url), 'utf8');
const renderedGameRoom = renderToStaticMarkup(
  <GameRoom header={<header>Round header</header>} sidebar={<aside>Game log</aside>} boardLabel="Game board">
    <div>Actions</div>
  </GameRoom>,
);
const renderedGameRoomClassAttribute = renderedGameRoom.match(/^<div class="([^"]+)"/);
if (!renderedGameRoomClassAttribute) throw new Error('GameRoom must render a classed root element');
const renderedGameRoomClasses = new Set(renderedGameRoomClassAttribute[1].split(/\s+/));

const mediaAppliesAtWidth = (rule: Rule, width: number): boolean => {
  const parent = rule.parent;
  if (parent?.type !== 'atrule' || (parent as AtRule).name !== 'media') return true;

  const query = (parent as AtRule).params;
  const minWidth = query.match(/min-width:\s*(\d+)px/);
  const maxWidth = query.match(/max-width:\s*(\d+)px/);
  if (minWidth && width < Number(minWidth[1])) return false;
  if (maxWidth && width > Number(maxWidth[1])) return false;
  return true;
};

const matchesGameStage = (selector: string): boolean => {
  const normalized = selector.trim();
  return normalized === '.seat-stage' || normalized === '.game-room .seat-stage';
};

const matchesGameRoom = (selector: string): boolean => {
  const normalized = selector.trim();
  if (!/^(?:\.[a-zA-Z0-9_-]+)+$/.test(normalized)) return false;

  const requiredClasses = normalized.match(/\.([a-zA-Z0-9_-]+)/g) ?? [];
  return requiredClasses.every(classSelector => renderedGameRoomClasses.has(classSelector.slice(1)));
};

const matchesGameRoomHeader = (selector: string): boolean => selector.trim() === '.game-room-header';

const matchesWolfChannel = (selector: string): boolean => {
  const normalized = selector.trim();
  return normalized === '.wolf-channel' || normalized === '.game-room .wolf-channel';
};

const selectorSpecificity = (selector: string): number =>
  (selector.match(/\.[a-zA-Z0-9_-]+/g) ?? []).length;

const effectiveCascade = (
  width: number,
  matchesSelector: (selector: string) => boolean,
): Record<string, string> => {
  // App imports responsive CSS before src/index.tsx imports legacy index.css.
  // Resolve that production order so an equal-specificity late rule regresses.
  const root = postcss.parse(`${responsiveCss}\n${legacyCss}`);
  const winners = new Map<string, { specificity: number; order: number; value: string }>();
  let order = 0;

  root.walkRules(rule => {
    order += 1;
    if (!mediaAppliesAtWidth(rule, width)) return;
    const selectors = rule.selectors.filter(matchesSelector);
    if (selectors.length === 0) return;
    const specificity = Math.max(...selectors.map(selectorSpecificity));

    rule.walkDecls(declaration => {
      const declarations = declaration.prop === 'overflow'
        ? [
            ['overflow', declaration.value],
            ['overflow-x', declaration.value.split(/\s+/)[0]],
            ['overflow-y', declaration.value.split(/\s+/)[1] ?? declaration.value.split(/\s+/)[0]],
          ] as const
        : [[declaration.prop, declaration.value]] as const;

      declarations.forEach(([property, value]) => {
        const current = winners.get(property);
        if (!current || specificity > current.specificity || (specificity === current.specificity && order >= current.order)) {
          winners.set(property, { specificity, order, value });
        }
      });
    });
  });

  return Object.fromEntries([...winners].map(([property, winner]) => [property, winner.value]));
};

const effectiveStageCascade = (width: number): Record<string, string> =>
  effectiveCascade(width, matchesGameStage);

const effectiveWolfChannelCascade = (width: number): Record<string, string> =>
  effectiveCascade(width, matchesWolfChannel);

const matchesSpeechConsole = (selector: string): boolean => {
  const normalized = selector.trim();
  return normalized === '.center-console'
    || normalized === '.game-room .center-console.game-action-console:has(.game-speech-presets)';
};

const finalTwelvePlayerSeatRect = (index: number, shoulderRadius: number) => {
  const angle = -90 + (360 / 12) * index;
  const radians = (angle * Math.PI) / 180;
  const isShoulderSeat = [2, 4, 8, 10].includes(index);
  const verticalRadius = isShoulderSeat ? shoulderRadius : 37;
  const centerX = ((50 + 42 * Math.cos(radians)) / 100) * 1068;
  const centerY = ((50 + verticalRadius * Math.sin(radians)) / 100) * 804;
  return {
    left: centerX - 54,
    right: centerX + 54,
    top: centerY - 80,
    bottom: centerY + 80,
  };
};

const intersectingSeatPairs = (shoulderRadius: number): string[] => {
  const seats = Array.from({ length: 12 }, (_, index) => finalTwelvePlayerSeatRect(index, shoulderRadius));
  const intersections: string[] = [];
  for (let leftIndex = 0; leftIndex < seats.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < seats.length; rightIndex += 1) {
      const left = seats[leftIndex];
      const right = seats[rightIndex];
      const overlapWidth = Math.min(left.right, right.right) - Math.max(left.left, right.left);
      const overlapHeight = Math.min(left.bottom, right.bottom) - Math.max(left.top, right.top);
      if (overlapWidth > 1 && overlapHeight > 1) intersections.push(`${leftIndex + 1}/${rightIndex + 1}`);
    }
  }
  return intersections;
};

const dynamicPlayerRect = (index: number, total: number) => {
  const angle = -90 + (360 / total) * index;
  const radians = (angle * Math.PI) / 180;
  const centerX = 16 + ((50 + 42 * Math.cos(radians)) / 100) * 1068;
  const centerY = 80 + ((50 + 37 * Math.sin(radians)) / 100) * 804;
  const halfHeight = index === 0 ? 68 : 66;
  return {
    left: centerX - 54,
    right: centerX + 54,
    top: centerY - halfHeight,
    bottom: centerY + halfHeight,
  };
};

const centeredConsoleRect = (width: number, height: number) => ({
  left: 550 - width / 2,
  right: 550 + width / 2,
  top: 482 - height / 2,
  bottom: 482 + height / 2,
});

const intersectingDynamicPlayers = (total: number, consoleWidth: number, consoleHeight: number): number[] => {
  const consoleRect = centeredConsoleRect(consoleWidth, consoleHeight);
  return Array.from({ length: total }, (_, index) => ({ index, rect: dynamicPlayerRect(index, total) }))
    .filter(({ rect }) => {
      const overlapWidth = Math.min(rect.right, consoleRect.right) - Math.max(rect.left, consoleRect.left);
      const overlapHeight = Math.min(rect.bottom, consoleRect.bottom) - Math.max(rect.top, consoleRect.top);
      return overlapWidth > 1 && overlapHeight > 1;
    })
    .map(({ index }) => index + 1);
};

describe('GameRoom responsive layout contract', () => {
  it('renders named board, desktop seat coordinates, and persistent sidebar regions', () => {
    const markup = renderToStaticMarkup(
      <GameRoom
        header={<header>Round header</header>}
        sidebar={<aside>Game log</aside>}
        boardLabel="Werewolf seats and action console"
      >
        <GamePlayerSeat desktopStyle={{ left: '50%', top: '12%', transform: 'translate(-50%, -50%)' }}>
          <button type="button">Seat 1</button>
        </GamePlayerSeat>
        <div className="center-console game-action-console">Actions</div>
      </GameRoom>,
    );

    expect(markup).toContain('class="game-room sketch-scene');
    expect(markup).toContain('class="game-room-layout"');
    expect(markup).toContain('class="game-room-main"');
    expect(markup).toContain('class="game-room-board"');
    expect(markup).toContain('aria-label="Werewolf seats and action console"');
    expect(markup).toContain('class="game-player-seat"');
    expect(markup).toContain('left:50%');
    expect(markup).toContain('<aside>Game log</aside>');
  });

  it('defines exact desktop/tablet/mobile tiers and removes absolute seats below desktop', () => {
    const css = responsiveCss;

    expect(css).toContain('@media (min-width: 1024px)');
    expect(css).toContain('@media (max-width: 1023px)');
    expect(css).toContain('@media (max-width: 640px)');
    expect(css).toMatch(/\.game-player-seat\s*\{[\s\S]*?position:\s*static !important;[\s\S]*?transform:\s*none !important;/);
    expect(css).toMatch(/\.center-console\.game-action-console\s*\{[\s\S]*?position:\s*relative;[\s\S]*?grid-column:\s*1 \/ -1;[\s\S]*?width:\s*100%;/);
    expect(css).toContain('grid-template-columns: repeat(4, minmax(0, 1fr))');
    expect(css).toContain('grid-template-columns: repeat(3, minmax(0, 1fr))');
    expect(css).toContain('overflow-y: auto');
  });

  it.each([
    [390, 'repeat(3, minmax(0, 1fr))'],
    [768, 'repeat(4, minmax(0, 1fr))'],
  ] as const)('wins the production CSS cascade with a normal-flow stage at %ipx', (width, columns) => {
    const stage = effectiveStageCascade(width);

    expect(stage.position).toBe('relative');
    expect(stage.inset).toBe('auto');
    expect(stage.display).toBe('grid');
    expect(stage.overflow).toBe('visible');
    expect(stage['grid-template-columns']).toBe(columns);
  });

  it.each([390, 768])(
    'keeps the sticky header and normal-flow stage in the same bounded scroll container at %ipx',
    width => {
      const room = effectiveCascade(width, matchesGameRoom);
      const header = effectiveCascade(width, matchesGameRoomHeader);
      const stage = effectiveStageCascade(width);

      expect(matchesGameRoom('.game-room')).toBe(true);
      expect(matchesGameRoom('.sketch-scene')).toBe(true);
      expect(matchesGameRoom('.game-room.sketch-scene')).toBe(true);
      expect(matchesGameRoom('.sketch-scene.login-page')).toBe(false);
      expect(matchesGameRoom('.sketch-scene::before')).toBe(false);
      expect(room.height).toBe('100dvh');
      expect(room['overflow-x']).toBe('hidden');
      expect(room['overflow-y']).toBe('auto');
      expect(room['overflow-anchor']).toBe('none');
      expect(header.position).toBe('sticky');
      expect(header.top).toBe('0');
      expect(stage.position).toBe('relative');
    },
  );

  it('resets only the room once after each desktop-to-responsive layout crossing', () => {
    const mediaQuery = new ControlledMediaQuery(false);
    const frames = new ControlledAnimationFrames();
    const room = { scrollTop: 91 };
    const unrelatedWindowScroll = { scrollTop: 17 };
    const unrelatedDocumentScroll = { scrollTop: 23 };
    const cleanup = bindResponsiveRoomScrollReset(room, mediaQuery, frames.request, frames.cancel);

    expect(mediaQuery.listenerCount).toBe(1);
    expect(frames.pendingCount).toBe(0);

    mediaQuery.setMatches(true);
    expect(room.scrollTop).toBe(91);
    expect(frames.pendingCount).toBe(1);
    mediaQuery.setMatches(true);
    expect(frames.pendingCount).toBe(1);
    frames.flush();
    expect(room.scrollTop).toBe(0);

    room.scrollTop = 48;
    mediaQuery.setMatches(true);
    mediaQuery.setMatches(true);
    expect(frames.pendingCount).toBe(0);
    expect(room.scrollTop).toBe(48);

    mediaQuery.setMatches(false);
    mediaQuery.setMatches(false);
    mediaQuery.setMatches(true);
    expect(frames.pendingCount).toBe(1);
    frames.flush();
    expect(room.scrollTop).toBe(0);
    expect(unrelatedWindowScroll.scrollTop).toBe(17);
    expect(unrelatedDocumentScroll.scrollTop).toBe(23);

    cleanup();
    expect(mediaQuery.listenerCount).toBe(0);
  });

  it('does not reset an initial responsive room or ordinary responsive scrolling', () => {
    const mediaQuery = new ControlledMediaQuery(true);
    const frames = new ControlledAnimationFrames();
    const room = { scrollTop: 64 };
    const cleanup = bindResponsiveRoomScrollReset(room, mediaQuery, frames.request, frames.cancel);

    expect(frames.pendingCount).toBe(0);
    mediaQuery.setMatches(true);
    room.scrollTop = 120;
    mediaQuery.setMatches(true);
    frames.flush();
    expect(room.scrollTop).toBe(120);

    cleanup();
  });

  it('removes its listener and cancels pending work without a stale mutation', () => {
    const mediaQuery = new ControlledMediaQuery(false);
    const frames = new ControlledAnimationFrames();
    const room = { scrollTop: 77 };
    const cleanup = bindResponsiveRoomScrollReset(room, mediaQuery, frames.request, frames.cancel);

    mediaQuery.setMatches(true);
    expect(frames.pendingCount).toBe(1);
    cleanup();
    expect(mediaQuery.listenerCount).toBe(0);
    expect(frames.pendingCount).toBe(0);
    expect(frames.cancelled).toEqual([1]);

    frames.flush();
    mediaQuery.setMatches(false);
    mediaQuery.setMatches(true);
    expect(room.scrollTop).toBe(77);
    expect(frames.pendingCount).toBe(0);
  });

  it('uses a two-column normal-flow stage at 200% mobile effective width', () => {
    const stage = effectiveStageCascade(195);

    expect(stage.position).toBe('relative');
    expect(stage.overflow).toBe('visible');
    expect(stage['grid-template-columns']).toBe('repeat(2, minmax(0, 1fr))');
  });

  it('keeps the narrow-screen wolf channel in flow instead of covering actions', () => {
    const wolfChannel = effectiveWolfChannelCascade(390);

    expect(wolfChannel.position).toBe('relative');
    expect(wolfChannel.left).toBe('auto');
    expect(wolfChannel.bottom).toBe('auto');
    expect(wolfChannel.width).toBe('100%');
    expect(wolfChannel['max-height']).toBe('none');
  });

  it('keeps the desktop stage as the absolute clipped seat ring', () => {
    const stage = effectiveStageCascade(1440);

    expect(stage.position).toBe('absolute');
    expect(stage.inset).toBe('16px');
    expect(stage.overflow).toBe('hidden');
  });

  it('separates the four final-state 12-player shoulder-seat intersections', () => {
    expect(intersectingSeatPairs(37)).toEqual(['3/4', '4/5', '9/10', '10/11']);
    expect(intersectingSeatPairs(40.5)).toEqual([]);
    expect(appSource).toContain("total === 12 && [2, 4, 8, 10].includes(index)");
    expect(appSource).toContain('isFinalTwelvePlayerShoulderSeat ? 40.5 : 37');
  });

  it('keeps Return to the village above 44px during the scaled victory intro', () => {
    expect(appSource).toContain('variant="seal" onClick={returnToLobby} className="mt-5 game-return-button"');
    expect(responsiveCss).toMatch(/\.game-room \.game-return-button\s*\{[\s\S]*?min-height:\s*49px;/);
    const returnTarget = effectiveCascade(1440, selector => selector.trim() === '.game-room .game-return-button' || selector.trim() === '.action-button');
    expect(returnTarget['min-height']).toBe('49px');
    expect(49 * 0.9).toBeGreaterThanOrEqual(43.5);
  });

  it('compacts only the complete desktop speech composition away from the 12-player ring', () => {
    expect(intersectingDynamicPlayers(12, 420, 462)).toEqual([1, 2, 6, 8, 12]);
    expect(intersectingDynamicPlayers(12, 420, 478)).toEqual([1, 2, 6, 7, 8, 12]);
    expect(intersectingDynamicPlayers(12, 336, 440)).toEqual([]);
    expect(intersectingDynamicPlayers(9, 336, 424)).toEqual([]);

    const desktopSpeechConsole = effectiveCascade(1440, matchesSpeechConsole);
    const responsiveSpeechConsole = effectiveCascade(768, matchesSpeechConsole);
    expect(desktopSpeechConsole.width).toBe('336px');
    expect(responsiveSpeechConsole.width).toBe('min(390px, 54vw)');
    expect(responsiveCss).toMatch(/\.game-room \.game-speech-presets\s*\{[\s\S]*?flex-wrap:\s*wrap;/);
  });
});

describe('match countdown low-time cue', () => {
  it('starts at ten seconds, never while paused', () => {
    expect(LOW_TIME_SECONDS).toBe(10);
    expect(isLowTime(11, false)).toBe(false);
    expect(isLowTime(10, false)).toBe(true);
    expect(isLowTime(1, false)).toBe(true);
    expect(isLowTime(0, false)).toBe(true);
    expect(isLowTime(5, true)).toBe(false);
    expect(isLowTime(null, false)).toBe(false);
  });

  it('changes shape and weight, not just colour, and keeps the timer-pill hook', () => {
    const steady = renderToStaticMarkup(<MatchTimer seconds={44} paused={false} />);
    const low = renderToStaticMarkup(<MatchTimer seconds={9} paused={false} />);
    expect(steady).toMatch(/^<div class="timer-pill">/);
    expect(steady).toContain('lucide-clock');
    expect(low).toMatch(/^<div class="timer-pill timer-pill--low" data-low-time="true">/);
    expect(low).toContain('lucide-hourglass');
    expect(low.replace(/<[^>]+>/g, '')).toBe('9s');

    const lowRule = responsiveCss.match(/\.game-room \.timer-pill\.timer-pill--low\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(lowRule).toContain('var(--danger)');
    expect(lowRule).toContain('var(--stroke)');
    expect(lowRule).toContain('font-weight: 600');
  });

  it('pulses at most once per second and not at all under reduced motion', () => {
    expect(responsiveCss).toMatch(/\.timer-pill--low \.timer-pill__value\s*\{\s*animation: timer-low-tick var\(--dur-panel\) var\(--ease-ink\);\s*\}/);
    expect(responsiveCss).not.toMatch(/timer-low-tick[^;]*infinite/);
    expect(responsiveCss).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*html:not\(\[data-motion='full'\]\) \.game-room \.timer-pill--low \.timer-pill__value \{ animation: none; \}/);
    expect(responsiveCss).toContain("html[data-motion='reduced'] .game-room .timer-pill--low .timer-pill__value");
    expect(appSource).not.toContain("' urgent'");
    expect(appSource.match(/<MatchTimer seconds=/g)).toHaveLength(3);
  });

  it('renders no lobby or economy toast inside the game room', () => {
    expect(appSource).not.toContain('economy-global-feedback');
    expect(appSource).not.toMatch(/\{economyFeedback/);
  });
});

describe('night phases stay night in Village Day', () => {
  const tokens = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8');
  it('re-declares the night colours for a night-phase game room under Village Day', () => {
    const block = tokens.match(/:root\[data-village-time='day'\] :is\(\.game-room\[data-time='night'\][^{]*\{([^}]*)\}/)?.[1] ?? '';
    const night = tokens.match(/:root \{[\s\S]*?--surface-page: (#[0-9a-f]+);[\s\S]*?--text-strong: (#[0-9a-f]+);[\s\S]*?--focus: (#[0-9a-f]+);/);
    expect(night).not.toBeNull();
    expect(block).toContain(`--surface-page: ${night?.[1]};`);
    expect(block).toContain(`--text-strong: ${night?.[2]};`);
    expect(block).toContain(`--focus: ${night?.[3]};`);
  });
});

