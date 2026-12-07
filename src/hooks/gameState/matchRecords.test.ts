import { afterEach, describe, expect, it } from 'vitest';
import { globalBeliefTracker } from '../../ai/beliefTracker';
import { MODE_9_PLAYER } from '../../constants';
import { getRoleCamp } from '../../gameEngine';
import { Player, Role } from '../../types';
import { buildBaseGameRecord, buildBeliefSnapshots } from './matchRecords';

const makePlayer = (id: number, role: Role, isAlive = true): Player => ({
  id,
  name: `Player ${id}`,
  role,
  camp: getRoleCamp(role),
  isAlive,
  canVote: isAlive,
  isRevealed: false,
  avatarUrl: `/p${id}.png`,
  aiPersonality: id === 1 ? 'Human' : 'Calm',
  aiModelLabel: id === 1 ? 'HUMAN' : 'LOCAL',
  traits: [],
  isHuman: id === 1,
  isWolfHopper: false,
  publicClaims: [],
  privateKnowledge: [],
  suspicionMap: {},
});

describe('matchRecords helpers', () => {
  afterEach(() => {
    globalBeliefTracker.reset();
  });

  it('builds WIN/LOSE base game records for both camps and floors rounds at 1', () => {
    const wolfWin = buildBaseGameRecord({
      config: MODE_9_PLAYER,
      me: { role: Role.WEREWOLF },
      winner: 'WEREWOLVES',
      roundCount: 0,
      logs: [],
      userId: 'user-1',
    });
    expect(wolfWin).toMatchObject({
      userId: 'user-1',
      boardId: MODE_9_PLAYER.id,
      role: Role.WEREWOLF,
      result: 'WIN',
      rounds: 1,
    });

    const villagerLoss = buildBaseGameRecord({
      config: MODE_9_PLAYER,
      me: { role: Role.SEER },
      winner: 'WEREWOLVES',
      roundCount: 4,
      logs: [],
      userId: 'user-2',
    });
    expect(villagerLoss).toMatchObject({
      result: 'LOSE',
      rounds: 4,
    });
  });

  it('projects belief snapshots for living AI seats only and excludes self and dead seats', () => {
    const players = [
      makePlayer(1, Role.VILLAGER, true),
      makePlayer(2, Role.WEREWOLF, true),
      makePlayer(3, Role.SEER, true),
      makePlayer(4, Role.WITCH, false),
    ];

    globalBeliefTracker.reset();
    expect(buildBeliefSnapshots(players, 1)).toEqual([]);

    globalBeliefTracker.init(players);
    const snapshots = buildBeliefSnapshots(players, 2);
    expect(snapshots.map(s => s.actorId)).toEqual([2, 3]);
    for (const snapshot of snapshots) {
      expect(snapshot.round).toBe(2);
      // 3 living players -> each living AI has 2 living non-self targets
      expect(snapshot.scores).toHaveLength(2);
      expect(snapshot.scores.some(s => s.targetId === snapshot.actorId)).toBe(false);
      expect(snapshot.scores.some(s => s.targetId === 4)).toBe(false);
    }
  });
});
