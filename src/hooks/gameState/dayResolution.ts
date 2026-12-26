import React from 'react';
import { selectAction, type ActionDecision } from '../../ai/actionSelector';
import { generateAIAction, generateAIDialogue } from '../../ai/aiOrchestrator';
import { globalBeliefTracker } from '../../ai/beliefTracker';
import { recordHumanSpeech } from '../../services/matchTelemetry';
import {
  isVerifiedRemoteSource,
  LOCAL_DIALOGUE_SOURCE,
  UNAVAILABLE_DIALOGUE_SOURCE,
  type DialogueSource,
  type RoutedModelId,
} from '../../ai/modelRouting';
import {
  applyElimination,
  applyNightResolution,
  createVoteRecords,
  isTargetableAliveOther,
  normalizeHumanSpeech,
  resolveVoteResult,
} from '../../gameEngine';
import { pickTranslationSource, type DisplayLanguage } from '../../i18n';
import type { ReplayRecorder } from '../../replay';
import * as speechAudio from '../../services/speechAudio';
import {
  Difficulty,
  DIFFICULTY_CONFIGS,
  GameLog,
  GamePhase,
  NightState,
  Player,
  Role,
  SupabaseSession,
  VoteRecord,
  Winner,
  WolfChatMessage,
} from '../../types';
import {
  buildSpeakingQueue,
  formatNightDeathLog,
  formatVoteRecordLog,
  MY_PLAYER_ID,
} from './phaseHelpers';
import type { PlayerClock } from './useMatchTimers';
import type { AddLogFn } from './useWolfNight';

export interface DayResolutionContext {
  phase: GamePhase;
  players: Player[];
  me: Player | undefined;
  logs: GameLog[];
  roundCount: number;
  difficulty: Difficulty;
  gameLanguage: DisplayLanguage;
  nightState: NightState;
  deadThisRound: number[];
  lastEliminatedId: number | null;
  speakingQueue: Player[];
  currentSpeaker: Player | null;
  voteRecords: VoteRecord[];
  aiSeerLastCheck: { targetId: number; isGood: boolean } | null;
  pendingHunterId: number | null;
  hunterReturnPhase: GamePhase.DAY_DISCUSSION | GamePhase.NIGHT_START;
  userInput: string;
  mixedModels: readonly RoutedModelId[] | undefined;
  isGuest: boolean;
  session: SupabaseSession | null;
  playerClockRef: React.MutableRefObject<PlayerClock | null>;
  wolfHistoryRef: React.MutableRefObject<WolfChatMessage[]>;
  replayRecorderRef: React.MutableRefObject<ReplayRecorder | null>;
  canProgress: () => boolean;
  stopPlayerClock: () => void;
  waitForMatch: (ms: number) => Promise<void>;
  runWhenActive: <T>(work: () => T | Promise<T>) => Promise<T | undefined>;
  runCurrentAIPhase: (task: () => Promise<void>, onError: (error: unknown) => void) => Promise<void>;
  phaseExpressionSignal: () => AbortSignal;
  setPhase: (nextPhase: GamePhase) => void;
  setPlayers: React.Dispatch<React.SetStateAction<Player[]>>;
  setWinner: React.Dispatch<React.SetStateAction<Winner>>;
  setDeadThisRound: React.Dispatch<React.SetStateAction<number[]>>;
  setLastEliminatedId: React.Dispatch<React.SetStateAction<number | null>>;
  setSpokenPlayerIds: React.Dispatch<React.SetStateAction<Set<number>>>;
  setSpeakingQueue: React.Dispatch<React.SetStateAction<Player[]>>;
  setCurrentSpeaker: React.Dispatch<React.SetStateAction<Player | null>>;
  setPendingHunterId: React.Dispatch<React.SetStateAction<number | null>>;
  setHunterReturnPhase: React.Dispatch<React.SetStateAction<GamePhase.DAY_DISCUSSION | GamePhase.NIGHT_START>>;
  setVoteRecords: React.Dispatch<React.SetStateAction<VoteRecord[]>>;
  setVoteTimer: React.Dispatch<React.SetStateAction<number | null>>;
  setUserInput: React.Dispatch<React.SetStateAction<string>>;
  addLog: AddLogFn;
  updateDialogueSource: (speakerId: number, source: DialogueSource) => void;
  recordDecisionTrace: (decision: ActionDecision | null | undefined) => void;
  recordReplayBeliefSnapshots: (round: number) => void;
  recordReplayPreVoteBeliefSnapshots: (round: number) => void;
}

export const enterDiscussion = (ctx: DayResolutionContext, nextPlayers: Player[] = ctx.players): void => {
  const alive = nextPlayers.filter(p => p.isAlive);
  // NetEase rule: start from dead player's clockwise neighbor
  const ordered = buildSpeakingQueue(alive, ctx.lastEliminatedId);
  ctx.setSpeakingQueue(prev => [...prev, ...ordered]);
  ctx.setPhase(GamePhase.DAY_DISCUSSION);
};

export const runDayAnnounce = (ctx: DayResolutionContext): void => {
  const {
    players, nightState, roundCount, replayRecorderRef,
    setPlayers, setDeadThisRound, addLog, setWinner, setPhase,
    setSpokenPlayerIds, setSpeakingQueue, setLastEliminatedId,
  } = ctx;
  const outcome = applyNightResolution(players, nightState);
  const currentRound = Math.max(1, roundCount);
  setPlayers(outcome.players);
  setDeadThisRound(outcome.deadIds);
  for (const deadId of outcome.deadIds) {
    const deadPlayer = outcome.players.find(player => player.id === deadId);
    const revealedRole = deadPlayer?.isRevealed ? deadPlayer.role : null;
    globalBeliefTracker.updateFromDeath(deadId, revealedRole, outcome.players, { round: currentRound });
    replayRecorderRef.current?.recordElimination({
      round: currentRound,
      phase: GamePhase.DAY_ANNOUNCE,
      targetId: deadId,
      cause: deadId === nightState.witchPoisonId ? 'POISON' : 'NIGHT',
      revealedRole,
    });
  }
  const { message, translation } = formatNightDeathLog(outcome.deadIds);
  addLog(message, true, undefined, translation, 'system');

  if (outcome.winner) {
    setWinner(outcome.winner);
    setPhase(GamePhase.GAME_OVER);
    return;
  }

  // New day — reset per-round speaking status before last-words are queued
  setSpokenPlayerIds(new Set());

  // NetEase fix: ALL rounds — dead players get last words
  const lastWords = outcome.players.filter(p => outcome.deadIds.includes(p.id));
  setSpeakingQueue(lastWords);

  // Track first death for clockwise order
  if (outcome.deadIds.length > 0) {
    setLastEliminatedId(outcome.deadIds[0]);
  }

  setPhase(GamePhase.DAY_HUNTER_CHECK);
};

export const runHunterCheck = (ctx: DayResolutionContext): void => {
  const {
    players, deadThisRound, nightState, roundCount, voteRecords, difficulty,
    replayRecorderRef, setPendingHunterId, setHunterReturnPhase, addLog,
    setPhase, recordDecisionTrace, setPlayers, setWinner,
  } = ctx;
  const hunter = players.find(player => player.role === Role.HUNTER);
  if (hunter && deadThisRound.includes(hunter.id) && nightState.witchPoisonId !== hunter.id) {
    if (hunter.isHuman) {
      setPendingHunterId(hunter.id);
      setHunterReturnPhase(GamePhase.DAY_DISCUSSION);
      addLog('Hunter may shoot.', true, undefined, 'The Hunter was eliminated and may shoot one player.', 'action');
      setPhase(GamePhase.DAY_HUNTER_SHOT);
      return;
    }
    const currentRound = Math.max(1, roundCount);
    const shotDecision = selectAction(
      hunter,
      players,
      globalBeliefTracker,
      'SHOOT',
      currentRound,
      voteRecords,
      DIFFICULTY_CONFIGS[difficulty].actionAccuracy,
      { phase: GamePhase.DAY_HUNTER_CHECK },
    );
    recordDecisionTrace(shotDecision);
    const target = shotDecision.targetId !== null
      ? players.find(player => player.isAlive && player.id === shotDecision.targetId && player.id !== hunter.id)
      : undefined;
    if (target) {
      addLog(`Hunter shoots Player ${target.id}.`, true, undefined, `Hunter shoots Player ${target.id}.`, 'action');
      const outcome = applyElimination(players, target.id, 'HUNTER');
      const eliminatedTarget = outcome.players.find(player => player.id === target.id);
      const revealedRole = eliminatedTarget?.isRevealed ? eliminatedTarget.role : null;
      globalBeliefTracker.updateFromDeath(target.id, revealedRole, outcome.players, { round: currentRound });
      replayRecorderRef.current?.recordElimination({
        round: currentRound,
        phase: GamePhase.DAY_HUNTER_CHECK,
        targetId: target.id,
        cause: 'HUNTER',
        revealedRole,
      });
      setPlayers(outcome.players);
      if (outcome.winner) {
        setWinner(outcome.winner);
        setPhase(GamePhase.GAME_OVER);
        return;
      }
      enterDiscussion(ctx, outcome.players);
      return;
    }
  }
  enterDiscussion(ctx);
};

export const runDiscussionTurn = async (ctx: DayResolutionContext): Promise<void> => {
  const {
    currentSpeaker, speakingQueue, players, logs, deadThisRound, roundCount,
    aiSeerLastCheck, voteRecords, nightState, gameLanguage, mixedModels,
    isGuest, session, wolfHistoryRef, replayRecorderRef,
    addLog, setPhase, setSpeakingQueue, setCurrentSpeaker, setSpokenPlayerIds,
    updateDialogueSource, runCurrentAIPhase, runWhenActive, phaseExpressionSignal,
  } = ctx;

  if (currentSpeaker) return;
  if (speakingQueue.length === 0) {
    addLog('Discussion ended. Voting starts.', true, undefined, 'Discussion ended. Exile voting starts.', 'system');
    setPhase(GamePhase.DAY_VOTING);
    return;
  }

  const nextSpeaker = speakingQueue[0];
  setSpeakingQueue(prev => prev.slice(1));
  setCurrentSpeaker(nextSpeaker);
  // Skip dead human players — they spoke their last words already.
  if (!nextSpeaker.isAlive && nextSpeaker.isHuman) {
    addLog(`Dead player ${nextSpeaker.id} has no further speech.`, true, undefined, `Player ${nextSpeaker.id} is out. Speech skipped.`, 'system');
    setSpokenPlayerIds(prev => new Set(prev).add(nextSpeaker.id));
    setCurrentSpeaker(null);
    return;
  }
  if (nextSpeaker.isHuman) return;

  const skipUnavailableSpeech = () => {
    updateDialogueSource(nextSpeaker.id, UNAVAILABLE_DIALOGUE_SOURCE);
    addLog(`Player ${nextSpeaker.id}’s speech was skipped. No model responded with usable dialogue.`, true);
    setSpokenPlayerIds(prev => new Set(prev).add(nextSpeaker.id));
    setCurrentSpeaker(null);
  };
  await runCurrentAIPhase(async () => {
    const seerInfo = nextSpeaker.role === Role.SEER ? aiSeerLastCheck : null;
    let commitSpeech: (() => void) | undefined;
    let dialogueSource = mixedModels ? UNAVAILABLE_DIALOGUE_SOURCE : LOCAL_DIALOGUE_SOURCE;
    const response = await generateAIDialogue(
      nextSpeaker,
      players,
      logs,
      GamePhase.DAY_DISCUSSION,
      deadThisRound,
      Math.max(1, roundCount),
      seerInfo,
      voteRecords,
      nightState,
      gameLanguage,
      {
        signal: phaseExpressionSignal(),
        mixedModels,
        runWhenActive,
        deferCommit: commit => { commitSpeech = commit; },
        onSource: source => { dialogueSource = source; },
      },
      nextSpeaker.role === Role.WEREWOLF ? wolfHistoryRef.current : [],
    );
    await runWhenActive(async () => {
      const speechRound = Math.max(1, roundCount);
      globalBeliefTracker.setRound(speechRound);
      commitSpeech?.();
      // A local template line stands in when no model could speak. Its source
      // stays 'local' (no model is credited); the badge shows a neutral label.
      const localLine = dialogueSource.model === 'local';
      if (!response || (mixedModels && (!response[gameLanguage].trim()
        || (!localLine && !isVerifiedRemoteSource(dialogueSource, mixedModels))))) {
        skipUnavailableSpeech();
        return;
      }
      updateDialogueSource(nextSpeaker.id, dialogueSource);
      const committedSpeechText = gameLanguage === 'zh' ? (response.zh || response.en) : (response.en || response.zh);
      // Emit public speech VisibleEvent for AI speech commit (idempotent if commitSpeech already ingested it).
      globalBeliefTracker.updateFromSpeech(nextSpeaker.id, committedSpeechText, players, {
        round: speechRound,
        phase: GamePhase.DAY_DISCUSSION,
      });
      const ttsLogId = addLog(response.en, false, nextSpeaker.id, response.zh, 'speech', dialogueSource);
      // H2-A: every AI public speech, as delivered in the match language.
      replayRecorderRef.current?.recordSpeech({
        round: speechRound,
        phase: GamePhase.DAY_DISCUSSION,
        speakerId: nextSpeaker.id,
        text: committedSpeechText,
      });
      setSpokenPlayerIds(prev => new Set(prev).add(nextSpeaker.id));
      const ttsText = pickTranslationSource(
        { message: response.en, translation: response.zh, isSystem: false },
        gameLanguage,
      );
      if (!ttsText) return;
      try {
        await speechAudio.enqueue(
          ttsText,
          speechAudio.speechLangTag(ttsText, gameLanguage),
          nextSpeaker.id,
          ttsLogId,
          isGuest ? undefined : session?.accessToken,
        );
      } catch {
        // Audio is presentation-only; cancellation/failure never stalls play.
      }
    });
    await runWhenActive(() => setCurrentSpeaker(null));
  }, () => {
    if (mixedModels) {
      skipUnavailableSpeech();
      return;
    }
    addLog(`Player ${nextSpeaker.id} speech skipped (AI error).`, true, undefined, `AI error. Player ${nextSpeaker.id}'s speech was skipped.`, 'system');
    setSpokenPlayerIds(prev => new Set(prev).add(nextSpeaker.id));
    setCurrentSpeaker(null);
  });
};

export const runSettleVote = (
  ctx: DayResolutionContext,
  votes: Record<number, number>,
  votesByVoter: Record<number, number | null>,
  voteReasons: Record<number, string | undefined> = {},
): void => {
  const {
    roundCount, players, voteRecords, difficulty, replayRecorderRef,
    setVoteRecords, recordReplayBeliefSnapshots, addLog, setPhase,
    setPlayers, setWinner, setPendingHunterId, setHunterReturnPhase, recordDecisionTrace,
  } = ctx;

  const settleRound = Math.max(1, roundCount);
  const newVoteRecords = createVoteRecords(settleRound, votesByVoter);
  setVoteRecords(prev => [...prev, ...newVoteRecords]);
  // H2-A: one vote entry per voter (abstentions stay as `targetId: null`)
  // plus simultaneous belief broadcast AFTER all ballots are cast and BEFORE post-vote snapshot.
  for (const vote of newVoteRecords) {
    const reason = voteReasons[vote.voterId];
    replayRecorderRef.current?.recordVote({
      round: vote.round,
      voterId: vote.voterId,
      targetId: vote.targetId,
      ...(reason ? { reason } : {}),
    });
    if (vote.targetId !== null) {
      globalBeliefTracker.updateFromVote(vote.voterId, vote.targetId, {
        players,
        round: settleRound,
      });
    }
  }
  recordReplayBeliefSnapshots(settleRound);
  const voteLog = formatVoteRecordLog(newVoteRecords);
  addLog(voteLog.message, true, undefined, voteLog.translation, 'vote');

  const eliminatedPlayerId = resolveVoteResult(votes);
  if (!eliminatedPlayerId) {
    addLog('Tie vote. No one is exiled.', true, undefined, 'Tie vote. No one is exiled.', 'vote');
    setPhase(GamePhase.NIGHT_START);
    return;
  }

  const currentRound = Math.max(1, roundCount);
  const target = players.find(player => player.id === eliminatedPlayerId);
  const outcome = applyElimination(players, eliminatedPlayerId, 'VOTE');
  setPlayers(outcome.players);
  if (outcome.sparedByIdiot) {
    globalBeliefTracker.updateFromIdiotFlip(eliminatedPlayerId, outcome.players, { round: currentRound });
    replayRecorderRef.current?.recordElimination({
      round: currentRound,
      phase: GamePhase.DAY_VOTING,
      targetId: eliminatedPlayerId,
      cause: 'IDIOT_FLIP',
      revealedRole: Role.IDIOT,
      survived: true,
    });
    addLog(
      `Player ${eliminatedPlayerId} reveals Idiot and survives.`,
      true,
      undefined,
      `Player ${eliminatedPlayerId} reveals as the Idiot and survives, but loses their vote.`,
      'action',
    );
    setPhase(GamePhase.NIGHT_START);
    return;
  }

  const eliminatedSeat = outcome.players.find(player => player.id === eliminatedPlayerId);
  const revealedExileRole = eliminatedSeat?.isRevealed ? eliminatedSeat.role : null;
  globalBeliefTracker.updateFromDeath(eliminatedPlayerId, revealedExileRole, outcome.players, { round: currentRound });
  replayRecorderRef.current?.recordElimination({
    round: currentRound,
    phase: GamePhase.DAY_VOTING,
    targetId: eliminatedPlayerId,
    cause: 'VOTE',
    revealedRole: revealedExileRole,
  });
  addLog(`Player ${eliminatedPlayerId} was exiled.`, true, undefined, `Player ${eliminatedPlayerId} was exiled.`, 'vote');
  if (outcome.winner) {
    setWinner(outcome.winner);
    setPhase(GamePhase.GAME_OVER);
    return;
  }

  if (target?.role === Role.HUNTER) {
    if (target.isHuman) {
      setPendingHunterId(target.id);
      setHunterReturnPhase(GamePhase.NIGHT_START);
      setPhase(GamePhase.DAY_HUNTER_SHOT);
      return;
    }
    const shotDecision = selectAction(
      target,
      outcome.players,
      globalBeliefTracker,
      'SHOOT',
      currentRound,
      voteRecords,
      DIFFICULTY_CONFIGS[difficulty].actionAccuracy,
      { phase: GamePhase.DAY_HUNTER_SHOT },
    );
    recordDecisionTrace(shotDecision);
    const shot = shotDecision.targetId !== null
      ? outcome.players.find(player => player.isAlive && player.id === shotDecision.targetId && player.id !== target.id)
      : undefined;
    if (shot) {
      const shotOutcome = applyElimination(outcome.players, shot.id, 'HUNTER');
      const shotSeat = shotOutcome.players.find(player => player.id === shot.id);
      const revealedShotRole = shotSeat?.isRevealed ? shotSeat.role : null;
      globalBeliefTracker.updateFromDeath(shot.id, revealedShotRole, shotOutcome.players, { round: currentRound });
      replayRecorderRef.current?.recordElimination({
        round: currentRound,
        phase: GamePhase.DAY_HUNTER_SHOT,
        targetId: shot.id,
        cause: 'HUNTER',
        revealedRole: revealedShotRole,
      });
      addLog(`Hunter shoots Player ${shot.id}.`, true, undefined, `Hunter shoots Player ${shot.id}.`, 'action');
      setPlayers(shotOutcome.players);
      if (shotOutcome.winner) {
        setWinner(shotOutcome.winner);
        setPhase(GamePhase.GAME_OVER);
        return;
      }
    }
  }

  setPhase(GamePhase.NIGHT_START);
};

export const runFinishVote = async (ctx: DayResolutionContext, humanTargetId: number | null): Promise<void> => {
  const {
    phase, roundCount, me, players, logs, voteRecords,
    runCurrentAIPhase, stopPlayerClock, setVoteTimer, recordReplayPreVoteBeliefSnapshots,
    addLog, runWhenActive, waitForMatch, recordDecisionTrace, setPhase,
  } = ctx;

  if (phase !== GamePhase.DAY_VOTING) return;
  await runCurrentAIPhase(async () => {
    // The synchronous AI lock lets only the first click or expiry take the vote.
    stopPlayerClock();
    setVoteTimer(null);
    const votes: Record<number, number> = {};
    const votesByVoter: Record<number, number | null> = {};
    // H2-A: AI reasons come from the same action object used for the tally.
    const voteReasons: Record<number, string | undefined> = {};
    const currentRound = Math.max(1, roundCount);
    const humanCanVote = Boolean(me?.isAlive && me.canVote);

    // P1B: capture uncontaminated pre-vote belief snapshots BEFORE any updateFromVote runs.
    recordReplayPreVoteBeliefSnapshots(currentRound);

    if (humanCanVote && humanTargetId !== null && players.some(p => p.id === humanTargetId && p.isAlive)) {
      votes[humanTargetId] = (votes[humanTargetId] || 0) + 1;
      votesByVoter[MY_PLAYER_ID] = humanTargetId;
      addLog(`You voted Player ${humanTargetId}.`, true, undefined, `You voted for Player ${humanTargetId}.`, 'vote');
    } else {
      votesByVoter[MY_PLAYER_ID] = null;
      addLog('You have no vote or abstained.', true, undefined, 'You have no vote or abstained.', 'vote');
    }

    const aiVoters = players.filter(player => player.isAlive && !player.isHuman && player.canVote);
    for (const voter of aiVoters) {
      await runWhenActive(() => waitForMatch(180));
      const action = await runWhenActive(async () => {
        try {
          return await generateAIAction(voter, players, logs, 'VOTE', voteRecords, currentRound, {
            phase: GamePhase.DAY_VOTING,
            deferVoteBeliefUpdate: true,
          });
        } catch {
          // Failed AI vote counts as abstain — keep the tally moving.
          return null;
        }
      });
      recordDecisionTrace(action);
      const targetId = action?.targetId ?? null;
      if (action?.reason) voteReasons[voter.id] = action.reason;
      const counted = await runWhenActive(() => {
        votesByVoter[voter.id] = targetId ?? null;
        if (targetId) votes[targetId] = (votes[targetId] || 0) + 1;
        return true;
      });
      if (!counted) return;
    }

    await runWhenActive(() => runSettleVote(ctx, votes, votesByVoter, voteReasons));
  }, () => {
    addLog('AI error during voting. Night begins.', true, undefined, 'AI error during voting. Night begins.', 'system');
    setPhase(GamePhase.NIGHT_START);
  });
};

export const runHumanSpeechSubmit = (ctx: DayResolutionContext): void => {
  const {
    canProgress, currentSpeaker, playerClockRef, userInput, roundCount, players,
    replayRecorderRef, stopPlayerClock, addLog, setSpokenPlayerIds, setUserInput, setCurrentSpeaker,
  } = ctx;

  if (!canProgress() || currentSpeaker?.id !== MY_PLAYER_ID || !playerClockRef.current) return;
  const nextSpeech = normalizeHumanSpeech(userInput);
  if (!nextSpeech) return;
  recordHumanSpeech(/^(pass|skip|过|过了)[.。!！]*$/i.test(nextSpeech.trim()));
  stopPlayerClock();
  const speechRound = Math.max(1, roundCount);
  const logId = addLog(nextSpeech, false, MY_PLAYER_ID, nextSpeech, 'speech');
  globalBeliefTracker.setRound(speechRound);
  globalBeliefTracker.updateFromSpeech(MY_PLAYER_ID, nextSpeech, players, {
    round: speechRound,
    phase: GamePhase.DAY_DISCUSSION,
    eventId: `speech-human-r${speechRound}-s${MY_PLAYER_ID}-${logId}`,
  });
  // H2-A: human speech verbatim (seat only, never the player name).
  replayRecorderRef.current?.recordSpeech({
    round: speechRound,
    phase: GamePhase.DAY_DISCUSSION,
    speakerId: MY_PLAYER_ID,
    text: nextSpeech,
  });
  setSpokenPlayerIds(prev => new Set(prev).add(MY_PLAYER_ID));
  setUserInput('');
  setCurrentSpeaker(null);
};

export const runHunterShot = (ctx: DayResolutionContext, targetId: number): void => {
  const {
    pendingHunterId, players, roundCount, replayRecorderRef, hunterReturnPhase,
    addLog, setPlayers, setPendingHunterId, setWinner, setPhase,
  } = ctx;

  if (!pendingHunterId || !isTargetableAliveOther(players, pendingHunterId, targetId)) return;
  const currentRound = Math.max(1, roundCount);
  const outcome = applyElimination(players, targetId, 'HUNTER');
  const shotSeat = outcome.players.find(player => player.id === targetId);
  const revealedShotRole = shotSeat?.isRevealed ? shotSeat.role : null;
  globalBeliefTracker.updateFromDeath(targetId, revealedShotRole, outcome.players, { round: currentRound });
  replayRecorderRef.current?.recordElimination({
    round: currentRound,
    phase: GamePhase.DAY_HUNTER_SHOT,
    targetId,
    cause: 'HUNTER',
    revealedRole: revealedShotRole,
  });
  addLog(`Hunter shoots Player ${targetId}.`, true, undefined, `Hunter shoots Player ${targetId}.`, 'action');
  setPlayers(outcome.players);
  setPendingHunterId(null);
  if (outcome.winner) {
    setWinner(outcome.winner);
    setPhase(GamePhase.GAME_OVER);
    return;
  }
  if (hunterReturnPhase === GamePhase.DAY_DISCUSSION) enterDiscussion(ctx, outcome.players);
  else setPhase(GamePhase.NIGHT_START);
};
