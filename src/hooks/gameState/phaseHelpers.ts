import { getExpressionModel } from '../../ai/modelCatalog';
import { UNAVAILABLE_DIALOGUE_SOURCE, type RoutedModelId } from '../../ai/modelRouting';
import { AI_NAMES } from '../../constants';
import { createSuspicionMap, getRoleCamp } from '../../gameEngine';
import { DEFAULT_DISPLAY_LANGUAGE, type DisplayLanguage } from '../../i18n';
import { CUSTOM_AI_STYLES, pickRolePersona } from '../../services/aiStyles';
import { GameLog, GamePhase, NightState, Player, Role, VoteRecord } from '../../types';

const AI_STYLE_KEYS = Object.keys(CUSTOM_AI_STYLES);

export const MY_PLAYER_ID = 1;
export const SPEECH_DURATION = 60; // seconds per player

/** Vote-phase countdown duration in ms. Single definition — no scattered 10s. */
export const VOTE_DURATION_MS = 10_000;
export const WOLF_CHAT_DURATION_MS = 120_000;
export const WOLF_HUMAN_FIRST_MS = 15_000;

const LOCAL_VITE_PORTS = new Set(['5173', '4173', '4174', '4175']);

export const ROLE_LABELS_EN: Record<Role, string> = {
  [Role.WEREWOLF]: 'Werewolf',
  [Role.VILLAGER]: 'Villager',
  [Role.SEER]: 'Seer',
  [Role.WITCH]: 'Witch',
  [Role.HUNTER]: 'Hunter',
  [Role.IDIOT]: 'Idiot',
};

export const ROLE_DESCRIPTIONS_EN: Record<Role, string> = {
  [Role.WEREWOLF]: 'Choose a victim with your pack at night and conceal your identity during the day.',
  [Role.VILLAGER]: 'Find the werewolves through speeches, votes, and deduction.',
  [Role.SEER]: 'Check one player each night to learn whether they are a werewolf.',
  [Role.WITCH]: 'Use one antidote and one poison during the game.',
  [Role.HUNTER]: 'When killed normally, you may shoot one player.',
  [Role.IDIOT]: 'If exiled, reveal and survive but lose your vote.',
};

/**
 * P0 fix (dead-player-vote-autoresolve): during DAY_VOTING the phase driver
 * must auto-resolve the vote when the human has no vote (dead, or vote lost
 * e.g. revealed Idiot) — otherwise nothing ever calls finishVote and the game
 * soft-locks until the dead spectator clicks "NO VOTE". A living human who
 * can vote is still waited on indefinitely.
 */
export const shouldAutoResolveVote = (
  phase: GamePhase,
  me: Pick<Player, 'isAlive' | 'canVote'> | undefined,
): boolean => phase === GamePhase.DAY_VOTING && !(me?.isAlive && me.canVote);

/**
 * Pure helper: derive displayed seconds from a fixed deadline.
 * Returns ceil((deadline - now) / 1000), floored at 0 (never negative).
 * Background-tab safe: recomputes from the deadline, not a decrement counter.
 */
export const computeVoteRemaining = (deadline: number, now: number): number =>
  Math.max(0, Math.ceil((deadline - now) / 1000));

/**
 * Pure predicate: has the vote deadline been reached?
 * null deadline (inactive/cleared timer) always returns false.
 */
export const shouldAutoResolveVoteTimeout = (
  deadline: number | null,
  now: number,
): boolean => deadline !== null && now >= deadline;

/**
 * P0 fix (night-pipeline-exception-safety): every isProcessingAI block must
 * reset the flag even when an AI call rejects (e.g. the dynamic geminiAdapter
 * chunk failing to load after a redeploy). Without this, the phase driver
 * early-returns on isProcessingAI forever and the game wedges on the
 * "AI正在思考局势..." spinner.
 *
 * Never rejects: errors are routed to onError so callers can log a system
 * line and apply a safe default action; the flag always resets in finally,
 * and the caller's phase advance after the await runs on both paths.
 */
export const runAIPhaseSafely = async (
  setProcessing: (value: boolean) => void,
  task: () => Promise<void>,
  onError: (error: unknown) => void,
  commit: (work: () => void) => void | Promise<void> = work => work(),
): Promise<void> => {
  setProcessing(true);
  try {
    await task();
  } catch (error) {
    await commit(() => onError(error));
  } finally {
    await commit(() => setProcessing(false));
  }
};

/**
 * lobby-language-authority: the lobby selection is snapshotted once at
 * startGame as the fixed game language for all AI generation; a missing value
 * uses the English default.
 */
export const resolveGameLanguage = (language?: DisplayLanguage): DisplayLanguage =>
  language ?? DEFAULT_DISPLAY_LANGUAGE;

export const scrollLogTailIntoView = (
  element: Pick<Element, 'scrollIntoView'> | null,
): void => {
  element?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
};

/**
 * P0 fix (speech-timer-autoskip-fix): the speech-timer tick must land on 0 so
 * the auto-skip effect can fire. The old tick jumped 1 → null, and the
 * auto-skip guard (speechTimer !== 0) then early-returned forever — the human
 * speech phase permanently stalled. An inactive timer (null) stays null; an
 * active timer counts down to 0, never negative, and stays at 0 until the
 * timer effect resets it.
 */
export const tickSpeechTimer = (value: number | null): number | null => {
  if (value === null) return null;
  return Math.max(0, value - 1);
};

/**
 * Auto-skip guard: fires only when an active speech timer has reached 0 AND
 * the current speaker is the human. An inactive timer (null) or a non-human
 * speaker never triggers it.
 */
export const shouldAutoSkipSpeech = (
  speechTimer: number | null,
  currentSpeakerId: number | undefined,
): boolean => speechTimer === 0 && currentSpeakerId === MY_PLAYER_ID;

/**
 * Pure helper: derive the speaking-status badge for a single player card so
 * the logic can be unit-tested without jsdom.
 */
export const computeSpeakingStatus = (
  playerId: number,
  isAlive: boolean,
  currentSpeakerId: number | undefined,
  spokenPlayerIds: Set<number>,
  phase: GamePhase,
): 'speaking' | 'spoken' | 'pending' | 'none' => {
  if (phase !== GamePhase.DAY_DISCUSSION) return 'none';
  if (!isAlive) return 'none';
  if (currentSpeakerId === playerId) return 'speaking';
  if (spokenPlayerIds.has(playerId)) return 'spoken';
  return 'pending';
};

export const resolvePublicPlayerName = (publicName: string): string | null => {
  const normalized = publicName.trim();
  return normalized || null;
};

export const pickRandomPlayer = (candidates: Player[]): Player | undefined => {
  if (candidates.length === 0) return undefined;
  const raw = Math.random();
  const clamped = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 1 - Number.EPSILON) : 0;
  return candidates[Math.floor(clamped * candidates.length)];
};

/**
 * NetEase rule: clockwise speaking order starting from dead player's next seat.
 */
export const buildSpeakingQueue = (alivePlayers: Player[], lastDeadId: number | null): Player[] => {
  if (!lastDeadId) return alivePlayers;
  // Find the first alive player whose id is greater than lastDeadId
  const startIdx = alivePlayers.findIndex(p => p.id > lastDeadId);
  if (startIdx === -1) return alivePlayers; // wrap: all higher IDs dead
  return [...alivePlayers.slice(startIdx), ...alivePlayers.slice(0, startIdx)];
};

export const derivePhaseHint = (
  me: Pick<Player, 'role' | 'canVote'> | undefined,
  phase: GamePhase,
  nightState: Pick<NightState, 'wolfKillId'>,
  currentSpeaker: Pick<Player, 'id'> | null,
): string => {
  if (!me) return '';
  if (phase === GamePhase.NIGHT_WEREWOLVES && me.role === Role.WEREWOLF) {
    return nightState.wolfKillId !== null
      ? 'Night target confirmed. Keep coordinating with your pack, or skip night chat.'
      : 'Share your plan first. Confirm a night target before time runs out, or let your pack choose.';
  }
  if (phase === GamePhase.NIGHT_SEER && me.role === Role.SEER) return 'Choose a player to check.';
  if (phase === GamePhase.NIGHT_WITCH && me.role === Role.WITCH) return 'Choose to save, poison, or pass.';
  if (phase === GamePhase.DAY_DISCUSSION && currentSpeaker?.id === MY_PLAYER_ID) return 'It is your turn to speak publicly.';
  if (phase === GamePhase.DAY_VOTING) {
    return me.canVote ? 'Choose a player for the exile vote.' : 'You have no vote and can only observe this round.';
  }
  if (phase === GamePhase.DAY_HUNTER_SHOT) return 'Hunter shot: choose a living player.';
  return 'Waiting for the system and AI players.';
};

export interface BuildInitialPlayersParams {
  shuffledRoles: readonly Role[];
  playerName: string;
  seatRoutes: readonly (RoutedModelId | undefined)[];
  getHumanAvatarUrl: () => string;
  getAiAvatarUrl: (index: number) => string;
}

export const buildInitialPlayers = ({
  shuffledRoles,
  playerName,
  seatRoutes,
  getHumanAvatarUrl,
  getAiAvatarUrl,
}: BuildInitialPlayersParams): Player[] => {
  const wolfIndices: number[] = [];
  const basePlayers: Player[] = shuffledRoles.map((role, index) => {
    const isHuman = index === 0;
    const assigned = seatRoutes[index - 1];
    const styleKey = AI_STYLE_KEYS[Math.floor(Math.random() * AI_STYLE_KEYS.length)];
    const styleConf = CUSTOM_AI_STYLES[styleKey];
    if (role === Role.WEREWOLF && !isHuman) wolfIndices.push(index);

    return {
      id: index + 1,
      name: isHuman ? playerName : AI_NAMES[index % AI_NAMES.length],
      role,
      camp: getRoleCamp(role),
      isAlive: true,
      canVote: true,
      isRevealed: false,
      avatarUrl: isHuman ? getHumanAvatarUrl() : getAiAvatarUrl(index),
      aiPersonality: isHuman ? 'Human' : styleConf.label,
      aiModelLabel: isHuman ? 'HUMAN' : assigned ? getExpressionModel(assigned).label : '',
      aiStyleId: isHuman ? undefined : styleKey,
      aiAssignedModel: assigned,
      aiDialogueSource: !isHuman && !assigned ? UNAVAILABLE_DIALOGUE_SOURCE : undefined,
      traits: isHuman ? [] : [styleKey],
      isHuman,
      isWolfHopper: false,
      publicClaims: [],
      privateKnowledge: [],
      suspicionMap: {},
    };
  });

  if (wolfIndices.length > 0) {
    basePlayers[wolfIndices[Math.floor(Math.random() * wolfIndices.length)]].isWolfHopper = true;
  }

  return basePlayers.map(player => ({
    ...player,
    ...(!player.isHuman && { aiSpeechPersonaId: pickRolePersona().id }),
    suspicionMap: createSuspicionMap(player.id, basePlayers),
    privateKnowledge: player.role === Role.WEREWOLF
      ? [`狼队友：${basePlayers.filter(p => p.role === Role.WEREWOLF && p.id !== player.id).map(p => `${p.id}号`).join('、') || '无'}`]
      : [],
  }));
};

export const buildInitialMatchLogs = (
  players: readonly Player[],
  hasMixedModels: boolean,
  locationPort: string,
  nowMs: number = Date.now(),
): GameLog[] => {
  const humanRole = players[0].role;
  const localProxyNotice: GameLog[] = !hasMixedModels && LOCAL_VITE_PORTS.has(locationPort)
    ? [{
        id: `proxy-${nowMs}`,
        phase: GamePhase.LOBBY,
        message: 'Local Vite preview does not run Netlify Functions. AI fallback speech is active.',
        translation: 'Local Vite preview does not run Netlify Functions. AI fallback speech is active. Deploy to Netlify with API_KEY configured to enable server-side Gemini.',
        isSystem: true,
        tone: 'warning',
      }]
    : [];

  const initialLogs: GameLog[] = [
    {
      id: 'init',
      phase: GamePhase.LOBBY,
      message: `Game Start. You are ${humanRole}.`,
      translation: `Game start. Your role is ${ROLE_LABELS_EN[humanRole]}. ${ROLE_DESCRIPTIONS_EN[humanRole]}`,
      isSystem: true,
      tone: 'system',
      visibility: 'human-private',
    },
    ...localProxyNotice,
  ];

  if (humanRole === Role.WEREWOLF) {
    const teammates = players
      .filter(player => player.role === Role.WEREWOLF && player.id !== MY_PLAYER_ID)
      .map(player => `Player ${player.id}`);
    initialLogs.push({
      id: `wolves-${nowMs}`,
      phase: GamePhase.LOBBY,
      message: `Wolf teammates: ${teammates.join(', ') || 'none'}.`,
      translation: `Your werewolf teammates: ${teammates.join(', ') || 'none'}. Open the werewolf channel at night.`,
      isSystem: true,
      tone: 'wolf',
      visibility: 'wolf-private',
    });
  }

  return initialLogs;
};

export const formatNightDeathLog = (deadIds: readonly number[]): { message: string; translation: string } => ({
  message: deadIds.length ? `Deaths: ${deadIds.join(', ')}` : 'Peaceful night.',
  translation: deadIds.length
    ? `Eliminated last night: ${deadIds.map(id => `Player ${id}`).join(', ')}`
    : 'No one was eliminated last night.',
});

export const formatVoteRecordLog = (records: readonly VoteRecord[]): { message: string; translation: string } => ({
  message: `Vote record: ${records.map(v => `${v.voterId}->${v.targetId || 'skip'}`).join(', ')}`,
  translation: `Votes: ${records.map(v => `Player ${v.voterId} -> ${v.targetId ? `Player ${v.targetId}` : 'abstain'}`).join(', ')}`,
});
