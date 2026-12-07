import React, { useEffect } from 'react';
import { GamePhase, Player, Role } from '../../types';
import {
  computeVoteRemaining,
  MY_PLAYER_ID,
  SPEECH_DURATION,
  VOTE_DURATION_MS,
  WOLF_CHAT_DURATION_MS,
} from './phaseHelpers';

export interface PhaseScope {
  phase: GamePhase;
  wolfChatStarted: boolean;
  wolfResponseStarted?: boolean;
  wolfComposing?: boolean;
}

export interface PlayerClock {
  pause: () => void;
  resume: () => void;
  stop: () => void;
}

export interface CreatePlayerClockOptions {
  initialMs: number;
  getNow: () => number;
  canTick: (clock: PlayerClock) => boolean;
  onDisplay: (seconds: number) => void;
  onTimeout: () => void;
  onClockCleared?: (clock: PlayerClock) => void;
}

/**
 * Deadline-based single-active player countdown clock.
 * Preserves fractional milliseconds across pause/resume cycles and recomputes
 * remaining time from the wall-clock deadline so background tabs cannot drift.
 */
export const createPlayerClock = ({
  initialMs,
  getNow,
  canTick,
  onDisplay,
  onTimeout,
  onClockCleared,
}: CreatePlayerClockOptions): PlayerClock => {
  let remainingMs = initialMs;
  let deadline = 0;
  let timer: number | undefined;

  const stop = () => {
    if (timer !== undefined) window.clearTimeout(timer);
  };

  const showRemaining = () => onDisplay(computeVoteRemaining(remainingMs, 0));

  const schedule = () => {
    const untilNextTick = remainingMs > 0 ? remainingMs % 1000 || 1000 : 0;
    timer = window.setTimeout(() => {
      if (!canTick(clock)) return;
      remainingMs = Math.max(0, deadline - getNow());
      showRemaining();
      if (remainingMs > 0) {
        schedule();
      } else {
        onClockCleared?.(clock);
        onTimeout();
      }
    }, untilNextTick);
  };

  const clock: PlayerClock = {
    pause: () => {
      stop();
      remainingMs = Math.max(0, deadline - getNow());
      showRemaining();
    },
    resume: () => {
      deadline = getNow() + remainingMs;
      schedule();
    },
    stop,
  };

  showRemaining();
  return clock;
};

export interface UsePlayerCountdownClockOptions {
  phaseScope: PhaseScope;
  generation: number;
  roundCount: number;
  currentSpeaker: Player | null;
  me: Player | undefined;
  isCurrentPhase: () => boolean;
  canProgress: () => boolean;
  getNow: () => number;
  pausedRef: React.MutableRefObject<boolean>;
  processingScopeRef: React.MutableRefObject<PhaseScope | null>;
  playerClockRef: React.MutableRefObject<PlayerClock | null>;
  setWolfCountdown: React.Dispatch<React.SetStateAction<number | null>>;
  setVoteTimer: React.Dispatch<React.SetStateAction<number | null>>;
  setSpeechTimer: React.Dispatch<React.SetStateAction<number | null>>;
  onWolfTimeout: () => void;
  onVoteTimeout: () => void;
  onSpeechTimeout: () => void;
}

/**
 * At most one player clock is active. Store milliseconds when paused,
 * including the fractional second hidden by the displayed timer.
 */
export function usePlayerCountdownClock({
  phaseScope,
  generation,
  roundCount,
  currentSpeaker,
  me,
  isCurrentPhase,
  canProgress,
  getNow,
  pausedRef,
  processingScopeRef,
  playerClockRef,
  setWolfCountdown,
  setVoteTimer,
  setSpeechTimer,
  onWolfTimeout,
  onVoteTimeout,
  onSpeechTimeout,
}: UsePlayerCountdownClockOptions): void {
  const { phase } = phaseScope;

  useEffect(() => {
    const wolfPhase = phase === GamePhase.NIGHT_WEREWOLVES && Boolean(me?.isAlive && me.role === Role.WEREWOLF);
    const humanVoting = phase === GamePhase.DAY_VOTING && me?.isAlive && me.canVote;
    const humanSpeaking = phase === GamePhase.DAY_DISCUSSION && currentSpeaker?.id === MY_PLAYER_ID;
    if (!wolfPhase) setWolfCountdown(null);
    if (!humanVoting) setVoteTimer(null);
    if (!humanSpeaking) setSpeechTimer(null);
    if (!isCurrentPhase() || (!wolfPhase && !humanVoting && !humanSpeaking)) return;
    if (humanVoting && processingScopeRef.current) return;

    const setRemaining = wolfPhase ? setWolfCountdown : humanVoting ? setVoteTimer : setSpeechTimer;
    const onTimeout = wolfPhase ? onWolfTimeout : humanVoting ? onVoteTimeout : onSpeechTimeout;
    const initialMs = wolfPhase ? WOLF_CHAT_DURATION_MS : humanVoting ? VOTE_DURATION_MS : SPEECH_DURATION * 1000;

    const clock = createPlayerClock({
      initialMs,
      getNow,
      canTick: activeClock => canProgress() && playerClockRef.current === activeClock,
      onDisplay: setRemaining,
      onTimeout,
      onClockCleared: () => {
        playerClockRef.current = null;
      },
    });
    playerClockRef.current = clock;
    if (!pausedRef.current) clock.resume();
    return () => {
      clock.stop();
      if (playerClockRef.current === clock) playerClockRef.current = null;
    };
  }, [phaseScope, generation, roundCount, currentSpeaker, me?.isAlive, me?.canVote]);
}
