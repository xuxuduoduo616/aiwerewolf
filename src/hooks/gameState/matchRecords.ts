import React, { useEffect, useRef, useState } from 'react';
import type { ActionDecision } from '../../ai/actionSelector';
import { globalBeliefTracker } from '../../ai/beliefTracker';
import { buildGameRecordSummary } from '../../gameEngine';
import type { DisplayLanguage } from '../../i18n';
import { createReplayRecorder, saveReplay, type ReplayRecorder } from '../../replay';
import { endMatch, installPageLifecycleCapture } from '../../services/matchTelemetry';
import { isSupabaseConfigured, saveGameRecord } from '../../services/supabaseClient';
import {
  Difficulty,
  GameConfig,
  GameLog,
  GamePhase,
  GameRecord,
  Player,
  Role,
  SupabaseSession,
  Winner,
} from '../../types';
import type { PhaseScope } from './useMatchTimers';

/**
 * H2-A: project the frozen belief tracker into replay snapshots for one
 * round. Only living AI seats are read; each target list is filtered to the
 * seats that were alive at capture time, so `scores.length === alive - 1`.
 * This is a read-only `snapshot()` call — no belief state is modified.
 */
export const buildBeliefSnapshots = (players: readonly Player[], round: number) => {
  const alive = players.filter(player => player.isAlive);
  return alive
    .filter(player => !player.isHuman)
    .map(player => ({
      round,
      actorId: player.id,
      scores: globalBeliefTracker
        .snapshot(player.id)
        .filter(entry => entry.targetId !== player.id && alive.some(candidate => candidate.id === entry.targetId))
        .map(entry => ({ targetId: entry.targetId, score: entry.score })),
    }))
    // A tracker that has not been initialized yet has no beliefs to record.
    .filter(snapshot => snapshot.scores.length > 0);
};

export interface BuildBaseGameRecordParams {
  config: GameConfig;
  me: Pick<Player, 'role'>;
  winner: Exclude<Winner, null>;
  roundCount: number;
  logs: GameLog[];
  userId: string;
}

export const buildBaseGameRecord = ({
  config,
  me,
  winner,
  roundCount,
  logs,
  userId,
}: BuildBaseGameRecordParams) => {
  const userWon =
    (winner === 'WEREWOLVES' && me.role === Role.WEREWOLF)
    || (winner === 'VILLAGERS' && me.role !== Role.WEREWOLF);
  const summary = buildGameRecordSummary(config, me.role, winner, roundCount, logs);
  return {
    userId,
    boardId: config.id,
    role: me.role,
    result: userWon ? ('WIN' as const) : ('LOSE' as const),
    rounds: Math.max(1, roundCount),
    summary,
  };
};

export interface UseReplayCaptureOptions {
  matchActiveRef: React.MutableRefObject<boolean>;
  isCurrentMatch: () => boolean;
  phase: GamePhase;
  roundCount: number;
  winner: Winner;
  players: Player[];
}

export interface InitReplayParams {
  boardId: GameConfig['id'];
  difficulty: Difficulty;
  language: DisplayLanguage;
  isGuest: boolean;
  players: readonly Player[];
}

export function useReplayCapture({
  matchActiveRef,
  isCurrentMatch,
  phase,
  roundCount,
  winner,
  players,
}: UseReplayCaptureOptions) {
  // H2-A: replay capture stays in memory for the whole match and is persisted
  // exactly once at GAME_OVER. The refs below only guard against duplicate
  // recording; they do not participate in the phase machine.
  const replayRecorderRef = useRef<ReplayRecorder | null>(null);
  const replaySavedRef = useRef(false);
  const replayLastBeliefRoundRef = useRef<number | null>(null);
  const replayLastPreVoteBeliefRoundRef = useRef<number | null>(null);
  const replayLastPhaseKeyRef = useRef<string | null>(null);

  const initReplay = ({ boardId, difficulty, language, isGuest, players: roster }: InitReplayParams) => {
    // H2-A: a fresh in-memory recorder per match. It snapshots the roster as
    // seat + role + isHuman only (never the player name) and writes nothing
    // until the GAME_OVER effect finalizes it.
    replayRecorderRef.current = createReplayRecorder({
      boardId,
      difficulty,
      language,
      isGuest,
      players: roster.map(player => ({ seat: player.id, role: player.role, isHuman: player.isHuman })),
    });
    replaySavedRef.current = false;
    replayLastBeliefRoundRef.current = null;
    replayLastPreVoteBeliefRoundRef.current = null;
    replayLastPhaseKeyRef.current = null;
  };

  const recordReplayBeliefSnapshots = (round: number) => {
    const recorder = replayRecorderRef.current;
    if (!recorder || !matchActiveRef.current) return;
    if (replayLastBeliefRoundRef.current === round) return;
    const snapshots = buildBeliefSnapshots(players, round);
    if (snapshots.length === 0) return;
    replayLastBeliefRoundRef.current = round;
    recorder.recordBeliefSnapshots(snapshots);
  };

  const recordReplayPreVoteBeliefSnapshots = (round: number) => {
    const recorder = replayRecorderRef.current;
    if (!recorder || !matchActiveRef.current) return;
    if (replayLastPreVoteBeliefRoundRef.current === round) return;
    const snapshots = buildBeliefSnapshots(players, round);
    if (snapshots.length === 0) return;
    replayLastPreVoteBeliefRoundRef.current = round;
    recorder.recordPreVoteBeliefSnapshots(snapshots);
  };

  const recordDecisionTrace = (decision: ActionDecision | null | undefined) => {
    const recorder = replayRecorderRef.current;
    if (!recorder || !matchActiveRef.current || !decision?.trace) return;
    recorder.recordDecisionTrace({
      ...decision.trace,
      ...(decision.reason ? { reason: decision.reason } : {}),
    });
  };

  // H2-A: capture the ordered phase sequence from state. setPhase() and the
  // transition driver are untouched; this effect only reads them.
  useEffect(() => {
    const recorder = replayRecorderRef.current;
    if (!recorder || !matchActiveRef.current) return;
    const key = `${phase}:${roundCount}`;
    if (replayLastPhaseKeyRef.current === key) return;
    replayLastPhaseKeyRef.current = key;
    recorder.recordPhase(phase, roundCount);
  }, [phase, roundCount]);

  // H2-A: persist exactly one replay, only once the match reached GAME_OVER.
  // The guard ref, the recorder's one-shot finalize and saveReplay's gameId
  // upsert all defend the "one record per match" rule independently.
  useEffect(() => {
    const recorder = replayRecorderRef.current;
    if (!recorder || !isCurrentMatch() || !winner || phase !== GamePhase.GAME_OVER) return;
    if (replaySavedRef.current) return;
    replaySavedRef.current = true;
    try {
      const rounds = Math.max(1, roundCount);
      // A round that ended at night (or with the hunter shot) has no vote
      // settlement point, so capture its final snapshot here.
      recordReplayBeliefSnapshots(rounds);
      const record = recorder.finalize({ winner, rounds });
      if (record) saveReplay(record);
    } catch {
      // Replay capture is observational; it must never interrupt the match.
    }
  }, [winner, phase, roundCount, players]);

  return {
    replayRecorderRef,
    initReplay,
    recordReplayBeliefSnapshots,
    recordReplayPreVoteBeliefSnapshots,
    recordDecisionTrace,
  };
}

export interface UseMatchPersistenceOptions {
  generation: number;
  isCurrentMatch: () => boolean;
  phase: GamePhase;
  phaseScopeRef: React.MutableRefObject<PhaseScope>;
  winner: Winner;
  config: GameConfig | null;
  me: Player | undefined;
  roundCount: number;
  logs: GameLog[];
  session: SupabaseSession | null;
  isGuest: boolean;
  guestPrincipalId: string | null;
  records: GameRecord[];
  setRecords: React.Dispatch<React.SetStateAction<GameRecord[]>>;
  setRecordError: React.Dispatch<React.SetStateAction<string>>;
}

export function useMatchPersistence({
  generation,
  isCurrentMatch,
  phase,
  phaseScopeRef,
  winner,
  config,
  me,
  roundCount,
  logs,
  session,
  isGuest,
  guestPrincipalId,
  records,
  setRecords,
  setRecordError,
}: UseMatchPersistenceOptions) {
  const [savedRecordId, setSavedRecordId] = useState<string | null>(null);
  const saveStartedGenerationRef = useRef<number | null>(null);
  // OBS-DENOM: latest round count for the page-lifecycle abandonment event.
  // A ref keeps the capture installed once per mount, so a pending hidden-grace
  // timer is not cancelled by a phase/round change.
  const roundCountRef = useRef(roundCount);

  // OBS-DENOM: keep the round count the page-lifecycle capture reads in sync
  // with state. Declared as a ref-only effect so the capture below stays
  // installed exactly once per mount.
  useEffect(() => {
    roundCountRef.current = roundCount;
  });

  // OBS-DENOM: finalize an unfinished match as `match_abandoned`
  // (`reason: 'page-hidden'`) when the page is refreshed/closed (`pagehide`) or
  // stays hidden past the grace window. Telemetry only: it never touches the
  // phase machine, timers, votes or AI ordering, and the installer is removed on
  // unmount. Without an installed DOM (unit tests) it degrades to a no-op.
  useEffect(() => installPageLifecycleCapture({
    getMatchState: () => ({ phase: phaseScopeRef.current.phase, rounds: roundCountRef.current }),
  }), []);

  // Game record saving
  useEffect(() => {
    if (!isCurrentMatch() || !winner || !config || !me || savedRecordId || saveStartedGenerationRef.current === generation) return;
    saveStartedGenerationRef.current = generation;

    const baseRecord = buildBaseGameRecord({
      config,
      me,
      winner,
      roundCount,
      logs,
      userId: session?.user.id ?? guestPrincipalId ?? '',
    });

    if (session && !isGuest && isSupabaseConfigured()) {
      saveGameRecord(session, baseRecord)
        .then(record => {
          if (!isCurrentMatch()) return;
          setRecords(prev => [record, ...prev]);
          setSavedRecordId(record.id);
        })
        .catch(error => {
          if (!isCurrentMatch()) return;
          setRecordError(error.message || 'Could not save the game record.');
          setSavedRecordId('failed');
        });
    } else if (isGuest && guestPrincipalId) {
      // Only a transient completion ID is needed by the existing cosmetic reward
      // gate. Guest matches never enter history or browser storage.
      setSavedRecordId(`guest-match-${generation}-${Date.now()}`);
    } else {
      setRecordError('A public identity is required before saving a game record.');
      setSavedRecordId('failed');
    }
  }, [winner, config, me, savedRecordId, roundCount, logs, session, isGuest, guestPrincipalId, records]);

  // H1-D/H1-F: close the per-match telemetry aggregate exactly when the match
  // ends. `endMatch` is idempotent, so repeated renders or a following
  // leaveGame() cannot double-record.
  useEffect(() => {
    if (winner && phase === GamePhase.GAME_OVER) {
      const humanRole = me?.role ?? undefined;
      const humanResult = me
        ? ((winner === 'WEREWOLVES' && me.role === Role.WEREWOLF) || (winner === 'VILLAGERS' && me.role !== Role.WEREWOLF)
          ? 'WIN'
          : 'LOSE')
        : undefined;
      endMatch({ completed: true, winner, rounds: roundCount, humanRole, humanResult });
    }
  }, [winner, phase, roundCount, me]);

  return {
    savedRecordId,
    setSavedRecordId,
  };
}
