import { GamePhase, Role } from '../../types';
import { forPointer, type PointerKind } from '../../hooks/pointerKind';

/**
 * Coach marks for a guided match: which one line to show, derived only from
 * the game screen's existing state. Pure, so the sequencing is tested here and
 * the engine and AI never know a guide exists.
 */
export type CoachMomentId = 'role' | 'night' | 'pack' | 'speak' | 'vote';

/** Where a mark sits in the phase panel: next to the control it explains. */
export type CoachSlot = 'role' | 'actions' | 'speech';

export const COACH_ORDER: readonly CoachMomentId[] = ['role', 'night', 'pack', 'speak', 'vote'];

const HUMAN_ID = 1;

export interface CoachState {
  phase: GamePhase;
  me: { id: number; role: Role; isAlive: boolean; canVote: boolean } | null | undefined;
  wolfKillId: number | null;
  currentSpeakerId: number | null;
  hasSpoken: boolean;
  selectedPlayerId: number | null;
  /** The player's vote is in for the vote now running. */
  hasVoted?: boolean;
}

export interface CoachMemory {
  active: CoachMomentId | null;
  /** The phase the active mark appeared in. */
  shownPhase: GamePhase | null;
  /** The seat selection when the active mark appeared. */
  shownSelection: number | null;
  /** Every mark shown this match; each shows once. */
  seen: readonly CoachMomentId[];
  /** "Turn off hints": no more marks this match. */
  off: boolean;
}

export const INITIAL_COACH_MEMORY: CoachMemory = {
  active: null, shownPhase: null, shownSelection: null, seen: [], off: false,
};

const isDay = (phase: GamePhase) => phase.startsWith('DAY_');

/** The night action that needs the player right now, if any. */
const needsNightAction = ({ phase, me, wolfKillId }: CoachState): boolean => {
  if (!me?.isAlive) return phase === GamePhase.DAY_HUNTER_SHOT && me?.role === Role.HUNTER;
  switch (phase) {
    case GamePhase.NIGHT_WEREWOLVES: return me.role === Role.WEREWOLF && wolfKillId === null;
    case GamePhase.NIGHT_SEER: return me.role === Role.SEER;
    case GamePhase.NIGHT_WITCH: return me.role === Role.WITCH;
    case GamePhase.DAY_HUNTER_SHOT: return me.role === Role.HUNTER;
    default: return false;
  }
};

export const isCoachMomentLive = (id: CoachMomentId, state: CoachState): boolean => {
  const { phase, me } = state;
  if (!me || phase === GamePhase.GAME_OVER || phase === GamePhase.LOBBY || phase === GamePhase.LOGIN) return false;
  switch (id) {
    case 'role': return true;
    case 'night': return needsNightAction(state);
    case 'pack': return phase === GamePhase.NIGHT_WEREWOLVES && me.role === Role.WEREWOLF && me.isAlive && state.wolfKillId !== null;
    case 'speak': return phase === GamePhase.DAY_DISCUSSION && state.currentSpeakerId === HUMAN_ID && !state.hasSpoken;
    case 'vote': return phase === GamePhase.DAY_VOTING && me.isAlive && me.canVote && !state.hasVoted;
  }
};

/** Whether the active mark is done: the player did the thing, or the moment passed. */
const isFinished = (memory: CoachMemory, state: CoachState): boolean => {
  const { active, shownPhase } = memory;
  if (!active) return true;
  if (active === 'role') {
    const phaseMoved = state.phase !== shownPhase;
    // The player touched a seat, the day has begun, or a later moment arrived in a new phase.
    if (state.selectedPlayerId !== null && state.selectedPlayerId !== memory.shownSelection) return true;
    if (phaseMoved && isDay(state.phase)) return true;
    return phaseMoved && COACH_ORDER.slice(1).some(id => isCoachMomentLive(id, state));
  }
  return state.phase !== shownPhase || !isCoachMomentLive(active, state);
};

/** One step: finish the active mark if it is done, then show the first live, unseen one. */
export const stepCoach = (memory: CoachMemory, state: CoachState): CoachMemory => {
  if (memory.off) return memory.active ? { ...memory, active: null } : memory;
  // Nightfall is a beat, not a moment: the role mark re-anchors to the first real night phase.
  if (memory.active === 'role' && memory.shownPhase === GamePhase.NIGHT_START && state.phase !== GamePhase.NIGHT_START
    && !isDay(state.phase) && state.selectedPlayerId === memory.shownSelection) {
    return { ...memory, shownPhase: state.phase };
  }
  if (memory.active && !isFinished(memory, state)) return memory;
  const next = COACH_ORDER.find(id => !memory.seen.includes(id) && isCoachMomentLive(id, state)) ?? null;
  if (next === null) return memory.active ? { ...memory, active: null, shownPhase: null, shownSelection: null } : memory;
  return {
    ...memory,
    active: next,
    shownPhase: state.phase,
    shownSelection: state.selectedPlayerId,
    seen: [...memory.seen, next],
  };
};

export const dismissCoach = (memory: CoachMemory): CoachMemory => ({ ...memory, active: null, shownPhase: null, shownSelection: null });
export const turnOffCoach = (memory: CoachMemory): CoachMemory => ({ ...dismissCoach(memory), off: true });

export const COACH_SLOTS: Record<CoachMomentId, CoachSlot> = {
  role: 'role', night: 'actions', pack: 'speech', speak: 'speech', vote: 'actions',
};

/** One sentence per role, from what the engine lets each role do. */
export const ROLE_COACH_LINES: Record<Role, string> = {
  [Role.WEREWOLF]: 'You are a Werewolf: each night your pack chooses one player to kill; by day, pass as a villager.',
  [Role.VILLAGER]: 'You are a Villager: no power at night, so listen to the speeches and vote out the wolves.',
  [Role.SEER]: 'You are the Seer: each night you learn whether one player is a werewolf.',
  [Role.WITCH]: 'You are the Witch: one potion saves the wolves’ victim, one poisons a player, each once per match.',
  [Role.HUNTER]: 'You are the Hunter: if you die, except by poison, you shoot one player on your way out.',
  [Role.IDIOT]: 'You are the Idiot: if the village exiles you, you reveal yourself and live, but lose your vote.',
};

const NIGHT_COACH_LINES: Partial<Record<Role, string>> = {
  [Role.WEREWOLF]: 'Tap a player’s seat to choose tonight’s victim, then press Kill.',
  [Role.SEER]: 'Tap a player’s seat, then press Check to learn if they are a werewolf.',
  [Role.WITCH]: 'Press Save to heal tonight’s victim, tap a seat and press Poison, or press Pass.',
  [Role.HUNTER]: 'Tap a player’s seat, then press Shoot to take them with you.',
};

export const PACK_COACH_LINE = 'Only your pack reads this channel. Plan the day together, or press Skip night chat.';
export const SPEAK_COACH_LINE = 'Your turn: type, use the mic, or tap a ready line, then press Send. Silence passes the turn when time runs out.';
export const VOTE_COACH_LINE = 'Tap the seat of the player you suspect most, then press Vote to exile them.';

const touchCoachLine = (id: CoachMomentId, role: Role): string => {
  switch (id) {
    case 'role': return ROLE_COACH_LINES[role];
    case 'night': return NIGHT_COACH_LINES[role] ?? ROLE_COACH_LINES[role];
    case 'pack': return PACK_COACH_LINE;
    case 'speak': return SPEAK_COACH_LINE;
    case 'vote': return VOTE_COACH_LINE;
  }
};

/** The line for a mark, worded for the player's pointer ("tap" on touch, "click" with a mouse). */
export const coachLine = (id: CoachMomentId, role: Role, pointer: PointerKind = 'coarse'): string =>
  forPointer(touchCoachLine(id, role), pointer);
