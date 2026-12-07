import React, { useEffect, useRef, useState } from 'react';
import { globalBeliefTracker } from '../ai/beliefTracker';
import { resetAIMemory, setAIDifficulty } from '../ai/aiOrchestrator';
import { DEFAULT_EXPRESSION_MODEL, type AIExpressionModel, type AIExpressionModelId } from '../ai/modelCatalog';
import { createSeatRoutes, getVerifiedMixedRoutes, type DialogueSource, type RoutedModelId } from '../ai/modelRouting';
import { getAiAvatarUrl, getSkinAvatarUrl } from '../economy/skinAssets';
import { DEFAULT_DISPLAY_LANGUAGE, type DisplayLanguage } from '../i18n';
import { endMatch, startMatch } from '../services/matchTelemetry';
import { shuffleRoles } from '../services/roleDeal';
import type { HumanSkillCueEvent, HumanSkillCueKind } from '../services/roleShowcaseConfig';
import * as speechAudio from '../services/speechAudio';
import { preloadSpeechPools } from '../services/speechLibrary';
import {
  Difficulty,
  DIFFICULTY_CONFIGS,
  GameConfig,
  GameLog,
  GamePhase,
  GameRecord,
  NightState,
  Player,
  Role,
  SupabaseSession,
  UserProfile,
  VoteRecord,
  Winner,
} from '../types';
import { useAudioPrefs } from './gameState/audioPrefs';
import {
  runDayAnnounce,
  runDiscussionTurn,
  runFinishVote,
  runHumanSpeechSubmit,
  runHunterCheck,
  runHunterShot,
  type DayResolutionContext,
} from './gameState/dayResolution';
import { useMatchPersistence, useReplayCapture } from './gameState/matchRecords';
import {
  executeHumanSeerCheck,
  executeHumanWitchPoison,
  executeHumanWitchSave,
  executeHumanWitchSkip,
  runAISeerPhase,
  runAIWitchPhase,
  type NightActionContext,
} from './gameState/nightActions';
import {
  buildInitialMatchLogs,
  buildInitialPlayers,
  derivePhaseHint,
  MY_PLAYER_ID,
  resolveGameLanguage,
  resolvePublicPlayerName,
  runAIPhaseSafely,
  scrollLogTailIntoView,
  shouldAutoResolveVote,
} from './gameState/phaseHelpers';
import { usePlayerCountdownClock, type PhaseScope, type PlayerClock } from './gameState/useMatchTimers';
import { useWolfNight, type AddLogFn, type WolfLifecycleBridge } from './gameState/useWolfNight';

export {
  computeSpeakingStatus,
  computeVoteRemaining,
  resolveGameLanguage,
  resolvePublicPlayerName,
  runAIPhaseSafely,
  scrollLogTailIntoView,
  shouldAutoResolveVote,
  shouldAutoResolveVoteTimeout,
  shouldAutoSkipSpeech,
  tickSpeechTimer,
  VOTE_DURATION_MS,
  WOLF_CHAT_DURATION_MS,
  WOLF_HUMAN_FIRST_MS,
} from './gameState/phaseHelpers';

/** Module-level injectable clock. Tests override with vi.spyOn or direct assignment. */
export let nowFn: () => number = () => Date.now();

export interface AuthContext {
  session: SupabaseSession | null;
  isGuest: boolean;
  profile: UserProfile | null;
  records: GameRecord[];
  setRecords: React.Dispatch<React.SetStateAction<GameRecord[]>>;
  recordError: string;
  setRecordError: React.Dispatch<React.SetStateAction<string>>;
  authEmail: string;
  guestPrincipalId: string | null;
  publicName: string;
}

export interface StartGameOptions {
  selection?: AIExpressionModelId;
  models?: readonly AIExpressionModel[];
  /** Hold the first phase until releaseIntro() is called. */
  holdForIntro?: boolean;
}

export function useGameState(authContext: AuthContext) {
  const { session, isGuest, records, setRecords, setRecordError, guestPrincipalId, publicName } = authContext;

  const [config, setConfig] = useState<GameConfig | null>(null);
  const [difficulty, setDifficulty] = useState<Difficulty>('normal');
  const [gameLanguage, setGameLanguage] = useState<DisplayLanguage>(DEFAULT_DISPLAY_LANGUAGE);
  const [players, setPlayers] = useState<Player[]>([]);
  const [phaseScope, setPhaseScope] = useState<PhaseScope>({ phase: GamePhase.LOBBY, wolfChatStarted: false });
  const { phase } = phaseScope;
  const [logs, setLogs] = useState<GameLog[]>([]);
  const [selectedPlayerId, setSelectedPlayerId] = useState<number | null>(null);
  const [witchStatus, setWitchStatus] = useState({ hasSave: true, hasPoison: true });
  const [nightState, setNightState] = useState<NightState>({ wolfKillId: null, witchPoisonId: null, witchSaved: false });
  const [roundCount, setRoundCount] = useState(0);
  const [winner, setWinner] = useState<Winner>(null);
  const [isProcessingAI, setIsProcessingAI] = useState(false);
  // Keep a fresh view state even if two toggles are batched into one render,
  // so a cancelled phase delay is always rearmed when running.
  const [pause, setPause] = useState({ isPaused: false });
  // Opt-in hold so the opening ceremony can finish (and mask asset preloading)
  // before the first night timer starts. Off unless startGame asks for it.
  const [introPending, setIntroPending] = useState(false);
  const [humanSkillCue, setHumanSkillCue] = useState<HumanSkillCueEvent | null>(null);
  const [translateEnabled, setTranslateEnabled] = useState(true);
  const [userInput, setUserInput] = useState('');
  const [aiSeerLastCheck, setAiSeerLastCheck] = useState<{ targetId: number; isGood: boolean } | null>(null);
  const [humanSeerChecks, setHumanSeerChecks] = useState<Record<number, boolean>>({});
  const [speakingQueue, setSpeakingQueue] = useState<Player[]>([]);
  const [currentSpeaker, setCurrentSpeaker] = useState<Player | null>(null);
  const [deadThisRound, setDeadThisRound] = useState<number[]>([]);
  const [voteRecords, setVoteRecords] = useState<VoteRecord[]>([]);
  const [pendingHunterId, setPendingHunterId] = useState<number | null>(null);
  const [hunterReturnPhase, setHunterReturnPhase] = useState<GamePhase.DAY_DISCUSSION | GamePhase.NIGHT_START>(GamePhase.DAY_DISCUSSION);
  // NetEase rule: speech timer (60s per player)
  const [speechTimer, setSpeechTimer] = useState<number | null>(null);
  // Vote countdown: deadline-based timer for human during DAY_VOTING (10s)
  const [voteTimer, setVoteTimer] = useState<number | null>(null);
  // Track last eliminated player for clockwise speaking order
  const [lastEliminatedId, setLastEliminatedId] = useState<number | null>(null);
  // Per-player "finished speaking" tracking for the current day round
  const [spokenPlayerIds, setSpokenPlayerIds] = useState<Set<number>>(new Set());

  const logsEndRef = useRef<HTMLDivElement>(null);
  const matchGenerationRef = useRef(0);
  const matchActiveRef = useRef(false);
  const phaseScopeRef = useRef(phaseScope);
  const processingScopeRef = useRef<PhaseScope | null>(null);
  const pausedRef = useRef(false);
  const resumeWaitersRef = useRef(new Set<() => void>());
  const phaseDelayRef = useRef<(() => void) | null>(null);
  const playerClockRef = useRef<PlayerClock | null>(null);
  const phaseExpressionRef = useRef<AbortController | null>(null);
  const mixedModelsRef = useRef<readonly RoutedModelId[]>();
  const introReleasedGenerationRef = useRef<number | null>(null);
  const skillCueSeqRef = useRef(0);
  const timerCleanupsRef = useRef(new Set<() => void>());
  const wolfLifecycleRef = useRef<WolfLifecycleBridge>({ cancelWolfReply: () => {}, clearWolfUi: () => {} });

  const generation = matchGenerationRef.current;
  const isCurrentMatch = () => matchActiveRef.current && generation === matchGenerationRef.current;
  const isCurrentPhase = () => isCurrentMatch() && phaseScopeRef.current === phaseScope;
  const canProgress = () => isCurrentPhase() && !pausedRef.current
    && phase !== GamePhase.LOBBY && phase !== GamePhase.LOGIN && phase !== GamePhase.GAME_OVER;

  const trackTimer = (cleanup: () => void) => {
    const release = () => {
      cleanup();
      timerCleanupsRef.current.delete(release);
    };
    timerCleanupsRef.current.add(release);
    return release;
  };

  const wakeWaiters = () => {
    for (const resume of resumeWaitersRef.current) resume();
    resumeWaitersRef.current.clear();
  };

  const stopPlayerClock = () => {
    playerClockRef.current?.stop();
    playerClockRef.current = null;
  };

  const clearPhaseWork = () => {
    wolfLifecycleRef.current.cancelWolfReply();
    phaseExpressionRef.current?.abort();
    phaseExpressionRef.current = null;
    phaseDelayRef.current = null;
    for (const cleanup of timerCleanupsRef.current) cleanup();
    stopPlayerClock();
    processingScopeRef.current = null;
    wakeWaiters();
  };

  const setPhase = (nextPhase: GamePhase) => {
    if (phaseScopeRef.current.phase === nextPhase) return;
    const nextScope = { phase: nextPhase, wolfChatStarted: false };
    phaseScopeRef.current = nextScope;
    clearPhaseWork();
    setIsProcessingAI(false);
    wolfLifecycleRef.current.clearWolfUi();
    setPhaseScope(nextScope);
  };

  const invalidateMatch = () => {
    matchGenerationRef.current += 1;
    matchActiveRef.current = false;
    pausedRef.current = false;
    clearPhaseWork();
    speechAudio.cancel();
  };

  const togglePause = () => {
    if (!isCurrentPhase() || phase === GamePhase.GAME_OVER || phase === GamePhase.LOBBY || phase === GamePhase.LOGIN) return;
    const isPaused = !pausedRef.current;
    pausedRef.current = isPaused;
    setPause({ isPaused });
    if (isPaused) {
      phaseDelayRef.current?.();
      phaseDelayRef.current = null;
      playerClockRef.current?.pause();
      speechAudio.pause();
    } else {
      playerClockRef.current?.resume();
      speechAudio.resume();
      wakeWaiters();
    }
  };

  // Check and execute in the same turn of the event loop. An await followed
  // by a separate commit would let a new pause land between them.
  const runWhenActive = async <T,>(work: () => T | Promise<T>): Promise<T | undefined> => {
    while (isCurrentPhase() && pausedRef.current) {
      await new Promise<void>(resolve => resumeWaitersRef.current.add(resolve));
    }
    if (isCurrentPhase()) return work();
  };

  // Resolving a cancelled delay lets its caller exit through the generation
  // check without leaving a pending promise or running another AI request.
  const waitForMatch = (ms: number) => new Promise<void>(resolve => {
    const timer = window.setTimeout(() => release(), ms);
    const release = trackTimer(() => { window.clearTimeout(timer); resolve(); });
  });

  const runCurrentAIPhase = async (task: () => Promise<void>, onError: (error: unknown) => void) => {
    if (!canProgress() || processingScopeRef.current) return;
    processingScopeRef.current = phaseScope;
    await runAIPhaseSafely(value => {
      if (!value) processingScopeRef.current = null;
      setIsProcessingAI(value);
    }, task, onError, runWhenActive);
  };

  useEffect(() => () => invalidateMatch(), []);

  const me = players.find(player => player.id === MY_PLAYER_ID);
  const mixedModels = mixedModelsRef.current;
  const phaseExpressionSignal = () => (phaseExpressionRef.current ??= new AbortController()).signal;

  const addLog: AddLogFn = (
    message,
    isSystem,
    speakerId,
    translation,
    tone = isSystem ? 'system' : 'speech',
    dialogueSource,
    visibility,
  ) => {
    const id = `${Date.now()}-${Math.random()}`;
    setLogs(prev => [
      ...prev,
      {
        id,
        phase,
        message,
        translation,
        isSystem,
        speakerId,
        tone,
        ...(dialogueSource ? { dialogueSource } : {}),
        ...(visibility ? { visibility } : {}),
      },
    ]);
    return id;
  };

  const updateDialogueSource = (speakerId: number, source: DialogueSource) =>
    setPlayers(previous => previous.map(player => player.id === speakerId ? { ...player, aiDialogueSource: source } : player));

  const emitHumanSkillCue = (kind: HumanSkillCueKind, targetId: number | null, round: number): void => {
    skillCueSeqRef.current += 1;
    setHumanSkillCue({
      id: `skill-${matchGenerationRef.current}-${skillCueSeqRef.current}`,
      kind,
      actorId: MY_PLAYER_ID,
      targetId,
      round,
    });
  };

  const dismissHumanSkillCue = (id?: string): void => {
    setHumanSkillCue(prev => {
      if (!prev) return null;
      if (id && prev.id !== id) return prev;
      return null;
    });
  };

  const audioPrefs = useAudioPrefs(phase);

  const replayCapture = useReplayCapture({
    matchActiveRef,
    isCurrentMatch,
    phase,
    roundCount,
    winner,
    players,
  });

  const persistence = useMatchPersistence({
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
  });

  const wolfNight = useWolfNight({
    phaseScope,
    pause,
    players,
    me,
    logs,
    roundCount,
    voteRecords,
    gameLanguage,
    userInput,
    setUserInput,
    setNightState,
    mixedModels,
    isGuest,
    session,
    playerClockRef,
    replayRecorderRef: replayCapture.replayRecorderRef,
    wolfLifecycleRef,
    isCurrentPhase,
    canProgress,
    runWhenActive,
    runCurrentAIPhase,
    phaseExpressionSignal,
    setPhase,
    addLog,
    updateDialogueSource,
    recordDecisionTrace: replayCapture.recordDecisionTrace,
    emitHumanSkillCue,
  });

  const { wolfChat } = wolfNight;

  // Scroll logs to bottom
  useEffect(() => {
    scrollLogTailIntoView(logsEndRef.current);
  }, [logs, currentSpeaker, wolfChat]);

  const nightCtx: NightActionContext = {
    phase,
    me,
    players,
    logs,
    roundCount,
    difficulty,
    voteRecords,
    nightState,
    witchStatus,
    processingScopeRef,
    replayRecorderRef: replayCapture.replayRecorderRef,
    canProgress,
    runWhenActive,
    runCurrentAIPhase,
    setPhase,
    setNightState,
    setWitchStatus,
    setAiSeerLastCheck,
    setHumanSeerChecks,
    addLog,
    recordDecisionTrace: replayCapture.recordDecisionTrace,
    emitHumanSkillCue,
  };

  const dayCtx: DayResolutionContext = {
    phase,
    players,
    me,
    logs,
    roundCount,
    difficulty,
    gameLanguage,
    nightState,
    deadThisRound,
    lastEliminatedId,
    speakingQueue,
    currentSpeaker,
    voteRecords,
    aiSeerLastCheck,
    pendingHunterId,
    hunterReturnPhase,
    userInput,
    mixedModels,
    isGuest,
    session,
    playerClockRef,
    wolfHistoryRef: wolfNight.wolfHistoryRef,
    replayRecorderRef: replayCapture.replayRecorderRef,
    canProgress,
    stopPlayerClock,
    waitForMatch,
    runWhenActive,
    runCurrentAIPhase,
    phaseExpressionSignal,
    setPhase,
    setPlayers,
    setWinner,
    setDeadThisRound,
    setLastEliminatedId,
    setSpokenPlayerIds,
    setSpeakingQueue,
    setCurrentSpeaker,
    setPendingHunterId,
    setHunterReturnPhase,
    setVoteRecords,
    setVoteTimer,
    setUserInput,
    addLog,
    updateDialogueSource,
    recordDecisionTrace: replayCapture.recordDecisionTrace,
    recordReplayBeliefSnapshots: replayCapture.recordReplayBeliefSnapshots,
    recordReplayPreVoteBeliefSnapshots: replayCapture.recordReplayPreVoteBeliefSnapshots,
  };

  const expireHumanSpeech = () => {
    addLog('Time expired. Speech skipped.', true, undefined, 'Time expired. Speech skipped.', 'system');
    setSpokenPlayerIds(prev => new Set(prev).add(MY_PLAYER_ID));
    setCurrentSpeaker(null);
  };

  const finishVote = (humanTargetId: number | null) => runFinishVote(dayCtx, humanTargetId);

  usePlayerCountdownClock({
    phaseScope,
    generation,
    roundCount,
    currentSpeaker,
    me,
    isCurrentPhase,
    canProgress,
    getNow: () => nowFn(),
    pausedRef,
    processingScopeRef,
    playerClockRef,
    setWolfCountdown: wolfNight.setWolfCountdown,
    setVoteTimer,
    setSpeechTimer,
    onWolfTimeout: wolfNight.expireWolfChoice,
    onVoteTimeout: () => finishVote(null),
    onSpeechTimeout: expireHumanSpeech,
  });

  const beginNight = () => {
    setRoundCount(prev => prev + 1);
    setNightState({ wolfKillId: null, witchPoisonId: null, witchSaved: false });
    setDeadThisRound([]);
    setSelectedPlayerId(null);
    wolfNight.resetForNewRound();
    setUserInput('');
    addLog('Night falls. Close your eyes.', true, undefined, 'Night falls. Close your eyes.', 'system');
    setPhase(GamePhase.NIGHT_WEREWOLVES);
  };

  // Phase transition driver
  useEffect(() => {
    if (introPending || !canProgress() || winner || !players.length || processingScopeRef.current) return;
    const timer = window.setTimeout(() => {
      release();
      if (!canProgress() || processingScopeRef.current) return;
      if (phase === GamePhase.NIGHT_START) beginNight();
      else if (phase === GamePhase.NIGHT_WEREWOLVES) wolfNight.handleWerewolfPhase();
      else if (phase === GamePhase.NIGHT_SEER) void runAISeerPhase(nightCtx);
      else if (phase === GamePhase.NIGHT_WITCH) void runAIWitchPhase(nightCtx);
      else if (phase === GamePhase.DAY_ANNOUNCE) runDayAnnounce(dayCtx);
      else if (phase === GamePhase.DAY_HUNTER_CHECK) runHunterCheck(dayCtx);
      else if (phase === GamePhase.DAY_DISCUSSION) void runDiscussionTurn(dayCtx);
      else if (shouldAutoResolveVote(phase, me)) void finishVote(null);
    }, 700);

    const release = trackTimer(() => {
      window.clearTimeout(timer);
      if (phaseDelayRef.current === release) phaseDelayRef.current = null;
    });
    phaseDelayRef.current = release;
    return release;
  }, [phaseScope, generation, pause, players, isProcessingAI, winner, currentSpeaker, speakingQueue, deadThisRound, nightState, introPending]);

  const startGame = (nextConfig: GameConfig, language?: DisplayLanguage, options: StartGameOptions = {}) => {
    const playerName = resolvePublicPlayerName(publicName);
    if (!playerName) {
      setRecordError('A public identity is required before starting a game.');
      return;
    }
    invalidateMatch();
    matchActiveRef.current = true;
    introReleasedGenerationRef.current = null;
    setIntroPending(Boolean(options.holdForIntro));
    setHumanSkillCue(null);
    const nextLanguage = resolveGameLanguage(language);
    startMatch({ boardId: nextConfig.id, difficulty, language: nextLanguage, isGuest });
    setPause({ isPaused: false });
    setIsProcessingAI(false);
    setSpeechTimer(null);
    setVoteTimer(null);
    resetAIMemory();
    speechAudio.reset(); // new game: cancel audio, clear play-once dedupe
    setGameLanguage(nextLanguage);
    setAIDifficulty(DIFFICULTY_CONFIGS[difficulty].actionAccuracy);

    const shuffledRoles = shuffleRoles(nextConfig.roles);
    const selection = options.selection ?? DEFAULT_EXPRESSION_MODEL;
    const seatRoutes = createSeatRoutes(nextConfig.roles.length - 1, selection, difficulty, options.models);
    mixedModelsRef.current = selection === 'multi-ai-model' ? getVerifiedMixedRoutes(options.models ?? []) : undefined;
    const nextPlayers = buildInitialPlayers({
      shuffledRoles,
      playerName,
      seatRoutes,
      getHumanAvatarUrl: () => getSkinAvatarUrl(null),
      getAiAvatarUrl,
    });
    globalBeliefTracker.init(nextPlayers);

    replayCapture.initReplay({
      boardId: nextConfig.id,
      difficulty,
      language: nextLanguage,
      isGuest,
      players: nextPlayers,
    });

    setConfig(nextConfig);
    setPlayers(nextPlayers);
    // Warm the speech pools during the first night so the first daytime
    // speech never waits on a large JSON chunk download.
    if (!mixedModelsRef.current) void preloadSpeechPools(nextPlayers.map(player => player.role));

    setLogs(buildInitialMatchLogs(nextPlayers, Boolean(mixedModelsRef.current), window.location.port));
    setPhase(GamePhase.NIGHT_START);
    setRoundCount(0);
    setWinner(null);
    setWitchStatus({ hasSave: true, hasPoison: true });
    setNightState({ wolfKillId: null, witchPoisonId: null, witchSaved: false });
    setAiSeerLastCheck(null);
    setHumanSeerChecks({});
    setSpeakingQueue([]);
    setCurrentSpeaker(null);
    setDeadThisRound([]);
    setLastEliminatedId(null);
    setVoteRecords([]);
    wolfNight.resetForNewMatch();
    setSelectedPlayerId(null);
    setPendingHunterId(null);
    persistence.setSavedRecordId(null);
    setUserInput('');
    setRecordError('');
  };

  const leaveGame = () => {
    introReleasedGenerationRef.current = null;
    setIntroPending(false);
    setHumanSkillCue(null);
    if (!matchActiveRef.current) return;
    // H1-F/OBS-DENOM: only a match without a winner is an abandonment. A match
    // that already reached GAME_OVER was finalized by the effect below, and
    // `endMatch` would be a no-op anyway. The reason distinguishes the explicit
    // in-game leave from a page-lifecycle abandonment.
    if (!winner) endMatch({ completed: false, phase, rounds: roundCount, reason: 'leave-game' });
    invalidateMatch();
    resetAIMemory();
    globalBeliefTracker.reset();
    setPause({ isPaused: false });
    setIsProcessingAI(false);
    setCurrentSpeaker(null);
    setSpeechTimer(null);
    wolfNight.setWolfCountdown(null);
    setVoteTimer(null);
    setSelectedPlayerId(null);
    setHumanSeerChecks({});
    setLastEliminatedId(null);
    setUserInput('');
    setPhase(GamePhase.LOBBY);
  };

  const handleHumanSpeechSubmit = () => runHumanSpeechSubmit(dayCtx);

  const handlePlayerAction = (targetId: number) => {
    if (!canProgress() || processingScopeRef.current) return;
    // Hunter shot: a dead Hunter can still act (the only dead-human action path)
    if (phase === GamePhase.DAY_HUNTER_SHOT && pendingHunterId === MY_PLAYER_ID) {
      runHunterShot(dayCtx, targetId);
      return;
    }
    const target = players.find(player => player.id === targetId);
    if (!me?.isAlive || !target) return;

    if (phase === GamePhase.NIGHT_WEREWOLVES && me.role === Role.WEREWOLF) {
      wolfNight.confirmHumanWolfKill(target);
    } else if (phase === GamePhase.NIGHT_SEER && me.role === Role.SEER) {
      executeHumanSeerCheck(nightCtx, target);
    } else if (phase === GamePhase.NIGHT_WITCH && me.role === Role.WITCH) {
      executeHumanWitchPoison(nightCtx, targetId);
    } else if (phase === GamePhase.DAY_HUNTER_SHOT) {
      runHunterShot(dayCtx, targetId);
    } else if (phase === GamePhase.DAY_VOTING) {
      if (!me.canVote || !target.isAlive) return;
      void finishVote(targetId);
    }
  };

  const handleWitchSave = () => executeHumanWitchSave(nightCtx);
  const skipWitch = () => executeHumanWitchSkip(nightCtx);

  const selectedPlayer = players.find(p => p.id === selectedPlayerId);
  const phaseHint = derivePhaseHint(me, phase, nightState, currentSpeaker);

  const releaseIntro = (): void => {
    if (introReleasedGenerationRef.current === matchGenerationRef.current) return;
    introReleasedGenerationRef.current = matchGenerationRef.current;
    setIntroPending(false);
  };

  const skipCurrentSpeech = (): void => {
    if (!canProgress()) return;
    // Cancels the in-flight utterance; the awaited enqueue promise settles and
    // the AI turn advances to the next speaker immediately.
    speechAudio.cancel();
  };

  return {
    // state
    config, players, phase, setPhase, logs,
    difficulty, setDifficulty,
    gameLanguage,
    selectedPlayerId, setSelectedPlayerId,
    witchStatus, nightState, roundCount, winner,
    isProcessingAI, isPaused: pause.isPaused,
    isMuted: audioPrefs.isMuted, setIsMuted: audioPrefs.setIsMuted,
    audioVolume: audioPrefs.audioVolume, setAudioVolume: audioPrefs.setAudioVolume,
    ttsEnabled: audioPrefs.ttsEnabled, setTtsEnabled: audioPrefs.setTtsEnabled,
    ttsRate: audioPrefs.ttsRate, setTtsRate: audioPrefs.setTtsRate,
    translateEnabled, setTranslateEnabled,
    userInput, setUserInput,
    speakingQueue, currentSpeaker, spokenPlayerIds,
    deadThisRound, voteRecords,
    wolfChat,
    wolfCountdown: wolfNight.wolfCountdown,
    wolfThinking: wolfNight.wolfThinking,
    wolfSpeakerId: wolfNight.wolfSpeakerId,
    pendingHunterId,
    savedRecordId: persistence.savedRecordId,
    speechTimer, voteTimer, aiSeerLastCheck, humanSeerChecks,
    // derived
    me, selectedPlayer, phaseHint,
    logsEndRef,
    // actions
    startGame, leaveGame, handlePlayerAction,
    handleWitchSave, skipWitch,
    finishVote, handleHumanSpeechSubmit,
    skipCurrentSpeech, togglePause,
    handleWolfChatSubmit: wolfNight.handleWolfChatSubmit,
    interruptWolfChat: wolfNight.interruptWolfChat,
    skipWolfChat: wolfNight.skipWolfChat,
    introPending, releaseIntro,
    humanSkillCue, dismissHumanSkillCue,
  };
}
