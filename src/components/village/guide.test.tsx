import React from 'react';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { GamePhase, Role } from '../../types';
import StartGameFlow, { GuidedNightSwitch, createSinglePlayerConfirmation } from '../StartGameFlow';
import CoachMark, { CoachAnnouncer } from './CoachMark';
import {
  COACH_SLOTS, INITIAL_COACH_MEMORY, ROLE_COACH_LINES, coachLine, dismissCoach, stepCoach, turnOffCoach,
  type CoachMemory, type CoachState,
} from './coachMarks';
import {
  GUIDED_NIGHT_END_NOTE, defaultGuidedNight, guidedNightKey, readGuidedNight, writeGuidedNight,
} from './guidedNight';
import { settleGuidedNight } from '../../hooks/useGuidedNightEnd';

const memoryStorage = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    data,
  };
};

const me = (role: Role, extra: Partial<NonNullable<CoachState['me']>> = {}) => ({ id: 1, role, isAlive: true, canVote: true, ...extra });

const state = (partial: Partial<CoachState>): CoachState => ({
  phase: GamePhase.NIGHT_START,
  me: me(Role.VILLAGER),
  wolfKillId: null,
  currentSpeakerId: null,
  hasSpoken: false,
  selectedPlayerId: null,
  ...partial,
});

/** Runs the states in order and returns the mark shown after each one. */
const play = (states: CoachState[], start: CoachMemory = INITIAL_COACH_MEMORY) => {
  let memory = start;
  return states.map(next => {
    memory = stepCoach(memory, next);
    return memory.active;
  });
};

describe('Guided first night switch default', () => {
  it('is on for a player with no finished match and no stored choice, off after a finished match', () => {
    expect(defaultGuidedNight(null, false)).toBe(true);
    expect(defaultGuidedNight(null, true)).toBe(false);
  });

  it('follows the stored choice over the records', () => {
    expect(defaultGuidedNight('off', false)).toBe(false);
    expect(defaultGuidedNight('on', true)).toBe(true);
  });

  it('reads and writes per principal, and stores nothing without one', () => {
    const storage = memoryStorage();
    expect(readGuidedNight('guest-1', false, storage)).toBe(true);
    writeGuidedNight('guest-1', false, storage);
    expect(storage.data.get(guidedNightKey('guest-1'))).toBe('off');
    expect(guidedNightKey('guest-1')).toBe('aiwerewolf:guided-night:v1:guest-1');
    expect(readGuidedNight('guest-1', false, storage)).toBe(false);
    expect(readGuidedNight('guest-2', false, storage)).toBe(true);
    writeGuidedNight(null, true, storage);
    expect(storage.data.size).toBe(1);
  });

  it('renders a labelled switch with its sub line out of the name', () => {
    const html = renderToStaticMarkup(<GuidedNightSwitch checked onChange={() => undefined} />);
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toMatch(/<span class="terrace-guide__label">Guided first night<\/span>/);
    expect(html).toContain('aria-describedby="terrace-guide-line"');
    expect(html).toContain('Short hints during your first match. You can turn them off at any time.');
  });

  it('puts the switch and How to play on the Star Terrace', () => {
    const html = renderToStaticMarkup(
      <StartGameFlow onBackToLobby={() => undefined} onConfirm={() => undefined} principalId={null} hasFinishedMatch onOpenHowToPlay={() => undefined} />,
    );
    expect(html).toContain('aria-checked="false"');
    expect(html).toMatch(/>How to play</);
    expect(html).toContain('Start Game');
  });

  it('passes the choice to onConfirm beside the setup, not inside it', () => {
    const onConfirm = vi.fn();
    const confirm = createSinglePlayerConfirmation((setup) => onConfirm(setup));
    const setup = { mode: 'single', boardId: 'nine-player', difficulty: 'normal', expressionModel: 'multi-ai-model' };
    expect(confirm(setup)).toBe(true);
    expect(onConfirm.mock.calls[0][0]).not.toHaveProperty('guided');
    const source = readFileSync(new URL('../StartGameFlow.tsx', import.meta.url), 'utf8');
    expect(source).toContain('{ guided: guidedRef.current }');
  });
});

describe('coach mark sequencing', () => {
  it('shows the role first, then the wolf kill once a seat is touched, then the pack channel', () => {
    const wolf = me(Role.WEREWOLF);
    expect(play([
      state({ phase: GamePhase.NIGHT_WEREWOLVES, me: wolf }),
      state({ phase: GamePhase.NIGHT_WEREWOLVES, me: wolf }),
      state({ phase: GamePhase.NIGHT_WEREWOLVES, me: wolf, selectedPlayerId: 4 }),
      state({ phase: GamePhase.NIGHT_WEREWOLVES, me: wolf, selectedPlayerId: 4, wolfKillId: 4 }),
      state({ phase: GamePhase.NIGHT_SEER, me: wolf, wolfKillId: 4 }),
    ])).toEqual(['role', 'role', 'night', 'pack', null]);
  });

  it('keeps the role mark through nightfall, so a wolf still reads it before the kill hint', () => {
    const wolf = me(Role.WEREWOLF);
    expect(play([
      state({ phase: GamePhase.NIGHT_START, me: wolf }),
      state({ phase: GamePhase.NIGHT_WEREWOLVES, me: wolf }),
      state({ phase: GamePhase.NIGHT_WEREWOLVES, me: wolf, selectedPlayerId: 3 }),
    ])).toEqual(['role', 'role', 'night']);
  });

  it('moves the seer from the role to the check when the seer phase starts', () => {
    const seer = me(Role.SEER);
    expect(play([
      state({ phase: GamePhase.NIGHT_WEREWOLVES, me: seer }),
      state({ phase: GamePhase.NIGHT_SEER, me: seer }),
      state({ phase: GamePhase.NIGHT_WITCH, me: seer }),
    ])).toEqual(['role', 'night', null]);
  });

  it('keeps a villager on the role through the night, then speak and vote, each once', () => {
    const villager = me(Role.VILLAGER);
    const marks = play([
      state({ phase: GamePhase.NIGHT_START, me: villager }),
      state({ phase: GamePhase.NIGHT_WEREWOLVES, me: villager }),
      state({ phase: GamePhase.DAY_ANNOUNCE, me: villager }),
      state({ phase: GamePhase.DAY_DISCUSSION, me: villager, currentSpeakerId: 3 }),
      state({ phase: GamePhase.DAY_DISCUSSION, me: villager, currentSpeakerId: 1 }),
      state({ phase: GamePhase.DAY_DISCUSSION, me: villager, currentSpeakerId: 1, hasSpoken: true }),
      state({ phase: GamePhase.DAY_VOTING, me: villager }),
      state({ phase: GamePhase.NIGHT_START, me: villager }),
      state({ phase: GamePhase.DAY_DISCUSSION, me: villager, currentSpeakerId: 1 }),
      state({ phase: GamePhase.DAY_VOTING, me: villager }),
    ]);
    expect(marks).toEqual(['role', 'role', null, null, 'speak', null, 'vote', null, null, null]);
  });

  it('hides a mark when it is dismissed and shows the next one that is due', () => {
    const wolf = me(Role.WEREWOLF);
    let memory = stepCoach(INITIAL_COACH_MEMORY, state({ phase: GamePhase.NIGHT_WEREWOLVES, me: wolf }));
    expect(memory.active).toBe('role');
    memory = stepCoach(dismissCoach(memory), state({ phase: GamePhase.NIGHT_WEREWOLVES, me: wolf }));
    expect(memory.active).toBe('night');
  });

  it('"Turn off hints" stops every mark for the match', () => {
    let memory = stepCoach(INITIAL_COACH_MEMORY, state({}));
    memory = turnOffCoach(memory);
    expect(memory.active).toBeNull();
    expect(play([
      state({ phase: GamePhase.DAY_DISCUSSION, currentSpeakerId: 1 }),
      state({ phase: GamePhase.DAY_VOTING }),
    ], memory)).toEqual([null, null]);
  });

  it('shows nothing for a dead player who cannot act, or after the match', () => {
    const dead = me(Role.SEER, { isAlive: false, canVote: false });
    let memory = stepCoach({ ...INITIAL_COACH_MEMORY, seen: ['role'] }, state({ phase: GamePhase.NIGHT_SEER, me: dead }));
    expect(memory.active).toBeNull();
    memory = stepCoach(INITIAL_COACH_MEMORY, state({ phase: GamePhase.GAME_OVER }));
    expect(memory.active).toBeNull();
  });

  it('places each mark next to its control and has a line for every role', () => {
    expect(COACH_SLOTS).toEqual({ role: 'role', night: 'actions', pack: 'speech', speak: 'speech', vote: 'actions' });
    for (const role of Object.values(Role)) expect(ROLE_COACH_LINES[role]).toMatch(/^You are /);
    expect(coachLine('night', Role.WEREWOLF)).toContain('press Kill');
    expect(coachLine('night', Role.HUNTER)).toContain('press Shoot');
    expect(coachLine('vote', Role.VILLAGER)).toContain('press Vote');
  });
});

describe('CoachMark', () => {
  it('is a non-modal hint with a close button and "Turn off hints"', () => {
    const html = renderToStaticMarkup(
      <CoachMark id="vote" text="Tap a seat." arrow="down" onDismiss={() => undefined} onTurnOff={() => undefined} />,
    );
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Hint"');
    expect(html).toContain('aria-label="Close hint"');
    expect(html).toMatch(/>Turn off hints</);
    expect(html).toContain('data-arrow="down"');
    expect(html).not.toMatch(/dialog|aria-modal|backdrop|tabindex="-1"/);
  });

  it('announces politely from an always-mounted region', () => {
    expect(renderToStaticMarkup(<CoachAnnouncer text="Tap a seat." />)).toBe('<p class="sr-only" aria-live="polite">Tap a seat.</p>');
  });
});

describe('end of a guided match', () => {
  const economy = (tutorialSeen: boolean) => ({ state: { tutorialSeen }, finishTutorial: vi.fn() });
  const over = { principalId: 'guest-1', guided: true, phase: GamePhase.GAME_OVER, winner: 'VILLAGERS' };

  it('grants the new-player reward once and turns the switch off for next time', () => {
    const storage = memoryStorage();
    const handled = { current: false };
    const wallet = economy(false);
    expect(settleGuidedNight(handled, { ...over, economy: wallet }, storage)).toBe(true);
    expect(settleGuidedNight(handled, { ...over, economy: wallet }, storage)).toBe(false);
    expect(wallet.finishTutorial).toHaveBeenCalledTimes(1);
    expect(storage.data.get(guidedNightKey('guest-1'))).toBe('off');
  });

  it('does not grant again when the reward was already earned, and skips unguided matches', () => {
    const seen = economy(true);
    settleGuidedNight({ current: false }, { ...over, economy: seen }, memoryStorage());
    expect(seen.finishTutorial).not.toHaveBeenCalled();
    const unguided = economy(false);
    expect(settleGuidedNight({ current: false }, { ...over, guided: false, economy: unguided }, memoryStorage())).toBe(false);
    expect(unguided.finishTutorial).not.toHaveBeenCalled();
  });

  it('resets in the lobby so the next guided match is handled', () => {
    const handled = { current: true };
    settleGuidedNight(handled, { ...over, phase: GamePhase.LOBBY, economy: economy(true) }, memoryStorage());
    expect(handled.current).toBe(false);
  });

  it('says the closing line', () => {
    expect(GUIDED_NIGHT_END_NOTE).toBe('That was one night the armillary foretold. Every match is another.');
  });
});
