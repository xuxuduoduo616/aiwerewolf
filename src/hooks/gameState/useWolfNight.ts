import React, { useEffect, useRef, useState } from 'react';
import type { ActionDecision } from '../../ai/actionSelector';
import { generateAIAction, generateWolfChat } from '../../ai/aiOrchestrator';
import { globalBeliefTracker } from '../../ai/beliefTracker';
import { wolfNightFallback } from '../../ai/wolfStrategy';
import {
  isVerifiedRemoteSource,
  LOCAL_DIALOGUE_SOURCE,
  UNAVAILABLE_DIALOGUE_SOURCE,
  type DialogueSource,
  type RoutedModelId,
} from '../../ai/modelRouting';
import { MAX_WOLF_CHAT_LENGTH } from '../../constants';
import { normalizeHumanSpeech } from '../../gameEngine';
import type { DisplayLanguage } from '../../i18n';
import type { ReplayRecorder } from '../../replay';
import type { HumanSkillCueKind } from '../../services/roleShowcaseConfig';
import * as speechAudio from '../../services/speechAudio';
import {
  GameLog,
  GamePhase,
  NightState,
  Player,
  Role,
  SupabaseSession,
  VoteRecord,
  WolfChatMessage,
} from '../../types';
import {
  MY_PLAYER_ID,
  pickRandomPlayer,
  WOLF_CHAT_DURATION_MS,
  WOLF_HUMAN_FIRST_MS,
} from './phaseHelpers';
import type { PhaseScope, PlayerClock } from './useMatchTimers';

export interface WolfLifecycleBridge {
  cancelWolfReply: () => void;
  clearWolfUi: () => void;
}

export interface AddLogFn {
  (
    message: string,
    isSystem: boolean,
    speakerId?: number,
    translation?: string,
    tone?: GameLog['tone'],
    dialogueSource?: DialogueSource,
    visibility?: GameLog['visibility'],
  ): string;
}

export interface UseWolfNightOptions {
  phaseScope: PhaseScope;
  pause: { isPaused: boolean };
  players: Player[];
  me: Player | undefined;
  logs: GameLog[];
  roundCount: number;
  voteRecords: VoteRecord[];
  gameLanguage: DisplayLanguage;
  userInput: string;
  setUserInput: React.Dispatch<React.SetStateAction<string>>;
  setNightState: React.Dispatch<React.SetStateAction<NightState>>;
  mixedModels: readonly RoutedModelId[] | undefined;
  isGuest: boolean;
  session: SupabaseSession | null;
  playerClockRef: React.MutableRefObject<PlayerClock | null>;
  replayRecorderRef: React.MutableRefObject<ReplayRecorder | null>;
  wolfLifecycleRef: React.MutableRefObject<WolfLifecycleBridge>;
  isCurrentPhase: () => boolean;
  canProgress: () => boolean;
  runWhenActive: <T>(work: () => T | Promise<T>) => Promise<T | undefined>;
  runCurrentAIPhase: (task: () => Promise<void>, onError: (error: unknown) => void) => Promise<void>;
  phaseExpressionSignal: () => AbortSignal;
  setPhase: (nextPhase: GamePhase) => void;
  addLog: AddLogFn;
  updateDialogueSource: (speakerId: number, source: DialogueSource) => void;
  recordDecisionTrace: (decision: ActionDecision | null | undefined) => void;
  emitHumanSkillCue: (kind: HumanSkillCueKind, targetId: number | null, round: number) => void;
}

export function useWolfNight({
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
  replayRecorderRef,
  wolfLifecycleRef,
  isCurrentPhase,
  canProgress,
  runWhenActive,
  runCurrentAIPhase,
  phaseExpressionSignal,
  setPhase,
  addLog,
  updateDialogueSource,
  recordDecisionTrace,
  emitHumanSkillCue,
}: UseWolfNightOptions) {
  const { phase } = phaseScope;
  const [wolfChat, setWolfChat] = useState<WolfChatMessage[]>([]);
  const [wolfCountdown, setWolfCountdown] = useState<number | null>(null);
  const [wolfThinking, setWolfThinking] = useState(false);
  const [wolfSpeakerId, setWolfSpeakerId] = useState<number | null>(null);

  const wolfHistoryRef = useRef<WolfChatMessage[]>([]);
  const wolfRequestRef = useRef<AbortController | null>(null);
  const wolfRevisionRef = useRef(0);
  const wolfKillRef = useRef<number | null>(null);

  const cancelWolfReply = () => {
    wolfRevisionRef.current += 1;
    if (wolfRequestRef.current) {
      wolfRequestRef.current.abort();
      wolfRequestRef.current = null;
      speechAudio.cancel();
    }
  };

  const clearWolfUi = () => {
    setWolfThinking(false);
    setWolfSpeakerId(null);
  };

  wolfLifecycleRef.current = { cancelWolfReply, clearWolfUi };

  // Local lines stand in when no model could voice a teammate.
  const acceptedWolfEntry = (entry: WolfChatMessage) => !mixedModels || Boolean(
    entry.message.trim() && entry.dialogueSource
      && (entry.dialogueSource.model === 'local' || isVerifiedRemoteSource(entry.dialogueSource, mixedModels)),
  );

  const appendWolfChat = (entry: WolfChatMessage): string | undefined => {
    // A public badge change would reveal which seats spoke privately at night.
    if (me?.role === Role.WEREWOLF && entry.speakerId !== MY_PLAYER_ID) {
      updateDialogueSource(entry.speakerId, entry.dialogueSource ?? LOCAL_DIALOGUE_SOURCE);
    }
    wolfHistoryRef.current = [...wolfHistoryRef.current, entry];
    setWolfChat(wolfHistoryRef.current);
    const seq = wolfHistoryRef.current.length;
    globalBeliefTracker.ingestVisibleEvent({
      eventId: `wolf-plan:r${entry.round}:s${entry.speakerId}:n${seq}`,
      seq,
      round: entry.round,
      phase: GamePhase.NIGHT_WEREWOLVES,
      visibility: 'wolf-team',
      kind: 'wolf-plan',
      actorId: entry.speakerId,
      payload: { message: entry.message },
    });
    replayRecorderRef.current?.recordWolfChat({ round: entry.round, speakerId: entry.speakerId, message: entry.message });
    // Private entries never enter the non-wolf human's log, even as a spectator.
    if (me?.role === Role.WEREWOLF) {
      return addLog(entry.message, false, entry.speakerId, entry.message, 'wolf', entry.dialogueSource, 'wolf-private');
    }
    return undefined;
  };

  const interruptWolfChat = () => {
    if (!isCurrentPhase() || phase !== GamePhase.NIGHT_WEREWOLVES || !me?.isAlive || me.role !== Role.WEREWOLF) return;
    phaseScope.wolfResponseStarted = true;
    phaseScope.wolfComposing = true;
    cancelWolfReply();
    setWolfThinking(false);
    setWolfSpeakerId(null);
  };

  const requestWolfResponses = async () => {
    if (!canProgress() || !playerClockRef.current || !me?.isAlive || me.role !== Role.WEREWOLF) return;
    phaseScope.wolfResponseStarted = true;
    cancelWolfReply();
    const revision = wolfRevisionRef.current;
    const request = new AbortController();
    wolfRequestRef.current = request;
    const active = () => isCurrentPhase() && revision === wolfRevisionRef.current && !request.signal.aborted;
    const runForReply = async <T,>(work: () => T | Promise<T>): Promise<T | undefined> => {
      if (!active()) return undefined;
      return runWhenActive(() => (active() ? work() : undefined));
    };
    try {
      for (const teammate of players.filter(player => player.isAlive && player.role === Role.WEREWOLF && !player.isHuman)) {
        if (!active()) return;
        await runForReply(() => {
          setWolfThinking(true);
          setWolfSpeakerId(teammate.id);
        });
        let commitChat: (() => void) | undefined;
        let chat: WolfChatMessage[];
        try {
          chat = await generateWolfChat(
            [teammate],
            players,
            logs,
            Math.max(1, roundCount),
            voteRecords,
            gameLanguage,
            {
              signal: request.signal,
              mixedModels,
              runWhenActive: runForReply,
              deferCommit: commit => { commitChat = commit; },
            },
            { history: wolfHistoryRef.current, confirmedTargetId: wolfKillRef.current },
          );
        } catch {
          // Even on an unexpected error the teammate answers with a plan line
          // in the game language, filled with this game's seats.
          chat = [{
            id: `wolf-fallback-${revision}-${teammate.id}`,
            round: Math.max(1, roundCount),
            speakerId: teammate.id,
            message: wolfNightFallback(teammate, players, wolfHistoryRef.current, gameLanguage, wolfKillRef.current),
            strategyTag: '补位',
            dialogueSource: LOCAL_DIALOGUE_SOURCE,
          }];
        }
        await runForReply(async () => {
          commitChat?.();
          setWolfThinking(false);
          const entry = chat.find(item => item.speakerId === teammate.id && acceptedWolfEntry(item));
          if (mixedModels && !entry) {
            updateDialogueSource(teammate.id, UNAVAILABLE_DIALOGUE_SOURCE);
            addLog(`Player ${teammate.id}’s reply was skipped. No model responded with usable dialogue.`, true, undefined, undefined, 'wolf', undefined, 'wolf-private');
          }
          if (entry) {
            const logId = appendWolfChat(entry);
            if (logId && active()) {
              try {
                await speechAudio.enqueue(
                  entry.message,
                  speechAudio.speechLangTag(entry.message, gameLanguage),
                  teammate.id,
                  logId,
                  isGuest ? undefined : session?.accessToken,
                );
              } catch {
                /* Audio failure cannot block the next teammate. */
              }
            }
          }
        });
      }
    } finally {
      await runForReply(() => {
        wolfRequestRef.current = null;
        setWolfThinking(false);
        setWolfSpeakerId(null);
      });
    }
  };

  // Give the human the opening move. Composing or recording keeps the pack
  // waiting for the submitted instruction; an idle player gets a 15s head start.
  useEffect(() => {
    if (phase === GamePhase.NIGHT_WEREWOLVES && me?.isAlive && me.role === Role.WEREWOLF
      && !phaseScope.wolfResponseStarted && wolfCountdown !== null && wolfCountdown > 0
      && wolfCountdown <= (WOLF_CHAT_DURATION_MS - WOLF_HUMAN_FIRST_MS) / 1000 && canProgress()) {
      void requestWolfResponses();
    }
  }, [phaseScope, wolfCountdown, pause]);

  const handleWolfChatSubmit = () => {
    if (!canProgress() || phase !== GamePhase.NIGHT_WEREWOLVES || !playerClockRef.current
      || !me?.isAlive || me.role !== Role.WEREWOLF) return;
    const message = normalizeHumanSpeech(userInput);
    if (!message || message.length > MAX_WOLF_CHAT_LENGTH) return;
    phaseScope.wolfComposing = false;
    appendWolfChat({
      id: `wolf-human-${Date.now()}-${wolfRevisionRef.current}`,
      round: Math.max(1, roundCount),
      speakerId: MY_PLAYER_ID,
      message,
      strategyTag: '补位',
    });
    setUserInput('');
    void requestWolfResponses();
  };

  const expireWolfChoice = () => {
    if (!canProgress() || !me?.isAlive || me.role !== Role.WEREWOLF) return;
    cancelWolfReply();
    setWolfThinking(false);
    setWolfSpeakerId(null);
    setUserInput('');
    if (wolfKillRef.current !== null) {
      setPhase(GamePhase.NIGHT_SEER);
      return;
    }
    // The same action selector used by an AI-only pack owns the timeout kill.
    void runCurrentAIPhase(async () => {
      const currentRound = Math.max(1, roundCount);
      const leader = players.find(player => player.isAlive && player.role === Role.WEREWOLF && !player.isHuman);
      const action = leader
        ? await generateAIAction(leader, players, logs, 'KILL', voteRecords, currentRound, { phase: GamePhase.NIGHT_WEREWOLVES })
        : null;
      await runWhenActive(() => {
        const valid = players.filter(player => player.isAlive && player.role !== Role.WEREWOLF);
        const target = valid.find(player => player.id === action?.targetId) ?? pickRandomPlayer(valid);
        wolfKillRef.current = target?.id ?? null;
        recordDecisionTrace(action);
        replayRecorderRef.current?.recordNightAction({
          round: currentRound,
          phase: GamePhase.NIGHT_WEREWOLVES,
          actorId: leader?.id ?? MY_PLAYER_ID,
          actionType: 'KILL',
          targetId: wolfKillRef.current,
          outcome: wolfKillRef.current !== null ? 'ACT' : 'NO_TARGET',
        });
        setNightState(prev => ({ ...prev, wolfKillId: wolfKillRef.current }));
        addLog(
          target ? `Time is up. Your pack chose Player ${target.id}.` : 'Time is up. No valid night target remains.',
          true,
          undefined,
          undefined,
          'wolf',
          undefined,
          'wolf-private',
        );
        setPhase(GamePhase.NIGHT_SEER);
      });
    }, () => {
      const target = pickRandomPlayer(players.filter(player => player.isAlive && player.role !== Role.WEREWOLF));
      wolfKillRef.current = target?.id ?? null;
      setNightState(prev => ({ ...prev, wolfKillId: wolfKillRef.current }));
      addLog('Time is up. The pack used a fallback night target.', true, undefined, undefined, 'wolf', undefined, 'wolf-private');
      setPhase(GamePhase.NIGHT_SEER);
    });
  };

  const skipWolfChat = () => {
    if (!canProgress() || phase !== GamePhase.NIGHT_WEREWOLVES || !me?.isAlive
      || me.role !== Role.WEREWOLF || wolfKillRef.current === null) return;
    setUserInput('');
    setPhase(GamePhase.NIGHT_SEER);
  };

  const handleWerewolfPhase = () => {
    if (phaseScope.wolfChatStarted) return;
    phaseScope.wolfChatStarted = true;
    const humanWolf = me?.role === Role.WEREWOLF && me.isAlive;
    const wolves = players.filter(player => player.role === Role.WEREWOLF && player.isAlive);
    const loadChat = async () => {
      if (!wolves.length) return;
      try {
        let commitChat: (() => void) | undefined;
        const chat = await generateWolfChat(
          wolves,
          players,
          logs,
          Math.max(1, roundCount),
          voteRecords,
          gameLanguage,
          {
            signal: phaseExpressionSignal(),
            mixedModels,
            runWhenActive,
            deferCommit: commit => { commitChat = commit; },
          },
          { history: wolfHistoryRef.current, confirmedTargetId: wolfKillRef.current },
        );
        await runWhenActive(() => {
          commitChat?.();
          chat.filter(acceptedWolfEntry).forEach(appendWolfChat);
        });
      } catch {
        /* Expression failure never blocks the night action. */
      }
    };
    if (humanWolf) return;

    void runCurrentAIPhase(async () => {
      await loadChat();
      const leader = wolves[0];
      const currentRound = Math.max(1, roundCount);
      const action = await runWhenActive(() =>
        leader
          ? generateAIAction(leader, players, logs, 'KILL', voteRecords, currentRound, { phase: GamePhase.NIGHT_WEREWOLVES })
          : null,
      );
      await runWhenActive(() => {
        const fallback = pickRandomPlayer(players.filter(player => player.isAlive && player.role !== Role.WEREWOLF));
        const targetId = action?.targetId || fallback?.id || null;
        recordDecisionTrace(action);
        if (leader) {
          replayRecorderRef.current?.recordNightAction({
            round: currentRound,
            phase: GamePhase.NIGHT_WEREWOLVES,
            actorId: leader.id,
            actionType: 'KILL',
            targetId,
            outcome: targetId !== null ? 'ACT' : 'NO_TARGET',
          });
        }
        if (targetId) setNightState(prev => ({ ...prev, wolfKillId: targetId }));
        setPhase(GamePhase.NIGHT_SEER);
      });
    }, () => {
      addLog('AI error. Default wolf target used.', true, undefined, 'AI error. Default wolf target used.', 'system');
      const fallback = pickRandomPlayer(players.filter(player => player.isAlive && player.role !== Role.WEREWOLF));
      if (fallback) setNightState(prev => ({ ...prev, wolfKillId: fallback.id }));
      setPhase(GamePhase.NIGHT_SEER);
    });
  };

  const confirmHumanWolfKill = (target: Player) => {
    if (!playerClockRef.current || wolfKillRef.current !== null || !target.isAlive) return;
    wolfKillRef.current = target.id;
    setNightState(prev => ({ ...prev, wolfKillId: target.id }));
    replayRecorderRef.current?.recordNightAction({
      round: Math.max(1, roundCount),
      phase: GamePhase.NIGHT_WEREWOLVES,
      actorId: MY_PLAYER_ID,
      actionType: 'KILL',
      targetId: target.id,
      outcome: 'ACT',
    });
    addLog(`Wolf target locked: Player ${target.id}.`, true, undefined, `Werewolf target locked: Player ${target.id}.`, 'wolf', undefined, 'wolf-private');
    emitHumanSkillCue('WOLF_KILL_CONFIRM', target.id, Math.max(1, roundCount));
    if (phaseScope.wolfResponseStarted && !phaseScope.wolfComposing) void requestWolfResponses();
  };

  const resetForNewMatch = () => {
    setWolfChat([]);
    wolfHistoryRef.current = [];
    wolfKillRef.current = null;
    setWolfThinking(false);
    setWolfSpeakerId(null);
    setWolfCountdown(null);
  };

  const resetForNewRound = () => {
    wolfKillRef.current = null;
  };

  return {
    wolfChat,
    wolfCountdown,
    setWolfCountdown,
    wolfThinking,
    wolfSpeakerId,
    wolfHistoryRef,
    expireWolfChoice,
    skipWolfChat,
    interruptWolfChat,
    handleWolfChatSubmit,
    handleWerewolfPhase,
    confirmHumanWolfKill,
    resetForNewMatch,
    resetForNewRound,
  };
}
