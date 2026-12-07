import { afterEach, describe, expect, it, vi } from 'vitest';
import { getRoleCamp } from '../../gameEngine';
import { GamePhase, Player, Role } from '../../types';
import {
  buildInitialMatchLogs,
  buildInitialPlayers,
  buildSpeakingQueue,
  computeSpeakingStatus,
  derivePhaseHint,
  formatNightDeathLog,
  formatVoteRecordLog,
  MY_PLAYER_ID,
  pickRandomPlayer,
} from './phaseHelpers';

const makePlayer = (id: number, overrides: Partial<Player> = {}): Player => ({
  id,
  name: `Player ${id}`,
  role: Role.VILLAGER,
  camp: getRoleCamp(overrides.role ?? Role.VILLAGER),
  isAlive: true,
  canVote: true,
  isRevealed: false,
  avatarUrl: `/avatar-${id}.png`,
  aiPersonality: 'Calm',
  aiModelLabel: 'TEST',
  traits: [],
  isHuman: id === MY_PLAYER_ID,
  isWolfHopper: false,
  publicClaims: [],
  privateKnowledge: [],
  suspicionMap: {},
  ...overrides,
});

describe('phaseHelpers', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('builds clockwise speaking order starting after lastDeadId and wraps around', () => {
    const alive = [1, 2, 4, 6, 8].map(id => makePlayer(id));

    expect(buildSpeakingQueue(alive, null).map(p => p.id)).toEqual([1, 2, 4, 6, 8]);
    expect(buildSpeakingQueue(alive, 3).map(p => p.id)).toEqual([4, 6, 8, 1, 2]);
    expect(buildSpeakingQueue(alive, 6).map(p => p.id)).toEqual([8, 1, 2, 4, 6]);
    // All higher IDs dead -> wrap back to lowest alive seat
    expect(buildSpeakingQueue(alive, 9).map(p => p.id)).toEqual([1, 2, 4, 6, 8]);
  });

  it('derives accurate phase hints for every human role and voting/speaking state', () => {
    expect(derivePhaseHint(undefined, GamePhase.NIGHT_SEER, { wolfKillId: null }, null)).toBe('');

    const wolf = makePlayer(1, { role: Role.WEREWOLF });
    expect(derivePhaseHint(wolf, GamePhase.NIGHT_WEREWOLVES, { wolfKillId: null }, null)).toContain('Share your plan first');
    expect(derivePhaseHint(wolf, GamePhase.NIGHT_WEREWOLVES, { wolfKillId: 4 }, null)).toContain('Night target confirmed');

    const seer = makePlayer(1, { role: Role.SEER });
    expect(derivePhaseHint(seer, GamePhase.NIGHT_SEER, { wolfKillId: null }, null)).toBe('Choose a player to check.');

    const witch = makePlayer(1, { role: Role.WITCH });
    expect(derivePhaseHint(witch, GamePhase.NIGHT_WITCH, { wolfKillId: null }, null)).toBe('Choose to save, poison, or pass.');

    const villager = makePlayer(1, { role: Role.VILLAGER, canVote: true });
    expect(derivePhaseHint(villager, GamePhase.DAY_DISCUSSION, { wolfKillId: null }, villager)).toBe('It is your turn to speak publicly.');
    expect(derivePhaseHint(villager, GamePhase.DAY_DISCUSSION, { wolfKillId: null }, makePlayer(2))).toBe('Waiting for the system and AI players.');
    expect(derivePhaseHint(villager, GamePhase.DAY_VOTING, { wolfKillId: null }, null)).toBe('Choose a player for the exile vote.');
    expect(derivePhaseHint({ role: Role.IDIOT, canVote: false }, GamePhase.DAY_VOTING, { wolfKillId: null }, null)).toContain('no vote');
    expect(derivePhaseHint(villager, GamePhase.DAY_HUNTER_SHOT, { wolfKillId: null }, null)).toBe('Hunter shot: choose a living player.');
  });

  it('computes speaking status badges accurately', () => {
    const spoken = new Set([2]);
    expect(computeSpeakingStatus(1, true, 1, spoken, GamePhase.DAY_DISCUSSION)).toBe('speaking');
    expect(computeSpeakingStatus(2, true, 1, spoken, GamePhase.DAY_DISCUSSION)).toBe('spoken');
    expect(computeSpeakingStatus(3, true, 1, spoken, GamePhase.DAY_DISCUSSION)).toBe('pending');
    expect(computeSpeakingStatus(3, false, 1, spoken, GamePhase.DAY_DISCUSSION)).toBe('none');
    expect(computeSpeakingStatus(1, true, 1, spoken, GamePhase.DAY_VOTING)).toBe('none');
  });

  it('builds initial players with human identity, avatar resolvers, wolf hopper, and private wolf knowledge', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.25);
    const players = buildInitialPlayers({
      shuffledRoles: [Role.WEREWOLF, Role.WEREWOLF, Role.VILLAGER, Role.SEER],
      playerName: 'Ranger',
      seatRoutes: [undefined, undefined, undefined],
      getHumanAvatarUrl: () => '/human-skin.png',
      getAiAvatarUrl: index => `/ai-${index}.png`,
    });

    expect(players).toHaveLength(4);
    expect(players[0]).toMatchObject({
      id: 1,
      name: 'Ranger',
      isHuman: true,
      avatarUrl: '/human-skin.png',
      aiPersonality: 'Human',
      aiModelLabel: 'HUMAN',
      isWolfHopper: false,
    });
    expect(players[0].privateKnowledge).toEqual(['狼队友：2号']);
    expect(players[1]).toMatchObject({
      id: 2,
      isHuman: false,
      avatarUrl: '/ai-1.png',
      isWolfHopper: true,
    });
    expect(players[1].privateKnowledge).toEqual(['狼队友：1号']);
    expect(players[2].privateKnowledge).toEqual([]);
    expect(players[1].aiSpeechPersonaId).toBeTruthy();
    expect(players[0].aiSpeechPersonaId).toBeUndefined();
  });

  it('builds initial match logs with optional Vite proxy notice and private wolf teammates line', () => {
    const wolfRoster = [
      makePlayer(1, { role: Role.WEREWOLF }),
      makePlayer(2, { role: Role.WEREWOLF, isHuman: false }),
      makePlayer(3, { role: Role.VILLAGER, isHuman: false }),
    ];

    const localLogs = buildInitialMatchLogs(wolfRoster, false, '5173', 1000);
    expect(localLogs.map(l => l.id)).toEqual(['init', 'proxy-1000', 'wolves-1000']);
    expect(localLogs[0].visibility).toBe('human-private');
    expect(localLogs[1].tone).toBe('warning');
    expect(localLogs[2].visibility).toBe('wolf-private');
    expect(localLogs[2].message).toContain('Player 2');

    const prodLogs = buildInitialMatchLogs([makePlayer(1, { role: Role.SEER })], true, '5173', 2000);
    expect(prodLogs.map(l => l.id)).toEqual(['init']);
  });

  it('formats night death logs, vote record logs, and picks random candidates safely', () => {
    expect(formatNightDeathLog([])).toEqual({
      message: 'Peaceful night.',
      translation: 'No one was eliminated last night.',
    });
    expect(formatNightDeathLog([2, 5])).toEqual({
      message: 'Deaths: 2, 5',
      translation: 'Eliminated last night: Player 2, Player 5',
    });

    expect(formatVoteRecordLog([
      { round: 1, voterId: 1, targetId: 3, phase: GamePhase.DAY_VOTING },
      { round: 1, voterId: 2, targetId: null, phase: GamePhase.DAY_VOTING },
    ])).toEqual({
      message: 'Vote record: 1->3, 2->skip',
      translation: 'Votes: Player 1 -> Player 3, Player 2 -> abstain',
    });

    expect(pickRandomPlayer([])).toBeUndefined();
    vi.spyOn(Math, 'random').mockReturnValue(Number.NaN);
    expect(pickRandomPlayer([makePlayer(4), makePlayer(7)])?.id).toBe(4);
  });
});
