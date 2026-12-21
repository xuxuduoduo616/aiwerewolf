import { useCallback, useEffect, useState } from 'react';
import {
  COACH_SLOTS, INITIAL_COACH_MEMORY, coachLine, dismissCoach, stepCoach, turnOffCoach,
  type CoachMemory, type CoachMomentId, type CoachSlot, type CoachState,
} from './coachMarks';
import { usePointerKind } from '../../hooks/pointerKind';

export interface CoachMarkView {
  id: CoachMomentId;
  slot: CoachSlot;
  text: string;
}

export interface CoachMarks {
  /** The mark to draw now, or null (guide off, nothing due, or something else on top). */
  mark: CoachMarkView | null;
  /** The line for the always-mounted live region; empty when nothing is shown. */
  announcement: string;
  dismiss: () => void;
  turnOff: () => void;
}

/**
 * Drives the coach marks of one guided match. `suspended` hides the mark while
 * an intro, dialog or skill overlay is on top; it comes back afterwards.
 * Nothing is stored: "Turn off hints" lasts for this match only.
 */
export const useCoachMarks = (enabled: boolean, state: CoachState, suspended: boolean): CoachMarks => {
  const [memory, setMemory] = useState<CoachMemory>(INITIAL_COACH_MEMORY);
  const pointer = usePointerKind();
  const { phase, me, wolfKillId, currentSpeakerId, hasSpoken, selectedPlayerId, hasVoted = false } = state;

  useEffect(() => {
    if (!enabled || suspended) return;
    setMemory(current => stepCoach(current, { phase, me, wolfKillId, currentSpeakerId, hasSpoken, selectedPlayerId, hasVoted }));
  }, [enabled, suspended, phase, me, wolfKillId, currentSpeakerId, hasSpoken, selectedPlayerId, hasVoted]);

  const dismiss = useCallback(() => setMemory(dismissCoach), []);
  const turnOff = useCallback(() => setMemory(turnOffCoach), []);

  const mark = enabled && !suspended && memory.active && me
    ? { id: memory.active, slot: COACH_SLOTS[memory.active], text: coachLine(memory.active, me.role, pointer) }
    : null;
  return { mark, announcement: mark?.text ?? '', dismiss, turnOff };
};
