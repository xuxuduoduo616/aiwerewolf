import { describe, expect, it } from 'vitest';
import { buildTemplateSpeech, pickTemplateTarget } from './speechTemplates';
import { getRoleCamp } from '../gameEngine';
import { guardSpeechText } from '../services/rosterGuard';
import { Role, type Player } from '../types';

const mk = (id: number, role: Role, isAlive = true): Player => ({
  id, name: `P${id}`, role, camp: getRoleCamp(role), isAlive, canVote: true, isRevealed: false,
  avatarUrl: '', aiPersonality: '', traits: [], aiModelLabel: '', isHuman: id === 1,
  publicClaims: [], privateKnowledge: [], suspicionMap: {},
});

const NINE: Role[] = [
  Role.VILLAGER, Role.WEREWOLF, Role.WEREWOLF, Role.WEREWOLF,
  Role.SEER, Role.WITCH, Role.HUNTER, Role.VILLAGER, Role.VILLAGER,
];
const TWELVE: Role[] = [
  Role.VILLAGER, Role.WEREWOLF, Role.WEREWOLF, Role.WEREWOLF, Role.WEREWOLF,
  Role.SEER, Role.WITCH, Role.HUNTER, Role.IDIOT, Role.VILLAGER, Role.VILLAGER, Role.VILLAGER,
];
const board = (roles: Role[], dead: number[] = []) => roles.map((role, i) => mk(i + 1, role, !dead.includes(i + 1)));
const seats = (text: string) => [...text.matchAll(/(?<!\d)(\d+)号|Player (\d+)/g)].map(m => Number(m[1] ?? m[2]));
const VAGUE = /那位玩家|另一位玩家|外置位|that player|the other player|the quietest seat/i;

describe('buildTemplateSpeech — role templates with real seats', () => {
  it.each([['9p', NINE], ['12p', TWELVE]] as const)('fills only living, legal seats for every role in %s games', (_label, roles) => {
    for (const dead of [[], [3, 7]]) {
      const players = board(roles, dead);
      for (const speaker of players.filter(p => p.isAlive && !p.isHuman)) {
        for (const round of [1, 2, 3, 4]) {
          const speech = buildTemplateSpeech({ speaker, players, round, seerInfo: null, deadThisRound: dead });
          for (const [lang, text] of [['zh', speech.zh], ['en', speech.en]] as const) {
            expect(text, text).not.toMatch(VAGUE);
            const guard = guardSpeechText(text, players, lang);
            expect(guard.ok, text).toBe(true);
            expect(guard.repaired, text).toBe(false);
          }
          expect(speech.en).not.toMatch(/[\p{Script=Han}]/u);
          expect(speech.zh).not.toMatch(/[A-Za-z]{2,}/);
          // The target (every seat not in the death note) is alive and not the speaker.
          const targets = seats(speech.zh).filter(id => !dead.includes(id));
          expect(targets.length).toBeGreaterThan(0);
          for (const id of targets) {
            const target = players.find(p => p.id === id)!;
            expect(target.isAlive).toBe(true);
            expect(id).not.toBe(speaker.id);
            if (speaker.role === Role.WEREWOLF) expect(target.role).not.toBe(Role.WEREWOLF);
          }
          expect(seats(speech.en).sort()).toEqual(seats(speech.zh).sort());
        }
      }
    }
  });

  it('uses the speaker’s suspect when it is a legal target and varies the line by round', () => {
    const players = board(NINE);
    const speaker = players[7];
    const r1 = buildTemplateSpeech({ speaker, players, round: 1, seerInfo: null, suspectId: 6 });
    const r2 = buildTemplateSpeech({ speaker, players, round: 2, seerInfo: null, suspectId: 6 });
    expect(r1.zh).toContain('6号');
    expect(r2.zh).toContain('6号');
    expect(r1.zh).not.toBe(r2.zh);
  });

  it('ignores an illegal suspect (dead, self, or a wolf teammate) and picks a living seat instead', () => {
    const players = board(NINE, [6]);
    expect(pickTemplateTarget(players[7], players, 1, 6)).not.toBe(6);
    expect(pickTemplateTarget(players[7], players, 1, 8)).not.toBe(8);
    const wolfPick = pickTemplateTarget(players[1], players, 1, 3);
    expect(players.find(p => p.id === wolfPick)?.role).not.toBe(Role.WEREWOLF);
  });

  it('gives each role its own wording', () => {
    const players = board(NINE);
    const lines = [players[5], players[6], players[7], players[1]]
      .map(speaker => buildTemplateSpeech({ speaker, players, round: 1, seerInfo: null, suspectId: 9 }).zh);
    expect(new Set(lines).size).toBe(lines.length);
  });

  it('mentions last night’s deaths and reports a seer result with the checked seat', () => {
    const players = board(NINE, [9]);
    const villager = buildTemplateSpeech({ speaker: players[7], players, round: 2, seerInfo: null, deadThisRound: [9] });
    expect(villager.zh.startsWith('昨晚9号倒牌。')).toBe(true);
    expect(villager.en.startsWith('Player 9 was lost last night.')).toBe(true);
    const seer = buildTemplateSpeech({ speaker: players[4], players, round: 2, seerInfo: { targetId: 3, isGood: false } });
    expect(seer.zh).toContain('昨晚验了3号，结果是查杀/狼人');
    expect(seer.en).toContain('vote Player 3 out');
  });

  it('falls back to a seat-free line only when no legal target is left', () => {
    const players = board(NINE, [1, 5, 6, 7, 8, 9]); // only wolves 2, 3, 4 remain
    const speech = buildTemplateSpeech({ speaker: players[1], players, round: 5, seerInfo: null });
    expect(seats(speech.zh)).toEqual([]);
    expect(speech.zh).not.toMatch(VAGUE);
  });
});
