import { describe, expect, it } from 'vitest';
import { Role } from '../types';
import {
  isChineseText,
  pickSpeechFromEntries,
  revealsHiddenRole,
  type SpeechEntry,
} from './speechLibrary';
import { parseSpeechEvidence } from '../ai/speechEvidenceParser';
import entities from '../diagnostics/aiwolf-entities.json';
import hunterPool from '../data/hunter_speeches.json';
import idiotPool from '../data/idiot_speeches.json';
import seerPool from '../data/seer_speeches.json';
import villagerPool from '../data/villager_speeches.json';
import werewolfPool from '../data/werewolf_speeches.json';
import witchPool from '../data/witch_speeches.json';

const entry = (text: string, overrides: Partial<SpeechEntry> = {}): SpeechEntry => ({
  text,
  role: 'WEREWOLF',
  day: 1,
  tags: [],
  ...overrides,
});

// Selection is random — repeat picks to exercise the whole pool.
const pickMany = (
  entries: SpeechEntry[],
  role: Role,
  options?: Parameters<typeof pickSpeechFromEntries>[4],
): Set<string> => {
  const picked = new Set<string>();
  for (let i = 0; i < 200; i++) {
    picked.add(pickSpeechFromEntries(entries, role, [], 1, options));
  }
  return picked;
};

describe('revealsHiddenRole', () => {
  it('flags obvious wolf self-reveals for a werewolf speaker (JA/ZH/EN)', () => {
    const leaks = [
      '私は人狼だ、みんな騙されている。',
      '僕が人狼です。',
      '我是狼人，你们都猜错了。',
      '我就是狼，怎么样。',
      'I am a werewolf, deal with it.',
      "I'm the werewolf you are looking for.",
    ];
    for (const text of leaks) {
      expect(revealsHiddenRole(text, Role.WEREWOLF), text).toBe(true);
    }
  });

  it('flags possessed/狂人 self-reveals for a werewolf speaker', () => {
    const leaks = ['私は狂人です。', '我是狂人，帮狼说话。', 'I am the possessed.'];
    for (const text of leaks) {
      expect(revealsHiddenRole(text, Role.WEREWOLF), text).toBe(true);
    }
  });

  it('does not flag denials of being a wolf', () => {
    const denials = [
      '私は人狼ではない、信じてほしい。',
      '私は人狼じゃないよ。',
      '我不是狼人，请查我。',
      'I am not a werewolf, check me tonight.',
    ];
    for (const text of denials) {
      expect(revealsHiddenRole(text, Role.WEREWOLF), text).toBe(false);
    }
  });

  it('does not flag seer claims — CO is a legitimate strategy, even for a wolf', () => {
    const seerClaims = [
      '我是预言家，昨晚查了3号是金水。',
      '私は占い師です。3番は白でした。',
      'I am the seer and I checked player 3.',
    ];
    for (const text of seerClaims) {
      expect(revealsHiddenRole(text, Role.WEREWOLF), text).toBe(false);
      expect(revealsHiddenRole(text, Role.SEER), text).toBe(false);
    }
  });

  it('applies only to the speaker role — non-wolf speakers are not filtered', () => {
    expect(revealsHiddenRole('我是狼人', Role.VILLAGER)).toBe(false);
    expect(revealsHiddenRole('私は人狼だ', Role.SEER)).toBe(false);
  });
});

describe('pickSpeechFromEntries — leakage filter', () => {
  const leakText = '我是狼人，随便你们。';
  const safeTexts = ['三号发言有问题，重点查他。', '我建议今天票四号。', '二号的逻辑站不住脚。'];
  const pool = [entry(leakText), ...safeTexts.map(t => entry(t))];

  it('never picks a wolf self-reveal for a werewolf speaker in day picks', () => {
    const picked = pickMany(pool, Role.WEREWOLF, { language: 'zh' });
    expect(picked.has(leakText)).toBe(false);
    expect(picked.size).toBeGreaterThan(0);
    for (const text of picked) expect(safeTexts).toContain(text);
  });

  it('keeps seer claims pickable for a werewolf speaker (fake-claim strategy)', () => {
    const seerClaim = '我是预言家，昨晚验了三号是查杀。';
    const claimPool = [entry(seerClaim), entry(seerClaim), entry(seerClaim)];
    const picked = pickMany(claimPool, Role.WEREWOLF, { language: 'zh' });
    expect(picked.has(seerClaim)).toBe(true);
  });

  it('allows wolf self-reveals when the filter is off (wolf night chat scope)', () => {
    const nightPool = [entry(leakText)];
    const picked = pickMany(nightPool, Role.WEREWOLF, { language: 'zh', filterSelfReveal: false });
    expect(picked.has(leakText)).toBe(true);
  });

  it('returns "" when every entry leaks (callers fall back on empty picks)', () => {
    const allLeaking = [entry('我是狼人。'), entry('I am a werewolf.')];
    expect(pickSpeechFromEntries(allLeaking, Role.WEREWOLF)).toBe('');
  });

  it('returns "" for an empty pool', () => {
    expect(pickSpeechFromEntries([], Role.WEREWOLF)).toBe('');
  });
});

describe('pickSpeechFromEntries — language preference', () => {
  const zhTexts = ['三号今天发言很奇怪，我怀疑他。', '我建议大家票四号出局。', '二号昨天的投票很可疑。'];
  const enTexts = [
    'Player three acted strangely today, I suspect them.',
    'I suggest we vote player four out.',
    'The vote from player two yesterday was suspicious.',
  ];
  const jaText = '3番の発言はおかしい、怪しいと思う。';
  const mixedPool = [...zhTexts, ...enTexts, jaText].map(t => entry(t, { role: 'VILLAGER' }));

  it('prefers English entries by default', () => {
    const picked = pickMany(mixedPool, Role.VILLAGER);
    for (const text of picked) expect(enTexts).toContain(text);
  });

  it('prefers English entries when language is "en"', () => {
    const picked = pickMany(mixedPool, Role.VILLAGER, { language: 'en' });
    for (const text of picked) expect(enTexts).toContain(text);
  });

  it('keeps even a single matching entry instead of returning another language', () => {
    const thinPool = [entry(enTexts[0]), entry(jaText), entry(zhTexts[0])];
    expect([...pickMany(thinPool, Role.VILLAGER)]).toEqual([enTexts[0]]);
  });

  it('returns empty when no entry matches so callers use a same-language fallback', () => {
    const noMatch = [entry(jaText), entry(zhTexts[0])];
    expect(pickSpeechFromEntries(noMatch, Role.VILLAGER)).toBe('');
  });

  it('does not discard English entries just because nearby days use another language', () => {
    const near = Array.from({ length: 6 }, () => entry(zhTexts[0]));
    const far = entry(enTexts[0], { day: 8 });
    expect(pickSpeechFromEntries([...near, far], Role.VILLAGER)).toBe(enTexts[0]);
  });

  it('combines EN preference with the self-reveal filter off (wolf night chat)', () => {
    // Mirrors pickWolfNightSpeech('en'): language 'en' + filterSelfReveal false.
    const enReveal = 'I am a werewolf, let us pick the kill together.';
    const pool = [entry(enReveal), ...enTexts.map(t => entry(t)), ...zhTexts.map(t => entry(t))];
    const picked = pickMany(pool, Role.WEREWOLF, { language: 'en', filterSelfReveal: false });
    for (const text of picked) expect([enReveal, ...enTexts]).toContain(text);
    expect(picked.has(enReveal)).toBe(true);
  });
});

describe('pickSpeechFromEntries — existing behavior retained', () => {
  it('still honors preferred tags within the filtered pool', () => {
    const tagged = entry('我是好人，票三号，理由如下。', { tags: ['voting'] });
    const untagged = ['一号发言太水了。', '二号的态度很奇怪。', '四号一直在带节奏。'].map(t =>
      entry(t),
    );
    const pool = [tagged, ...untagged];
    for (let i = 0; i < 50; i++) {
      expect(pickSpeechFromEntries(pool, Role.VILLAGER, ['voting'], 1, { language: 'zh' })).toBe(tagged.text);
    }
  });

  it('filters by day proximity when enough entries match the round', () => {
    const nearDay = ['第一天先听发言。', '第一轮不要乱票。', '先看预言家有没有跳。', '今天信息还太少。', '先归票再说。'].map(
      t => entry(t, { day: 1 }),
    );
    const farDay = entry('决赛轮了，狼人就在我们中间。', { day: 5 });
    const picked = pickMany([...nearDay, farDay], Role.VILLAGER, { language: 'zh' });
    expect(picked.has(farDay.text)).toBe(false);
  });
});

/**
 * ai-speech-roster-name-fix — H1 corpus sanitization (fix invariant 3).
 * The shipped pools must contain zero raw `Agent[XX]` references and zero
 * known AIWolf personal names (sanitized by scripts/sanitize-speech-corpus.mjs;
 * same boundary rules as src/diagnostics/nameDetector.ts).
 */
describe('original bilingual Jianghu speech corpus — hygiene, language purity & parser alignment', () => {
  const pools: Record<string, SpeechEntry[]> = {
    hunter: hunterPool as SpeechEntry[],
    idiot: idiotPool as SpeechEntry[],
    seer: seerPool as SpeechEntry[],
    villager: villagerPool as SpeechEntry[],
    werewolf: werewolfPool as SpeechEntry[],
    witch: witchPool as SpeechEntry[],
  };
  const latinRe = new RegExp(`(?<![A-Za-z])(?:${entities.latinNames.join('|')})(?![a-z])`);
  const katakanaRe = new RegExp(`(?<![ァ-ヶー])(?:${entities.katakanaNames.join('|')})(?![ァ-ヶー])`);
  const kanaRe = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;

  it('contains zero Japanese kana, zero Agent[XX] refs, zero AIWolf names, and both EN + ZH entries in every active pool', () => {
    for (const [name, pool] of Object.entries(pools)) {
      expect(pool.length, name).toBeGreaterThanOrEqual(60);
      const joined = pool.map(e => e.text).join('\n');
      expect(/Agent\s*\[\s*\d+\s*\]/.test(joined), `${name}: Agent ref`).toBe(false);
      expect(latinRe.test(joined), `${name}: latin AIWolf name`).toBe(false);
      expect(katakanaRe.test(joined), `${name}: katakana AIWolf name`).toBe(false);
      expect(kanaRe.test(joined), `${name}: Japanese kana`).toBe(false);
      const zhCount = pool.filter(e => isChineseText(e.text)).length;
      const enCount = pool.filter(e => !isChineseText(e.text)).length;
      expect(zhCount, `${name}: zh entries`).toBeGreaterThanOrEqual(30);
      expect(enCount, `${name}: en entries`).toBeGreaterThanOrEqual(30);
    }
  });

  it('rejects Japanese kanji+kana, half-width kana, and mixed English clauses in isChineseText', () => {
    expect(isChineseText('老夫昨夜夜观天象，查验3号乃是狼人。')).toBe(true);
    expect(isChineseText('あの人は私の占い師としての洞察を信じる。')).toBe(false);
    expect(isChineseText('那位玩家はどう思う？')).toBe(false);
    expect(isChineseText('老夫怀疑3号ｱｲｳｴｵ。')).toBe(false);
    expect(isChineseText('老夫观之，三号发言有破绽。I think Player 3 is a wolf.')).toBe(false);
  });

  it('keeps zh picks 100% pure Simplified Chinese across all roles, rounds, and placeholder states', () => {
    const rolePools: Array<[Role, SpeechEntry[]]> = [
      [Role.VILLAGER, pools.villager],
      [Role.WEREWOLF, pools.werewolf],
      [Role.SEER, pools.seer],
      [Role.WITCH, pools.witch],
      [Role.HUNTER, pools.hunter],
      [Role.IDIOT, pools.idiot],
    ];
    for (const [role, rolePool] of rolePools) {
      for (const round of [1, 2, 3, 4]) {
        for (const opts of [
          { language: 'zh' as const, targetId: 3, trustedId: 5 },
          { language: 'zh' as const, targetId: null, trustedId: null },
        ]) {
          const line = pickSpeechFromEntries(rolePool, role, [], round, opts);
          expect(line.length, `${role} r${round}`).toBeGreaterThan(10);
          expect(isChineseText(line), `${role} r${round}: ${line}`).toBe(true);
          expect(kanaRe.test(line), `${role} r${round}: ${line}`).toBe(false);
          expect(line, `${role} r${round}`).not.toMatch(/\{(?:target|trust)\}/i);
          expect(line, `${role} r${round}`).not.toMatch(/[A-Za-z]{2,}/);
        }
      }
    }

    const nightZh = pickSpeechFromEntries(pools.werewolf, Role.WEREWOLF, ['wolf_night_chat'], 0, {
      language: 'zh',
      filterSelfReveal: false,
      targetId: 5,
    });
    expect(isChineseText(nightZh)).toBe(true);
    expect(kanaRe.test(nightZh)).toBe(false);
    expect(nightZh).not.toMatch(/\{(?:target|trust)\}/i);
    expect(nightZh).not.toMatch(/[A-Za-z]{2,}/);
  });

  it('interpolates real seat numbers cleanly and hits parseSpeechEvidence in both EN and ZH', () => {
    const roster = [1, 2, 3, 4, 5].map(id => ({
      id,
      name: `Player ${id}`,
      role: Role.VILLAGER,
      camp: 'VILLAGE' as const,
      isHuman: id === 1,
      isAlive: true,
      canVote: true,
      isRevealed: false,
      avatarUrl: '',
      aiPersonality: '',
      traits: [],
      aiModelLabel: '',
      publicClaims: [],
      privateKnowledge: [],
      suspicionMap: {},
    }));
    for (const lang of ['en', 'zh'] as const) {
      const line = pickSpeechFromEntries(pools.seer, Role.SEER, ['seer_check_wolf'], 1, {
        language: lang,
        targetId: 3,
        archetypeId: 'elder',
      });
      expect(line).not.toContain('{target}');
      expect(line).not.toContain('{trust}');
      const parsed = parseSpeechEvidence(line, 2, roster, { round: 1 });
      expect(parsed.claims.some(c => c.targetId === 3 && (c.polarity === 'check-wolf' || c.polarity === 'accuse'))).toBe(true);
    }
  });
});
