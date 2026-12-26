import React from 'react';
import { selectAction, type ActionDecision } from '../../ai/actionSelector';
import { generateAIAction } from '../../ai/aiOrchestrator';
import { globalBeliefTracker } from '../../ai/beliefTracker';
import { recordWitchPass } from '../../services/matchTelemetry';
import { canWitchSelfSave, isTargetableAliveOther } from '../../gameEngine';
import type { ReplayRecorder } from '../../replay';
import type { HumanSkillCueKind } from '../../services/roleShowcaseConfig';
import {
  Difficulty,
  DIFFICULTY_CONFIGS,
  GameLog,
  GamePhase,
  NightState,
  Player,
  Role,
  VoteRecord,
} from '../../types';
import { MY_PLAYER_ID } from './phaseHelpers';
import type { PhaseScope } from './useMatchTimers';
import type { AddLogFn } from './useWolfNight';

export interface WitchStatus {
  hasSave: boolean;
  hasPoison: boolean;
}

export interface NightActionContext {
  phase: GamePhase;
  me: Player | undefined;
  players: Player[];
  logs: GameLog[];
  roundCount: number;
  difficulty: Difficulty;
  voteRecords: VoteRecord[];
  nightState: NightState;
  witchStatus: WitchStatus;
  processingScopeRef: React.MutableRefObject<PhaseScope | null>;
  replayRecorderRef: React.MutableRefObject<ReplayRecorder | null>;
  canProgress: () => boolean;
  runWhenActive: <T>(work: () => T | Promise<T>) => Promise<T | undefined>;
  runCurrentAIPhase: (task: () => Promise<void>, onError: (error: unknown) => void) => Promise<void>;
  setPhase: (nextPhase: GamePhase) => void;
  setNightState: React.Dispatch<React.SetStateAction<NightState>>;
  setWitchStatus: React.Dispatch<React.SetStateAction<WitchStatus>>;
  setAiSeerLastCheck: React.Dispatch<React.SetStateAction<{ targetId: number; isGood: boolean } | null>>;
  setHumanSeerChecks: React.Dispatch<React.SetStateAction<Record<number, boolean>>>;
  addLog: AddLogFn;
  recordDecisionTrace: (decision: ActionDecision | null | undefined) => void;
  emitHumanSkillCue: (kind: HumanSkillCueKind, targetId: number | null, round: number) => void;
}

export const runAISeerPhase = async (ctx: NightActionContext): Promise<void> => {
  const {
    me, players, logs, roundCount, voteRecords,
    replayRecorderRef, runCurrentAIPhase, runWhenActive,
    setPhase, setAiSeerLastCheck, addLog, recordDecisionTrace,
  } = ctx;
  if (me?.role === Role.SEER && me.isAlive) return;
  await runCurrentAIPhase(async () => {
    const seer = players.find(player => player.role === Role.SEER && player.isAlive);
    const currentRound = Math.max(1, roundCount);
    const action = seer
      ? await generateAIAction(seer, players, logs, 'CHECK', voteRecords, currentRound, {
          checkedTargetIds: globalBeliefTracker.getCheckedTargets(seer.id),
          phase: GamePhase.NIGHT_SEER,
        })
      : null;
    await runWhenActive(() => {
      recordDecisionTrace(action);
      const target = seer ? players.find(player => player.id === action?.targetId) : undefined;
      if (seer) {
        replayRecorderRef.current?.recordNightAction({
          round: currentRound,
          phase: GamePhase.NIGHT_SEER,
          actorId: seer.id,
          actionType: 'CHECK',
          targetId: target?.id ?? null,
          outcome: target ? 'ACT' : 'NO_TARGET',
        });
      }
      if (seer && target) {
        const isGood = target.role !== Role.WEREWOLF;
        globalBeliefTracker.recordSeerCheck(seer.id, target.id, isGood);
        setAiSeerLastCheck({ targetId: target.id, isGood });
        // H2-A: AI seer path of the check chain.
        replayRecorderRef.current?.recordCheck({
          round: currentRound,
          actorId: seer.id,
          targetId: target.id,
          isGood,
        });
      }
      setPhase(GamePhase.NIGHT_WITCH);
    });
  }, () => {
    addLog('AI error. Seer check skipped.', true, undefined, 'AI error. Seer check skipped.', 'system');
    setPhase(GamePhase.NIGHT_WITCH);
  });
};

export const runAIWitchPhase = async (ctx: NightActionContext): Promise<void> => {
  const {
    me, players, logs, roundCount, difficulty, voteRecords, nightState, witchStatus,
    replayRecorderRef, runCurrentAIPhase, runWhenActive,
    setPhase, setNightState, setWitchStatus, addLog, recordDecisionTrace,
  } = ctx;
  if (me?.role === Role.WITCH && me.isAlive) return;
  await runCurrentAIPhase(async () => {
    const witch = players.find(player => player.role === Role.WITCH && player.isAlive);
    const currentRound = Math.max(1, roundCount);
    let nextNight = { ...nightState };
    let nextWitch = { ...witchStatus };
    const recordedDecisions: ActionDecision[] = [];
    let nightActionType: 'SAVE' | 'POISON' | 'HOLD' = 'HOLD';
    let nightActionTargetId: number | null = null;
    // Unified Witch rule: once antidote is spent (!hasSave), the Witch cannot see tonight's wolf victim.
    const visibleWolfKillId = witchStatus.hasSave ? nightState.wolfKillId : null;
    let savedTonight = false;
    if (witch) {
      if (witchStatus.hasSave && visibleWolfKillId !== null) {
        const saveDecision = selectAction(
          witch,
          players,
          globalBeliefTracker,
          'SAVE',
          currentRound,
          voteRecords,
          DIFFICULTY_CONFIGS[difficulty].actionAccuracy,
          { wolfKillId: visibleWolfKillId, hasSave: true, phase: GamePhase.NIGHT_WITCH },
        );
        recordedDecisions.push(saveDecision);
        if (saveDecision.outcome === 'ACT' && saveDecision.targetId === visibleWolfKillId) {
          savedTonight = true;
          nightActionType = 'SAVE';
          nightActionTargetId = visibleWolfKillId;
          nextNight = { ...nextNight, witchSaved: true };
          nextWitch = { ...nextWitch, hasSave: false };
        }
      }
      if (!savedTonight && witchStatus.hasPoison) {
        const excludedTargetIds = visibleWolfKillId !== null ? new Set([visibleWolfKillId]) : undefined;
        const action = await generateAIAction(
          witch,
          players,
          logs,
          'POISON',
          voteRecords,
          currentRound,
          { ...(excludedTargetIds ? { excludedTargetIds } : {}), phase: GamePhase.NIGHT_WITCH },
        );
        recordedDecisions.push(action);
        if (action.outcome !== 'HOLD' && action.targetId && (visibleWolfKillId === null || action.targetId !== visibleWolfKillId)) {
          nightActionType = 'POISON';
          nightActionTargetId = action.targetId;
          nextNight = { ...nextNight, witchPoisonId: action.targetId };
          nextWitch = { ...nextWitch, hasPoison: false };
        } else {
          nightActionType = 'HOLD';
          nightActionTargetId = null;
        }
      }
    }
    await runWhenActive(() => {
      if (witch) {
        for (const decision of recordedDecisions) {
          recordDecisionTrace(decision);
        }
        globalBeliefTracker.recordWitchInfo(
          witch.id,
          {
            wolfKillId: visibleWolfKillId,
            saved: savedTonight,
            poisonTargetId: nightActionType === 'POISON' ? nightActionTargetId : null,
          },
          { round: currentRound },
        );
        replayRecorderRef.current?.recordNightAction({
          round: currentRound,
          phase: GamePhase.NIGHT_WITCH,
          actorId: witch.id,
          actionType: nightActionType,
          targetId: nightActionTargetId,
          outcome: nightActionType === 'HOLD' ? 'HOLD' : 'ACT',
        });
        setNightState(nextNight);
        setWitchStatus(nextWitch);
      }
      setPhase(GamePhase.DAY_ANNOUNCE);
    });
  }, () => {
    addLog('AI error. Witch action skipped.', true, undefined, 'AI error. Witch action skipped.', 'system');
    setPhase(GamePhase.DAY_ANNOUNCE);
  });
};

export const executeHumanSeerCheck = (ctx: NightActionContext, target: Player): void => {
  const {
    players, roundCount, replayRecorderRef,
    setAiSeerLastCheck, setHumanSeerChecks, addLog, emitHumanSkillCue, setPhase,
  } = ctx;
  const targetId = target.id;
  if (!isTargetableAliveOther(players, MY_PLAYER_ID, targetId)) return;
  const isGood = target.role !== Role.WEREWOLF;
  const currentRound = Math.max(1, roundCount);
  globalBeliefTracker.recordSeerCheck(MY_PLAYER_ID, targetId, isGood);
  addLog(
    `Check Player ${targetId}: ${isGood ? 'GOOD' : 'WOLF'}.`,
    true,
    undefined,
    `Player ${targetId} check result: ${isGood ? 'GOOD' : 'WOLF'}.`,
    'action',
    undefined,
    'human-private',
  );
  setAiSeerLastCheck({ targetId, isGood });
  setHumanSeerChecks(prev => ({ ...prev, [targetId]: isGood }));
  // H2-A: human seer path of the check chain.
  replayRecorderRef.current?.recordCheck({
    round: currentRound,
    actorId: MY_PLAYER_ID,
    targetId,
    isGood,
  });
  replayRecorderRef.current?.recordNightAction({
    round: currentRound,
    phase: GamePhase.NIGHT_SEER,
    actorId: MY_PLAYER_ID,
    actionType: 'CHECK',
    targetId,
    outcome: 'ACT',
  });
  emitHumanSkillCue('SEER_CHECK', targetId, currentRound);
  setPhase(GamePhase.NIGHT_WITCH);
};

export const executeHumanWitchPoison = (ctx: NightActionContext, targetId: number): void => {
  const {
    players, roundCount, witchStatus, nightState, replayRecorderRef,
    setNightState, setWitchStatus, addLog, emitHumanSkillCue, setPhase,
  } = ctx;
  if (!isTargetableAliveOther(players, MY_PLAYER_ID, targetId) || !witchStatus.hasPoison) return;
  const currentRound = Math.max(1, roundCount);
  const visibleWolfKillId = witchStatus.hasSave ? nightState.wolfKillId : null;
  setNightState(prev => ({ ...prev, witchPoisonId: targetId }));
  setWitchStatus(prev => ({ ...prev, hasPoison: false }));
  globalBeliefTracker.recordWitchInfo(
    MY_PLAYER_ID,
    { wolfKillId: visibleWolfKillId, saved: false, poisonTargetId: targetId },
    { round: currentRound },
  );
  replayRecorderRef.current?.recordNightAction({
    round: currentRound,
    phase: GamePhase.NIGHT_WITCH,
    actorId: MY_PLAYER_ID,
    actionType: 'POISON',
    targetId,
    outcome: 'ACT',
  });
  addLog(`Poison Player ${targetId}.`, true, undefined, `You chose to poison Player ${targetId}.`, 'action', undefined, 'human-private');
  emitHumanSkillCue('WITCH_POISON', targetId, currentRound);
  setPhase(GamePhase.DAY_ANNOUNCE);
};

export const executeHumanWitchSave = (ctx: NightActionContext): void => {
  const {
    phase, me, roundCount, witchStatus, nightState, processingScopeRef, replayRecorderRef,
    canProgress, setNightState, setWitchStatus, addLog, emitHumanSkillCue, setPhase,
  } = ctx;
  if (!canProgress() || phase !== GamePhase.NIGHT_WITCH || processingScopeRef.current) return;
  if (!me?.isAlive || me.role !== Role.WITCH) return;
  const currentRound = Math.max(1, roundCount);
  if (!witchStatus.hasSave || !canWitchSelfSave(currentRound, MY_PLAYER_ID, nightState.wolfKillId)) return;
  setNightState(prev => ({ ...prev, witchSaved: true }));
  setWitchStatus(prev => ({ ...prev, hasSave: false }));
  globalBeliefTracker.recordWitchInfo(
    MY_PLAYER_ID,
    { wolfKillId: nightState.wolfKillId, saved: true, poisonTargetId: null },
    { round: currentRound },
  );
  replayRecorderRef.current?.recordNightAction({
    round: currentRound,
    phase: GamePhase.NIGHT_WITCH,
    actorId: MY_PLAYER_ID,
    actionType: 'SAVE',
    targetId: nightState.wolfKillId,
    outcome: 'ACT',
  });
  addLog('Witch used antidote.', true, undefined, `You used the antidote to save Player ${nightState.wolfKillId}.`, 'action', undefined, 'human-private');
  emitHumanSkillCue('WITCH_SAVE', nightState.wolfKillId, currentRound);
  setPhase(GamePhase.DAY_ANNOUNCE);
};

export const executeHumanWitchSkip = (ctx: NightActionContext): void => {
  const {
    phase, me, roundCount, witchStatus, nightState, processingScopeRef, replayRecorderRef,
    canProgress, addLog, emitHumanSkillCue, setPhase,
  } = ctx;
  if (!canProgress() || phase !== GamePhase.NIGHT_WITCH || processingScopeRef.current) return;
  if (!me?.isAlive || me.role !== Role.WITCH) return;
  const currentRound = Math.max(1, roundCount);
  const visibleWolfKillId = witchStatus.hasSave ? nightState.wolfKillId : null;
  globalBeliefTracker.recordWitchInfo(
    MY_PLAYER_ID,
    { wolfKillId: visibleWolfKillId, saved: false, poisonTargetId: null },
    { round: currentRound },
  );
  replayRecorderRef.current?.recordNightAction({
    round: currentRound,
    phase: GamePhase.NIGHT_WITCH,
    actorId: MY_PLAYER_ID,
    actionType: 'HOLD',
    targetId: null,
    outcome: 'HOLD',
  });
  addLog('Witch passed.', true, undefined, 'The Witch chose not to use a potion.', 'action', undefined, 'human-private');
  recordWitchPass();
  emitHumanSkillCue('WITCH_HOLD', null, currentRound);
  setPhase(GamePhase.DAY_ANNOUNCE);
};
