import { GamePhase, type Camp, type GameLog, type Winner } from '../types';
import { isCoachMomentLive, type CoachSlot, type CoachState } from '../components/village/coachMarks';

/**
 * Pure, view-only derivations for the match screen. They read state the game
 * already exposes and never decide anything the engine owns.
 */

/** The lines runFinishVote logs for the player the moment the vote is taken. */
const HUMAN_VOTE_LINE = /^You (voted Player \d+\.|have no vote or abstained\.)$/;

/**
 * Whether the player's vote is in for the vote now running: a human vote line
 * among the logs of the current, unbroken run of DAY_VOTING entries.
 */
export const hasCastVote = (phase: GamePhase, logs: readonly Pick<GameLog, 'phase' | 'message'>[]): boolean => {
  if (phase !== GamePhase.DAY_VOTING) return false;
  for (let index = logs.length - 1; index >= 0; index -= 1) {
    const log = logs[index];
    if (log.phase !== GamePhase.DAY_VOTING) return false;
    if (HUMAN_VOTE_LINE.test(log.message)) return true;
  }
  return false;
};

export const VOTE_CAST_LINE = 'Your vote is cast. The others are deciding…';
export const NO_VOTE_LINE = 'You cast no vote. The others are deciding…';

/** The waiting line; a player who is out, or ran out of time, is not told they voted. */
export const voteWaitingLine = (logs: readonly Pick<GameLog, 'message'>[]): string => {
  const last = [...logs].reverse().find(log => HUMAN_VOTE_LINE.test(log.message));
  return last?.message.startsWith('You voted') ? VOTE_CAST_LINE : NO_VOTE_LINE;
};

/**
 * The control that needs the player now, if any: the speech box on their turn
 * or in the pack's night chat, the action row for a night action or the vote.
 */
export const activeControlSlot = (state: CoachState & { hasVoted?: boolean }): Exclude<CoachSlot, 'role'> | null => {
  if (isCoachMomentLive('speak', state) || isCoachMomentLive('pack', state)) return 'speech';
  if (isCoachMomentLive('night', state)) return 'actions';
  if (isCoachMomentLive('vote', state) && !state.hasVoted) return 'actions';
  return null;
};

/**
 * What to bring into view and when: a new key means a new turn, action, vote
 * or hint. The key stays the same for the whole turn, so a player scrolling
 * away mid-turn is never pulled back.
 */
export const revealKey = (
  phase: GamePhase,
  round: number,
  slot: CoachSlot | null,
  coachId: string | null,
): string | null => (slot ? `${phase}:${round}:${slot}:${coachId ?? ''}` : null);

/** Brings a control into view without moving it more than needed. */
export const revealControl = (element: Pick<HTMLElement, 'scrollIntoView'> | null, reducedMotion: boolean): void => {
  element?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reducedMotion ? 'auto' : 'smooth' });
};

export interface GameOverCopy {
  title: string;
  /** One seal glyph for the winning side; never a trophy. */
  glyph: string;
  line: string;
  /** Whether the player's side won; null when the player has no seat. */
  playerWon: boolean | null;
}

const SIDE_OF: Record<Camp, Exclude<Winner, null>> = { WEREWOLF: 'WEREWOLVES', VILLAGE: 'VILLAGERS' };

export const GAME_OVER_LOSS_LINE = 'The night is over. You wake in your lodging.';
export const GAME_OVER_WIN_LINE = 'The night is over. Your side holds the village at dawn.';

export const gameOverCopy = (winner: Exclude<Winner, null>, camp: Camp | null | undefined): GameOverCopy => {
  const playerWon = camp ? SIDE_OF[camp] === winner : null;
  return {
    title: winner === 'WEREWOLVES' ? 'Werewolves Win' : 'Village Wins',
    glyph: winner === 'WEREWOLVES' ? '狼' : '民',
    line: playerWon ? GAME_OVER_WIN_LINE : GAME_OVER_LOSS_LINE,
    playerWon,
  };
};

/** "You were the Witch. The match ended in round 3." */
export const matchSummaryLine = (roleLabel: string | null, round: number): string => {
  const rounds = `The match ended in round ${Math.max(1, round)}.`;
  return roleLabel ? `You were the ${roleLabel}. ${rounds}` : rounds;
};
