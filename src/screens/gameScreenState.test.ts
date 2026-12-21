import { describe, expect, it, vi } from 'vitest';
import { GamePhase, Role } from '../types';
import { INITIAL_COACH_MEMORY, stepCoach, type CoachState } from '../components/village/coachMarks';
import { voteCount } from '../components/VoteSummary';
import {
  GAME_OVER_LOSS_LINE, GAME_OVER_WIN_LINE, activeControlSlot, gameOverCopy, hasCastVote, matchSummaryLine,
  NO_VOTE_LINE, VOTE_CAST_LINE, revealControl, revealKey, voteWaitingLine,
} from './gameScreenState';

const me = { id: 1, role: Role.VILLAGER, isAlive: true, canVote: true };
const state = (over: Partial<CoachState> = {}): CoachState => ({
  phase: GamePhase.DAY_VOTING, me, wolfKillId: null, currentSpeakerId: null, hasSpoken: false, selectedPlayerId: null, ...over,
});
const log = (phase: GamePhase, message: string) => ({ phase, message });

describe('vote cast (waiting state)', () => {
  it('is cast once the player\'s vote line is logged in the running vote', () => {
    const logs = [log(GamePhase.DAY_DISCUSSION, 'Discussion ended. Voting starts.'), log(GamePhase.DAY_VOTING, 'You voted Player 2.')];
    expect(hasCastVote(GamePhase.DAY_VOTING, logs)).toBe(true);
    expect(hasCastVote(GamePhase.DAY_VOTING, [log(GamePhase.DAY_VOTING, 'You have no vote or abstained.')])).toBe(true);
  });

  it('ignores an earlier day\'s vote and any other phase', () => {
    const earlier = [log(GamePhase.DAY_VOTING, 'You voted Player 2.'), log(GamePhase.NIGHT_START, 'Night falls. Close your eyes.')];
    expect(hasCastVote(GamePhase.DAY_VOTING, earlier)).toBe(false);
    expect(hasCastVote(GamePhase.DAY_VOTING, [])).toBe(false);
    expect(hasCastVote(GamePhase.NIGHT_START, [log(GamePhase.DAY_VOTING, 'You voted Player 2.')])).toBe(false);
  });

  it('does not tell a player who abstained, timed out or is dead that they voted', () => {
    const voted = log(GamePhase.DAY_VOTING, 'You voted Player 2.');
    const none = log(GamePhase.DAY_VOTING, 'You have no vote or abstained.');
    expect(voteWaitingLine([none, voted])).toBe(VOTE_CAST_LINE);
    expect(voteWaitingLine([voted, none])).toBe(NO_VOTE_LINE);
  });

  it('drops the vote hint once the player has voted', () => {
    const shown = stepCoach({ ...INITIAL_COACH_MEMORY, seen: ['role', 'night', 'pack', 'speak'] }, state());
    expect(shown.active).toBe('vote');
    expect(stepCoach(shown, state({ hasVoted: true })).active).toBeNull();
  });
});

describe('bringing the active control into view', () => {
  it('points at the speech box, the action row, or nothing', () => {
    expect(activeControlSlot(state({ phase: GamePhase.DAY_DISCUSSION, currentSpeakerId: 1 }))).toBe('speech');
    expect(activeControlSlot(state({ phase: GamePhase.DAY_DISCUSSION, currentSpeakerId: 1, hasSpoken: true }))).toBeNull();
    expect(activeControlSlot(state())).toBe('actions');
    expect(activeControlSlot(state({ hasVoted: true }))).toBeNull();
    expect(activeControlSlot(state({ phase: GamePhase.NIGHT_SEER, me: { ...me, role: Role.SEER } }))).toBe('actions');
    const wolf = { ...me, role: Role.WEREWOLF };
    expect(activeControlSlot(state({ phase: GamePhase.NIGHT_WEREWOLVES, me: wolf }))).toBe('actions');
    expect(activeControlSlot(state({ phase: GamePhase.NIGHT_WEREWOLVES, me: wolf, wolfKillId: 4 }))).toBe('speech');
    expect(activeControlSlot(state({ phase: GamePhase.NIGHT_SEER }))).toBeNull();
  });

  it('keys one reveal per turn or hint, so a scroll mid-turn is never undone', () => {
    expect(revealKey(GamePhase.DAY_VOTING, 2, 'actions', null)).toBe(revealKey(GamePhase.DAY_VOTING, 2, 'actions', null));
    expect(revealKey(GamePhase.DAY_VOTING, 2, 'actions', 'vote')).not.toBe(revealKey(GamePhase.DAY_VOTING, 2, 'actions', null));
    expect(revealKey(GamePhase.DAY_VOTING, 3, 'actions', null)).not.toBe(revealKey(GamePhase.DAY_VOTING, 2, 'actions', null));
    expect(revealKey(GamePhase.DAY_VOTING, 2, null, null)).toBeNull();
  });

  it('scrolls to the nearest edge, smoothly or at once under reduced motion', () => {
    const element = { scrollIntoView: vi.fn() };
    revealControl(element, false);
    revealControl(element, true);
    expect(element.scrollIntoView.mock.calls).toEqual([
      [{ block: 'nearest', inline: 'nearest', behavior: 'smooth' }],
      [{ block: 'nearest', inline: 'nearest', behavior: 'auto' }],
    ]);
    expect(() => revealControl(null, false)).not.toThrow();
  });
});

describe('game over copy', () => {
  it('seals the winning side and speaks to the player in one voice', () => {
    expect(gameOverCopy('WEREWOLVES', 'VILLAGE')).toEqual({ title: 'Werewolves Win', glyph: '狼', line: GAME_OVER_LOSS_LINE, playerWon: false });
    expect(gameOverCopy('VILLAGERS', 'VILLAGE')).toEqual({ title: 'Village Wins', glyph: '民', line: GAME_OVER_WIN_LINE, playerWon: true });
    expect(gameOverCopy('WEREWOLVES', 'WEREWOLF').playerWon).toBe(true);
    expect(GAME_OVER_LOSS_LINE).toBe('The night is over. You wake in your lodging.');
  });

  it('uses plain sentences and real plurals', () => {
    expect(matchSummaryLine('Witch', 3)).toBe('You were the Witch. The match ended in round 3.');
    expect(matchSummaryLine(null, 0)).toBe('The match ended in round 1.');
    expect([voteCount(1), voteCount(2), voteCount(0)]).toEqual(['1 vote', '2 votes', '0 votes']);
    for (const line of [GAME_OVER_LOSS_LINE, GAME_OVER_WIN_LINE, matchSummaryLine('Seer', 2)]) expect(line).not.toContain(' · ');
  });
});
