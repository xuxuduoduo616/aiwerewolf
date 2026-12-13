/**
 * rosterGuard tests (card: ai-speech-roster-name-fix).
 *
 * Covers fix invariants:
 *   1  internal identity is the stable playerId — a contradicting "seat名"
 *      pair repairs to the structural seat reference, never to a guessed name;
 *   6  detected-bad text never passes: repair is verified by the detector,
 *      nameless fallback lines are roster-safe by construction;
 *   4  translation referent protection helper;
 *   8  diagnostic metadata is dev-console-only, never player-visible.
 */

import { describe, expect, it, vi } from 'vitest';
import { Role, type Player } from '../types';
import { AI_NAMES } from '../constants';
import { getRoleCamp } from '../gameEngine';
import { detectNameViolations, extractSeatRefs } from '../diagnostics/nameDetector';
import {
  emitSpeechDiagnostic,
  guardSpeechText,
  namelessFallbackLine,
  sanitizeForeignEntities,
  speechDiagnosticsEnabled,
  translationViolatesReferents,
} from './rosterGuard';

// 9p roster seated with the first nine product AI names (Luna … Jasper);
// Nova / Orion / Freya stay off-roster.
const ROLES: Role[] = [
  Role.VILLAGER, Role.WEREWOLF, Role.WEREWOLF, Role.WEREWOLF,
  Role.SEER, Role.WITCH, Role.HUNTER, Role.VILLAGER, Role.VILLAGER,
];
const makeRoster = (): Player[] =>
  ROLES.map((role, index) => ({
    id: index + 1, name: AI_NAMES[index], role, camp: getRoleCamp(role),
    isAlive: true, canVote: true, isRevealed: false, avatarUrl: '',
    aiPersonality: '', traits: [], aiModelLabel: '', isHuman: false,
    publicClaims: [], privateKnowledge: [], suspicionMap: {},
  }));

const roster = makeRoster();

describe('guardSpeechText — clean text passes through', () => {
  it('keeps roster-valid seat and name references untouched', () => {
    for (const text of [
      '我怀疑3号，今天先投他。',
      'I think Player 3 has been lying since Player 5 spoke.',
      `3号 ${roster[2].name}是金水，别动他。`, // correct seat-name pair
      `${roster[0].name}的发言我认可。`,
    ]) {
      const result = guardSpeechText(text, roster, 'zh');
      expect(result.ok, text).toBe(true);
      expect(result.repaired, text).toBe(false);
      expect(result.text, text).toBe(text);
    }
  });
});

describe('guardSpeechText — structural repair or rejection (invariant 6)', () => {


  it('rejects mixed Japanese/Chinese or kana-heavy residual strings instead of leaking them', () => {
    const mixed = guardSpeechText('サクラさんはどう思う？', roster, 'zh');
    expect(mixed.ok).toBe(false);

    const residual = guardSpeechText('那位玩家はどう思う？', roster, 'zh');
    expect(residual.ok).toBe(false);

    const kanaOnly = guardSpeechText('今日は3番が怪しいと思います。', roster, 'zh');
    expect(kanaOnly.ok).toBe(false);

    const halfWidthKana = guardSpeechText('Player 3 voted weirdly ｱｲｳｴｵ.', roster, 'en');
    expect(halfWidthKana.ok).toBe(false);
  });

  it('collapses paired seat+foreign-name patterns to the verified seat without awkward placeholders or stray punctuation', () => {
    const cases: Array<[string, 'en' | 'zh', string]> = [
      ['Player 3 (Sakura) contradicted earlier votes.', 'en', 'Player 3 contradicted earlier votes.'],
      ['Player 3 Sakura contradicted earlier votes.', 'en', 'Player 3 contradicted earlier votes.'],
      ["Player 3 (Sakura)'s vote looks suspicious.", 'en', "Player 3's vote looks suspicious."],
      ['Player 3 (Alice) should explain that claim.', 'en', 'Player 3 should explain that claim.'],
      ['Player 3 (Freya) stayed too quiet.', 'en', 'Player 3 stayed too quiet.'],
      ['3号サクラ的发言前后矛盾。', 'zh', '3号的发言前后矛盾。'],
      ['3号サクラさん今天票型很虚。', 'zh', '3号今天票型很虚。'],
      ['3号(Alice)的逻辑站不住脚。', 'zh', '3号的逻辑站不住脚。'],
      ['3号（Alice）今天必须表水。', 'zh', '3号今天必须表水。'],
      [`3号(${roster[0].name})的理由太牵强。`, 'zh', '3号的理由太牵强。'],
      ['3号(Agent[03])的发言有漏洞。', 'zh', '3号的发言有漏洞。'],
    ];
    for (const [input, lang, expected] of cases) {
      const result = guardSpeechText(input, roster, lang);
      expect(result.ok, input).toBe(true);
      expect(result.repaired, input).toBe(true);
      expect(result.text, input).toBe(expected);
      expect(result.text, input).not.toMatch(/那位玩家|that player|\(\)|（）/);
      expect(detectNameViolations(result.text, roster), input).toHaveLength(0);
    }
  });

  it('preserves valid role parentheticals, separate coordinated entities, and out-of-roster safety', () => {
    const roleParen = guardSpeechText('Player 3 (Seer) checked Player 5 last night.', roster, 'en');
    expect(roleParen.ok).toBe(true);
    expect(roleParen.repaired).toBe(false);
    expect(roleParen.text).toBe('Player 3 (Seer) checked Player 5 last night.');

    // An unpaired foreign name next to a real seat is not glued onto it.
    const separate = guardSpeechText('3号和サクラ都很可疑。', roster, 'zh');
    expect(separate.ok).toBe(false);
    expect(separate.rejection).toBe('foreign-name');

    // An out-of-roster seat is never softened into a placeholder.
    const outOfRosterPair = guardSpeechText('10号(Sakura)昨天的票型有问题。', roster, 'zh');
    expect(outOfRosterPair.ok).toBe(false);
    expect(outOfRosterPair.rejection).toBe('out-of-roster-seat');
  });

  it('rejects out-of-roster seat references instead of replacing them with a vague placeholder', () => {
    const cases: Array<[string, 'en' | 'zh']> = [
      ['10号昨天的票型有问题。', 'zh'],
      ['10号玩家太安静了，重点看他。', 'zh'],
      ['我怀疑10号位，不怀疑3号玩家。', 'zh'],
      ['我觉得112号可疑。', 'zh'], // never "1那位玩家"
      ['Player 12 voted strangely yesterday.', 'en'],
      ['Player 123 voted late.', 'en'],
      ['Player 0 lied about the check.', 'en'],
    ];
    for (const [input, lang] of cases) {
      const result = guardSpeechText(input, roster, lang);
      expect(result.ok, input).toBe(false);
      expect(result.rejection, input).toBe('out-of-roster-seat');
      expect(result.repaired, input).toBe(false);
    }
  });

  it('rejects unpaired foreign names instead of replacing them with a vague placeholder', () => {
    const cases: Array<[string, 'en' | 'zh', string[]]> = [
      ['我觉得Agent[05]和サクラ都很可疑。', 'zh', ['Agent[05]', 'サクラ']],
      ['サクラさん很可疑，今天重点看她。', 'zh', ['サクラ']],
      ['Freya太安静了，重点看她。', 'zh', ['Freya']],
      ['I think Sakura is the wolf, and Player 3 agrees.', 'en', ['Sakura']],
      ['Agent[10] said Player 4 is a wolf.', 'en', ['Agent[10]']],
    ];
    for (const [input, lang, offending] of cases) {
      const result = guardSpeechText(input, roster, lang);
      expect(result.ok, input).toBe(false);
      expect(result.rejection, input).toBe('foreign-name');
      expect([...(result.offending ?? [])].sort(), input).toEqual([...offending].sort());
    }
  });

  it('reports the missing seat numbers when rejecting out-of-roster seats', () => {
    expect(guardSpeechText('10号和12号都可疑，3号也要解释。', roster, 'zh').offending).toEqual(['10', '12']);
  });

  it('keeps in-roster seat phrasing such as 3号玩家 untouched', () => {
    const result = guardSpeechText('我不怀疑3号玩家，9号位要解释。', roster, 'zh');
    expect(result).toMatchObject({ ok: true, repaired: false, text: '我不怀疑3号玩家，9号位要解释。' });
  });



});

describe('guardSpeechText — invariant 1: playerId is authoritative', () => {
  it('resolves a roster-contradicting seat-name pair to the structural seat reference', () => {
    // roster[0] (Luna) sits on seat 1, so "3号 Luna" contradicts the roster.
    const result = guardSpeechText(`3号 ${roster[0].name}不可信。`, roster, 'zh');
    expect(result.ok).toBe(true);
    expect(result.text).toBe('3号不可信。');
    expect(result.text).not.toContain(roster[0].name);
  });

  it('never maps a foreign name onto a roster playerId', () => {
    const result = guardSpeechText('今晚刀サクラ，明天悍跳。', roster, 'zh');
    expect(result.ok).toBe(false);
    expect(result.rejection).toBe('foreign-name');
    expect(result.text).toBe('今晚刀サクラ，明天悍跳。');
  });
});

describe('namelessFallbackLine — roster-safe by construction', () => {
  it('contains no player reference for any roster, including an empty one', () => {
    for (const language of ['zh', 'en'] as const) {
      const line = namelessFallbackLine(language);
      expect(line.length).toBeGreaterThan(20);
      expect(detectNameViolations(line, roster)).toHaveLength(0);
      expect(detectNameViolations(line, [])).toHaveLength(0);
      expect(extractSeatRefs(line)).toHaveLength(0);
    }
  });
});

describe('sanitizeForeignEntities — prompt hygiene (H2)', () => {
  it('scrubs Agent refs and AIWolf names from historical log lines', () => {
    const line = '僕はAgent[04]、ハルの質問に答えるなら、まだCOしない。サクラさんはどう思う？';
    const sanitized = sanitizeForeignEntities(line, 'zh');
    expect(sanitized).not.toContain('Agent[04]');
    expect(sanitized).not.toContain('サクラ');
    expect(sanitized).not.toContain('ハル');
    expect(sanitized).toContain('某玩家');
  });

  it('preserves legitimate seat references', () => {
    expect(sanitizeForeignEntities('3号说サクラ很可疑。', 'zh')).toBe('3号说某玩家很可疑。');
  });
});

describe('translationViolatesReferents — H5 (invariant 4)', () => {
  it('accepts a translation that preserves the seat references', () => {
    expect(translationViolatesReferents('我怀疑3号。', 'I suspect Player 3.')).toBe(false);
  });

  it('rejects a translation that introduces a new seat', () => {
    expect(translationViolatesReferents('我怀疑3号。', 'I suspect Player 5.')).toBe(true);
  });

  it('rejects a translation that introduces a foreign name or Agent ref', () => {
    expect(translationViolatesReferents('我怀疑3号。', 'I suspect Player 3 — Sakura agrees.')).toBe(true);
    expect(translationViolatesReferents('我怀疑3号。', 'Agent[03] is suspicious.')).toBe(true);
  });

  it('tolerates a summarizing translation that drops referents (fail-safe: cannot point at a wrong player)', () => {
    expect(translationViolatesReferents('そうだね、3号が怪しいと思う。', '翻译结果')).toBe(false);
  });
});

describe('speech diagnostics — dev-console-only (invariant 8)', () => {
  it('is disabled outside vite dev (tests and production builds)', () => {
    expect(speechDiagnosticsEnabled()).toBe(false);
  });

  it('emits nothing player-visible when disabled', () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    emitSpeechDiagnostic({ context: 'day-speech', source: 'library', speakerId: 1 });
    expect(debug).not.toHaveBeenCalled();
    debug.mockRestore();
  });
});
