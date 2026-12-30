import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  generateAIAction,
  generateAIDialogue,
  generateWolfChat,
  setAIExpressionModel,
} from './aiOrchestrator';
import { resolveGameLanguage } from '../hooks/useGameState';
import { isCannedEnglishStub } from '../i18n';
import { ROLE_PERSONAS, type RolePersonaId } from '../services/aiStyles';
import * as rosterGuard from '../services/rosterGuard';
import { namelessFallbackLine } from '../services/rosterGuard';
import { getRoleCamp } from '../gameEngine';
import { GamePhase, GameLog, Player, Role, WolfChatMessage } from '../types';
import { pickSpeech, pickWolfNightSpeech } from '../services/speechLibrary';
import { detectNameViolations } from '../diagnostics/nameDetector';
import { generateSpeechWithLLM, generateWolfChatWithLLM } from './geminiAdapter';
import { globalBeliefTracker } from './beliefTracker';
import { MIXED_POOL_MODEL_IDS } from './modelCatalog';

/**
 * Tests for lobby-language-authority: the game language captured at startGame
 * threads through all three day-speech layers and wolf night chat, so EN games
 * produce native English speeches while zh games stay byte-identical.
 * All LLM and speech-library calls are mocked — no network.
 */

vi.mock('./geminiAdapter', () => ({
  generateSpeechWithLLM: vi.fn(async () => null),
  generateWolfChatWithLLM: vi.fn(async () => []),
}));

vi.mock('../services/speechLibrary', () => ({
  pickSpeech: vi.fn(async () => ''),
  pickWolfNightSpeech: vi.fn(async () => ''),
}));

const mockWolfLLM = vi.mocked(generateWolfChatWithLLM);
const mockLLM = vi.mocked(generateSpeechWithLLM);
const mockPickSpeech = vi.mocked(pickSpeech);
const mockPickWolfNightSpeech = vi.mocked(pickWolfNightSpeech);

const mkPlayer = (id: number, role: Role, isHuman = false): Player => ({
  id, name: isHuman ? 'Guest' : `P${id}`, role, camp: getRoleCamp(role),
  isAlive: true, canVote: true, isRevealed: false,
  avatarUrl: '', aiPersonality: '', traits: [], aiModelLabel: '',
  isHuman, publicClaims: [], privateKnowledge: [], suspicionMap: {},
});

// 9-player standard board: 3 villagers, 3 wolves, seer, witch, hunter
const makeBoard = (): Player[] => [
  mkPlayer(1, Role.VILLAGER, true),
  mkPlayer(2, Role.WEREWOLF), mkPlayer(3, Role.WEREWOLF), mkPlayer(4, Role.WEREWOLF),
  mkPlayer(5, Role.SEER), mkPlayer(6, Role.WITCH), mkPlayer(7, Role.HUNTER),
  mkPlayer(8, Role.VILLAGER), mkPlayer(9, Role.VILLAGER),
];

const emptyNight = { wolfKillId: null, witchPoisonId: null, witchSaved: false };
const hasCJK = (text: string) => /[一-鿿㐀-䶿ぁ-ゟ゠-ヿ]/.test(text);

const dialogue = (
  speaker: Player,
  players: Player[],
  language?: 'zh' | 'en',
  seerInfo: { targetId: number; isGood: boolean } | null = null,
) =>
  generateAIDialogue(
    speaker, players, [], GamePhase.DAY_DISCUSSION, [], 1, seerInfo, [], emptyNight, language,
  );

beforeEach(() => {
  setAIExpressionModel('gemini-2.5-flash');
  mockLLM.mockReset().mockResolvedValue(null);
  mockWolfLLM.mockReset().mockResolvedValue([]);
  mockPickSpeech.mockReset().mockResolvedValue('');
  mockPickWolfNightSpeech.mockReset().mockResolvedValue('');
});

describe('per-match expression model routing', () => {
  it.each(['easy', 'normal', 'hard'] as const)('captures %s difficulty for both day and night without remote action selection', async difficulty => {
    const players = makeBoard();
    setAIExpressionModel('deepseek-auto', difficulty);
    await dialogue(players[7], players, 'en');
    await generateWolfChat(players.filter(player => player.role === Role.WEREWOLF), players, [], 1, []);
    await generateAIAction(players[7], players, [], 'VOTE', []);
    expect(mockLLM).toHaveBeenCalledTimes(1);
    expect(mockLLM.mock.calls[0].slice(2, 4)).toEqual(['deepseek-auto', difficulty]);
    expect(mockWolfLLM.mock.calls[0][2]).toBe('deepseek-auto');
    expect(mockWolfLLM.mock.calls[0][4]).toBe(difficulty);
  });
  it('threads the selected model into dialogue while actions make zero remote calls', async () => {
    const players = makeBoard();
    setAIExpressionModel('gemini-3.6-flash');

    await dialogue(players[7], players, 'zh');
    await generateAIAction(players[7], players, [], 'VOTE', []);

    expect(mockLLM.mock.calls[0][2]).toBe('gemini-3.6-flash');
    expect(mockLLM).toHaveBeenCalledTimes(1);
  });

  it('threads the selected model into wolf-chat expression', async () => {
    const players = makeBoard();
    const wolves = players.filter(player => player.role === Role.WEREWOLF);
    setAIExpressionModel('gemini-3.6-flash');

    await generateWolfChat(wolves, players, [], 1, []);

    expect(mockWolfLLM.mock.calls[0][2]).toBe('gemini-3.6-flash');
  });
});

describe('scoped expression lifecycle', () => {
  it.each(['remote', 'library', 'hardcoded'] as const)('defers the %s diagnostic and belief update to the game commit', async source => {
    const players = makeBoard();
    const speaker = players[7];
    if (source === 'remote') mockLLM.mockResolvedValue({ en: 'Player 3 is my lead today because their vote contradicts the reasoning they gave us yesterday.', zh: '' });
    if (source === 'library') mockPickSpeech.mockResolvedValue('I will compare earlier speeches and look for gaps in their reasoning.');
    const diagnostic = vi.spyOn(rosterGuard, 'emitSpeechDiagnostic');
    const update = vi.spyOn(globalBeliefTracker, 'updateFromSpeech');
    const deferCommit = vi.fn<(commit: () => void) => void>();
    try {
      const response = await generateAIDialogue(speaker, players, [], GamePhase.DAY_DISCUSSION, [], 1, null, [], emptyNight, 'en', {
        runWhenActive: async work => work(),
        deferCommit,
      });
      expect(response.en).not.toBe('');
      expect(deferCommit).toHaveBeenCalledOnce();
      expect(update).not.toHaveBeenCalled();
      expect(diagnostic).not.toHaveBeenCalled();
      deferCommit.mock.calls[0][0]();
      expect(update).toHaveBeenCalledOnce();
      expect(update).toHaveBeenCalledWith(speaker.id, response.en, players);
      expect(diagnostic).toHaveBeenCalledOnce();
    } finally {
      update.mockRestore();
      diagnostic.mockRestore();
    }
  });

  it('does not start the adapter or library when a phase is no longer active', async () => {
    const players = makeBoard();
    await generateAIDialogue(players[7], players, [], GamePhase.DAY_DISCUSSION, [], 1, null, [], emptyNight, 'en', {
      runWhenActive: async () => undefined,
      deferCommit: () => {},
    });
    expect(mockLLM).not.toHaveBeenCalled();
    expect(mockPickSpeech).not.toHaveBeenCalled();
  });
});

describe('resolveGameLanguage — capture at startGame', () => {
  it('defaults to English when the lobby language is not provided', () => {
    expect(resolveGameLanguage()).toBe('en');
    expect(resolveGameLanguage(undefined)).toBe('en');
  });

  it('passes the lobby selection through unchanged', () => {
    expect(resolveGameLanguage('en')).toBe('en');
    expect(resolveGameLanguage('zh')).toBe('zh');
  });
});

describe('generateAIDialogue — LLM layer language threading', () => {
  it('EN mode prompts for a full English speech and accepts substantive English', async () => {
    const players = makeBoard();
    const en = 'I think Player 3 has been contradicting Player 5 all day, and the vote pattern from last round makes Player 3 the clearest wolf candidate for me right now.';
    mockLLM.mockResolvedValue({ zh: '怀疑3号。', en });

    const result = await dialogue(players[7], players, 'en');

    expect(result.en).toBe(en);
    const [systemPrompt, userPrompt] = mockLLM.mock.calls[0];
    expect(userPrompt).toContain('daytime speech in ENGLISH');
    expect(systemPrompt).toContain('Jianghu character voice');
    expect(systemPrompt).not.toContain('狼人杀对局');
  });

  it('EN mode rejects a short stub in en and falls to the next layer', async () => {
    const players = makeBoard();
    mockLLM.mockResolvedValue({ zh: '随便说说而已。', en: 'Frames Player 3.' });

    const result = await dialogue(players[7], players, 'en');

    expect(result.en).not.toBe('Frames Player 3.');
    expect(isCannedEnglishStub(result.en)).toBe(false);
    expect(hasCJK(result.en)).toBe(false);
  });

  it('explicit zh keeps Chinese Jianghu prompt and isChinese acceptance', async () => {
    const players = makeBoard();
    const zh = '老夫观之，三号的发言前后矛盾，今天建议大家重点盘三号的逻辑，票型也要跟上。';
    mockLLM.mockResolvedValue({ zh, en: 'short summary' });

    const result = await dialogue(players[7], players, 'zh');

    expect(result.zh).toBe(zh);
    const [systemPrompt, userPrompt] = mockLLM.mock.calls[0];
    expect(systemPrompt).toContain('水墨江湖村庄');
    expect(systemPrompt).toContain('江湖人物口吻');
    expect(userPrompt).toContain('45-95中文字符');
  });
});

describe('generateAIDialogue — library layer', () => {
  it('EN mode asks the library for English with archetype and target, appending mention if needed', async () => {
    const players = makeBoard();
    const libText = 'I want to hear more from the quiet seats before we vote anyone out today.';
    mockPickSpeech.mockResolvedValue(libText);

    const result = await dialogue(players[7], players, 'en');

    expect(mockPickSpeech).toHaveBeenCalledWith(
      Role.VILLAGER,
      expect.any(Array),
      1,
      expect.objectContaining({ language: 'en', archetypeId: expect.any(String) }),
    );
    expect(result.en).toContain(libText);
    expect(result.en).toMatch(/\(watching Player \d+\)/);
    expect(hasCJK(result.en)).toBe(false);
    expect(isCannedEnglishStub(result.en)).toBe(false);
  });

  it('EN mode rejects a non-English library pick and uses the English fallback', async () => {
    const players = makeBoard();
    mockPickSpeech.mockResolvedValue('三号今天发言很奇怪，我怀疑他是狼人，建议大家重点盘他。');

    const result = await dialogue(players[7], players, 'en');

    expect(hasCJK(result.en)).toBe(false);
    expect(isCannedEnglishStub(result.en)).toBe(false);
    expect(result.en).toMatch(/Player \d+/);
  });

  it('explicit zh keeps the existing pick, mention, and canned en stub', async () => {
    const players = makeBoard();
    const libText = '我觉得今天信息还不够，大家先把发言听完再决定票型，不要乱推人。';
    mockPickSpeech.mockResolvedValue(libText);

    const result = await dialogue(players[7], players, 'zh');

    expect(mockPickSpeech).toHaveBeenCalledWith(
      Role.VILLAGER,
      expect.any(Array),
      1,
      expect.objectContaining({ language: 'zh', archetypeId: expect.any(String) }),
    );
    expect(result.zh).toContain(libText);
    expect(result.zh).toMatch(/（关注\d+号）/);
    expect(result.en).toBe('Speaks based on game situation.');
  });
});

describe('generateAIDialogue — role template layer', () => {
  it('explicit zh returns a full Chinese template with the matching full English line, never a canned stub', async () => {
    const players = makeBoard();

    const villager = await dialogue(players[7], players, 'zh');
    expect(isCannedEnglishStub(villager.en)).toBe(false);
    expect(hasCJK(villager.zh)).toBe(true);
    const seat = villager.zh.match(/(\d+)号/)?.[1];
    expect(seat).toBeTruthy();
    expect(villager.en).toContain(`Player ${seat}`);

    const wolf = await dialogue(players[1], players, 'zh');
    expect(isCannedEnglishStub(wolf.en)).toBe(false);
    const wolfTarget = Number(wolf.zh.match(/(\d+)号/)?.[1]);
    expect(players.find(p => p.id === wolfTarget)?.role).not.toBe(Role.WEREWOLF);

    const seer = await dialogue(players[4], players, 'zh', { targetId: 3, isGood: false });
    expect(seer.zh).toContain('我是预言家，昨晚验了3号');
    expect(seer.en).toContain('I am the seer. Last night I checked Player 3');
  });

  it('EN mode returns real full-English lines, never the canned stubs', async () => {
    const players = makeBoard();

    const villager = await dialogue(players[7], players, 'en');
    expect(isCannedEnglishStub(villager.en)).toBe(false);
    expect(hasCJK(villager.en)).toBe(false);
    expect(villager.en).toMatch(/Player \d+/);
    expect(villager.en.split(/\s+/).length).toBeGreaterThanOrEqual(12);
    // zh original still carried as the translation source
    expect(hasCJK(villager.zh)).toBe(true);

    const wolf = await dialogue(players[1], players, 'en');
    expect(isCannedEnglishStub(wolf.en)).toBe(false);
    expect(hasCJK(wolf.en)).toBe(false);
    expect(wolf.en).toMatch(/Player \d+/);

    const seer = await dialogue(players[4], players, 'en', { targetId: 3, isGood: true });
    expect(isCannedEnglishStub(seer.en)).toBe(false);
    expect(seer.en).toContain('I am the seer');
    expect(seer.en).toContain('Player 3');
  });
});

describe('generateWolfChat — language threading', () => {
  it('EN mode uses an English prompt, EN library preference, and English fallback lines', async () => {
    const players = makeBoard();
    const wolves = players.filter(p => p.role === Role.WEREWOLF);

    const chat = await generateWolfChat(wolves, players, [], 1, [], 'en');

    const [systemPrompt] = mockWolfLLM.mock.calls[0];
    expect(systemPrompt).toContain('Discuss strategy concisely in English');
    expect(mockPickWolfNightSpeech).toHaveBeenCalledWith('en');
    expect(chat).toHaveLength(3);
    for (const message of chat) {
      expect(hasCJK(message.message)).toBe(false);
      expect(message.message.length).toBeGreaterThan(0);
    }
    expect(chat[0].message).toMatch(/Player \d+/);
  });

  it('EN mode rejects a non-English library pick for night chat', async () => {
    const players = makeBoard();
    const wolves = players.filter(p => p.role === Role.WEREWOLF);
    mockPickWolfNightSpeech.mockResolvedValue('今晚刀五号，明天我悍跳预言家，你们倒钩。');

    const chat = await generateWolfChat(wolves, players, [], 1, [], 'en');

    for (const message of chat) {
      expect(hasCJK(message.message)).toBe(false);
    }
  });

  it('EN mode keeps an English library pick', async () => {
    const players = makeBoard();
    const wolves = players.filter(p => p.role === Role.WEREWOLF);
    const libText = 'Let us take the seer candidate tonight and have one of us fake-claim tomorrow.';
    mockPickWolfNightSpeech.mockResolvedValue(libText);

    const chat = await generateWolfChat(wolves, players, [], 1, [], 'en');

    for (const message of chat) {
      expect(message.message).toBe(libText);
    }
  });

  it('explicit zh keeps Chinese prompts and complete concise fallback lines', async () => {
    const players = makeBoard();
    const wolves = players.filter(p => p.role === Role.WEREWOLF);

    const chat = await generateWolfChat(wolves, players, [], 1, [], 'zh');

    const [systemPrompt] = mockWolfLLM.mock.calls[0];
    expect(systemPrompt).toContain('你们是狼人夜间团队，用中文简洁商量策略。');
    expect(mockPickWolfNightSpeech).toHaveBeenCalledWith('zh');
    expect(chat).toHaveLength(wolves.length);
    chat.forEach(entry => expect(entry.message).toMatch(/[。！？]$/));
  });
});

/**
 * ai-speech-roster-name-fix: roster guard + prompt hygiene invariants.
 * (invariants 1, 2, 6, 7, 8 of the fix card — H2/H8 CONFIRMED areas)
 */
describe('generateAIDialogue — roster guard on the LLM layer (H8, invariant 6)', () => {
  it('replaces a zh model response that names people outside the game, never with a vague placeholder', async () => {
    const players = makeBoard();
    mockLLM.mockResolvedValue({
      zh: '我觉得Agent[05]和サクラ都很可疑，今天建议先集中投他们，票型也要跟上，他们的逻辑前后矛盾。',
      en: 'summary',
    });

    const result = await dialogue(players[7], players, 'zh');

    expect(result.zh).not.toMatch(/那位玩家|另一位玩家/);
    expect(result.zh).not.toContain('Agent');
    expect(result.zh).not.toContain('サクラ');
    expect(detectNameViolations(result.zh, players)).toHaveLength(0);
    expect(hasCJK(result.zh)).toBe(true);
  });

  it('collapses paired seat+foreign-name in zh/en LLM responses without generic placeholder leakage', async () => {
    const players = makeBoard();
    mockLLM.mockResolvedValueOnce({
      zh: '我认为3号(Alice)和5号サクラ的逻辑都有问题，今天建议先盘3号，再对照5号的票型。',
      en: 'summary',
    });
    const zhResult = await dialogue(players[7], players, 'zh');
    expect(zhResult.zh).toBe('我认为3号和5号的逻辑都有问题，今天建议先盘3号，再对照5号的票型。');
    expect(zhResult.zh).not.toMatch(/Alice|サクラ|那位玩家|\(\)/);

    mockLLM.mockResolvedValueOnce({
      zh: '怀疑三号。',
      en: 'I think Player 3 (Sakura) contradicted Player 5 (Alice) yesterday, so we should pressure Player 3 first today.',
    });
    const enResult = await dialogue(players[7], players, 'en');
    expect(enResult.en).toBe('I think Player 3 contradicted Player 5 yesterday, so we should pressure Player 3 first today.');
    expect(enResult.en).not.toMatch(/Sakura|Alice|that player|\(\)/);
  });

  it('rejects kana-polluted LLM and library outputs in zh mode and falls back to pure Simplified Chinese', async () => {
    const players = makeBoard();
    const kanaRe = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
    const latinClauseRe = /\b[A-Za-z]{2,}(?:\s+[A-Za-z]{2,}){2,}\b/;

    mockLLM.mockResolvedValue({ zh: 'サクラさんはどう思う？', en: 'summary' });
    mockPickSpeech.mockResolvedValue('那位玩家はどう思う？今天先听发言。');

    const result = await dialogue(players[7], players, 'zh');
    expect(kanaRe.test(result.zh)).toBe(false);
    expect(latinClauseRe.test(result.zh)).toBe(false);
    expect(result.zh).not.toContain('サクラ');
    expect(result.zh).not.toContain('どう思う');
    expect(detectNameViolations(result.zh, players)).toHaveLength(0);
  });

  it('rejects uninterpolated {target}/{trust} tokens in library picks and falls back cleanly in zh mode', async () => {
    const players = makeBoard();
    mockPickSpeech.mockResolvedValue('老夫观之，{target}号发言前后矛盾，今天建议先推{target}号。');

    const result = await dialogue(players[7], players, 'zh');
    expect(result.zh).not.toMatch(/\{(?:target|trust)\}/i);
    expect(detectNameViolations(result.zh, players)).toHaveLength(0);
  });

  it('repairs a polluted en model response before display', async () => {
    const players = makeBoard();
    mockLLM.mockResolvedValue({
      zh: '怀疑场上位置。',
      en: 'I think Agent[05] and Sakura are both acting suspicious today, so the village should focus its vote on those seats and re-read their earlier speeches.',
    });

    const result = await dialogue(players[7], players, 'en');

    expect(result.en).not.toContain('Agent');
    expect(result.en).not.toContain('Sakura');
    expect(detectNameViolations(result.en, players)).toHaveLength(0);
    expect(hasCJK(result.en)).toBe(false);
  });

  it('keeps the player-visible speech shape free of diagnostic metadata (invariant 8)', async () => {
    const players = makeBoard();
    const result = await dialogue(players[7], players, 'zh');
    expect(Object.keys(result).sort()).toEqual(['en', 'zh']);
  });
});

describe('generateAIDialogue — prompt hygiene (H2, invariant 2)', () => {
  it('scrubs AIWolf entities from historical log lines before they reach the LLM prompt', async () => {
    const players = makeBoard();
    const logs: GameLog[] = [{
      id: 'log-corpus',
      phase: GamePhase.DAY_DISCUSSION,
      speakerId: 2,
      message: '僕はAgent[04]、ハルの質問に答えるなら、占い師COはまだしないかな。サクラさんはどう思う？',
      isSystem: false,
      tone: 'speech',
    }];

    await generateAIDialogue(
      players[7], players, logs, GamePhase.DAY_DISCUSSION, [], 2, null, [],
      { wolfKillId: null, witchPoisonId: null, witchSaved: false }, 'zh',
    );

    const [, userPrompt] = mockLLM.mock.calls[0];
    expect(userPrompt.length).toBeGreaterThan(0);
    expect(userPrompt).not.toContain('Agent[04]');
    expect(userPrompt).not.toContain('サクラ');
    // The speaker's canonical seat reference from the log line is preserved.
    expect(userPrompt).toContain('2号');
  });
});

describe('generateAIDialogue — fallback layer stays roster-clean (invariant 1)', () => {
  it('produces only roster-derived references in both languages', async () => {
    const players = makeBoard();
    for (const speaker of [players[7], players[1], players[4]]) {
      const zh = await dialogue(speaker, players, 'zh');
      expect(detectNameViolations(zh.zh, players)).toHaveLength(0);
      const en = await dialogue(speaker, players, 'en');
      expect(detectNameViolations(en.en, players)).toHaveLength(0);
    }
  });

  it('keeps zh fallbacks 100% pure Simplified Chinese across all 6 roles, multiple rounds, and wolf night chat', async () => {
    const kanaRe = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
    const latinRe = /[A-Za-z]{2,}/;
    const board = [
      ...makeBoard(),
      mkPlayer(10, Role.IDIOT),
    ];
    mockLLM.mockRejectedValue(new Error('offline'));
    mockWolfLLM.mockRejectedValue(new Error('offline'));
    mockPickSpeech.mockRejectedValue(new Error('corpus unavailable'));
    mockPickWolfNightSpeech.mockRejectedValue(new Error('corpus unavailable'));

    const speakers = [
      board[0], // Villager
      board[1], // Werewolf
      board[4], // Seer
      board[5], // Witch
      board[6], // Hunter
      board[9], // Idiot
    ];
    for (const round of [1, 2, 3]) {
      for (const speaker of speakers) {
        const seerInfo = speaker.role === Role.SEER ? { targetId: 3, isGood: round % 2 === 0 } : null;
        const result = await generateAIDialogue(
          speaker, board, [], GamePhase.DAY_DISCUSSION, [], round, seerInfo, [], emptyNight, 'zh',
        );
        expect(result.zh.length, `${speaker.role} r${round}`).toBeGreaterThan(10);
        expect(kanaRe.test(result.zh), `${speaker.role} r${round}: ${result.zh}`).toBe(false);
        expect(latinRe.test(result.zh), `${speaker.role} r${round}: ${result.zh}`).toBe(false);
        expect(result.zh, `${speaker.role} r${round}`).not.toMatch(/\{(?:target|trust)\}/i);
        expect(detectNameViolations(result.zh, board), `${speaker.role} r${round}`).toHaveLength(0);
      }
    }

    const wolves = board.filter(p => p.role === Role.WEREWOLF);
    const wolfChat = await generateWolfChat(wolves, board, [], 1, [], 'zh');
    expect(wolfChat).toHaveLength(wolves.length);
    for (const entry of wolfChat) {
      expect(kanaRe.test(entry.message), entry.message).toBe(false);
      expect(latinRe.test(entry.message), entry.message).toBe(false);
      expect(entry.message).not.toMatch(/\{(?:target|trust)\}/i);
      expect(detectNameViolations(entry.message, board)).toHaveLength(0);
    }
  });
});

describe('generateAIDialogue — non-existent seats replace the speech, never a vague placeholder', () => {
  const seatRefs = (text: string) => [...text.matchAll(/(?<!\d)(\d+)\s*号|Player\s*(\d+)/gi)]
    .map(m => Number(m[1] ?? m[2]));

  it('tells the model which seats exist in both languages', async () => {
    const players = makeBoard();
    await dialogue(players[7], players, 'zh');
    expect(mockLLM.mock.calls[0][1]).toContain('本局只有这些座位：1号、2号、3号、4号、5号、6号、7号、8号、9号。');
    mockLLM.mockClear();
    await dialogue(players[7], players, 'en');
    expect(mockLLM.mock.calls[0][1]).toContain('Seats in this game: Player 1, Player 2, Player 3, Player 4, Player 5, Player 6, Player 7, Player 8, Player 9 only.');
  });

  it.each([
    ['zh', '我觉得112号和10号玩家都很可疑，今天先集中投他们，票型也要跟上，他们的逻辑前后矛盾。'],
    ['en', 'I think Player 10 and Player 12 have both been steering the vote all day, so the village should pressure those two seats before anyone else today.'],
  ] as const)('discards a %s model speech that names a seat outside the roster', async (language, polluted) => {
    const players = makeBoard();
    mockLLM.mockResolvedValue(language === 'zh' ? { zh: polluted, en: 'summary' } : { en: polluted, zh: '' });

    const result = await dialogue(players[7], players, language);
    const text = result[language];

    expect(text).not.toBe(polluted);
    expect(text).not.toMatch(/那位玩家|另一位玩家|that player|the other player/i);
    expect(seatRefs(text).every(seat => players.some(p => p.id === seat))).toBe(true);
    expect(detectNameViolations(text, players)).toHaveLength(0);
  });
});

describe('generateWolfChat — roster guard on model messages (H8, invariant 6)', () => {
  it('repairs polluted wolf-chat messages before display', async () => {
    const players = makeBoard();
    const wolves = players.filter(p => p.role === Role.WEREWOLF);
    mockWolfLLM.mockResolvedValue([
          { speakerId: 2, message: '今晚刀サクラ，明天我悍跳预言家。', strategyTag: '刀口' },
          { speakerId: 3, message: '把嫌疑推给Agent[03]那个位置。', strategyTag: '倒钩' },
    ]);

    const chat = await generateWolfChat(wolves, players, [], 1, [], 'zh');

    expect(chat.length).toBeGreaterThan(0);
    for (const message of chat) {
      expect(message.message).not.toContain('サクラ');
      expect(message.message).not.toContain('Agent');
      expect(detectNameViolations(message.message, players)).toHaveLength(0);
      expect(wolves.some(w => w.id === message.speakerId)).toBe(true);
    }
  });
});

describe('generateAIDialogue — corrected retry and grounded prompts', () => {
  const cleanZh = '我更怀疑6号，他昨天的发言和今天的立场对不上，今天先听他解释，解释不清我就投他。';

  it('retries the same model once with a correction naming the missing seat, then shows its rewrite', async () => {
    const players = makeBoard();
    mockLLM
      .mockResolvedValueOnce({ zh: '我觉得10号玩家很可疑，他一直在带节奏，今天大家先集中看他的逻辑漏洞。', en: 'summary' })
      .mockResolvedValueOnce({ zh: cleanZh, en: 'I suspect Player 6.' });

    const result = await dialogue(players[7], players, 'zh');

    expect(result.zh).toBe(cleanZh);
    expect(mockLLM).toHaveBeenCalledTimes(2);
    const [, firstPrompt] = mockLLM.mock.calls[0];
    const [, retryPrompt] = mockLLM.mock.calls[1];
    expect(retryPrompt.startsWith(firstPrompt)).toBe(true);
    expect(retryPrompt).toContain('更正：你上一次的回复无法使用。提到了10号，本局没有这个座位。');
  });

  it('does not echo a foreign name back to the model in the correction', async () => {
    const players = makeBoard();
    mockLLM
      .mockResolvedValueOnce({ en: 'I think Sakura has been steering the vote all day, so the village should pressure that seat before anyone else today.', zh: '' })
      .mockResolvedValueOnce({ en: 'I think Player 6 has been steering the vote all day, so the village should pressure that seat before anyone else today.', zh: '' });

    const result = await dialogue(players[7], players, 'en');

    expect(result.en).toContain('Player 6');
    const [, retryPrompt] = mockLLM.mock.calls[1];
    expect(retryPrompt).toContain('It used names of people who are not in this game.');
    expect(retryPrompt).not.toContain('Sakura');
  });

  it('never retries when no reply arrived (timeout or provider failure)', async () => {
    const players = makeBoard();
    mockLLM.mockResolvedValue(null);
    await dialogue(players[7], players, 'zh');
    expect(mockLLM).toHaveBeenCalledTimes(1);
  });

  it('retries at most once even when the rewrite is also unusable', async () => {
    const players = makeBoard();
    mockLLM.mockResolvedValue({ zh: '我觉得10号玩家很可疑，他一直在带节奏，今天大家先集中看他的逻辑漏洞。', en: 'summary' });
    const result = await dialogue(players[7], players, 'zh');
    expect(mockLLM).toHaveBeenCalledTimes(2);
    expect(result.zh).not.toContain('10号');
  });

  it.each(['zh', 'en'] as const)('spells out living targets and grounding rules in %s prompts', async language => {
    const players = makeBoard();
    players[1].isAlive = false; // seat 2 is out
    await dialogue(players[7], players, language);
    const [, userPrompt] = mockLLM.mock.calls[0];
    if (language === 'zh') {
      expect(userPrompt).toContain('你是8号。存活：1号、3号、4号、5号、6号、7号、8号、9号；已出局：2号。');
      expect(userPrompt).toContain('只能怀疑、信任或准备投票给这些存活玩家：1号、3号、4号、5号、6号、7号、9号。');
      expect(userPrompt).toContain('目前还没有人发言，不要引用或回应别人的发言。');
      expect(userPrompt).toContain('目前还没有票型，不要拿票型说事。');
      expect(userPrompt).toContain('只输出一个JSON对象，不要markdown代码块');
    } else {
      expect(userPrompt).toContain('You are Player 8. Alive: Player 1, Player 3, Player 4, Player 5, Player 6, Player 7, Player 8, Player 9. Out of the game: Player 2.');
      expect(userPrompt).toContain('No one has spoken yet, so do not quote or react to other speeches.');
      expect(userPrompt).toContain('There is no vote history yet, so do not cite votes.');
      expect(userPrompt).toContain('OUTPUT: exactly one JSON object and nothing else');
    }
  });

  it('drops the no-speech and no-vote warnings once there is history to cite', async () => {
    const players = makeBoard();
    const logs: GameLog[] = [{
      id: 'l1', phase: GamePhase.DAY_DISCUSSION, message: 'Player 3 dodged my question.',
      translation: '3号在回避我的问题。', isSystem: false, speakerId: 6,
    }];
    await generateAIDialogue(players[7], players, logs, GamePhase.DAY_DISCUSSION, [], 2, null,
      [{ round: 1, voterId: 3, targetId: 6, phase: GamePhase.DAY_VOTING }], emptyNight, 'zh');
    const [, userPrompt] = mockLLM.mock.calls[0];
    expect(userPrompt).toContain('6号: 3号在回避我的问题。');
    expect(userPrompt).not.toContain('目前还没有人发言');
    expect(userPrompt).not.toContain('目前还没有票型');
  });
});

describe('generateWolfChat — non-existent seats', () => {
  it('replaces a wolf-chat message that names a seat outside the roster', async () => {
    const players = makeBoard();
    const wolves = players.filter(p => p.role === Role.WEREWOLF);
    mockWolfLLM.mockResolvedValue([
      { speakerId: 2, message: '今晚先刀10号玩家，明天我悍跳预言家。', strategyTag: '刀口' },
      { speakerId: 3, message: '我明天跟着倒钩，先把票压在8号身上。', strategyTag: '倒钩' },
      { speakerId: 4, message: '我补位，盯紧5号的发言。', strategyTag: '补位' },
    ]);

    const chat = await generateWolfChat(wolves, players, [], 1, [], 'zh');
    const seat2 = chat.find(entry => entry.speakerId === 2);

    expect(seat2?.message).toBeTruthy();
    expect(seat2?.message).not.toContain('10号');
    expect(seat2?.message).not.toMatch(/那位玩家|另一位玩家/);
    expect(chat.find(entry => entry.speakerId === 3)?.message).toContain('8号');
  });
});

describe('generateWolfChat — corrected retry', () => {
  it('asks once more for a teammate whose message named a missing seat', async () => {
    const players = makeBoard();
    const wolves = players.filter(p => p.role === Role.WEREWOLF);
    mockWolfLLM
      .mockResolvedValueOnce([
        { speakerId: 2, message: '今晚先刀10号玩家，明天我悍跳预言家。', strategyTag: '刀口' },
        { speakerId: 3, message: '我明天跟着倒钩，先把票压在8号身上。', strategyTag: '倒钩' },
        { speakerId: 4, message: '我补位，盯紧5号的发言。', strategyTag: '补位' },
      ])
      .mockResolvedValueOnce([
        { speakerId: 2, message: '今晚先刀6号，明天我悍跳预言家。', strategyTag: '刀口' },
      ]);

    const chat = await generateWolfChat(wolves, players, [], 1, [], 'zh');

    expect(mockWolfLLM).toHaveBeenCalledTimes(2);
    const [, retryPrompt] = mockWolfLLM.mock.calls[1];
    expect(retryPrompt).toContain('只为以下AI队友输出：2号');
    expect(retryPrompt).toContain('提到了10号，本局没有这个座位。');
    expect(chat.find(entry => entry.speakerId === 2)?.message).toBe('今晚先刀6号，明天我悍跳预言家。');
    expect(chat.find(entry => entry.speakerId === 3)?.message).toContain('8号');
  });
});

describe('wolf night conversation coordination', () => {
  const humanHistory = (message: string): WolfChatMessage[] => [{ id: 'human', round: 1, speakerId: 2, message, strategyTag: '补位' }];
  const packBoard = () => makeBoard().map(player => ({ ...player, isHuman: player.id === 2 }));

  it('rejects impersonation, duplicates and fragments and fills every requested AI seat', async () => {
    const players = packBoard();
    const wolves = players.filter(player => player.role === Role.WEREWOLF);
    mockWolfLLM.mockResolvedValue([
      { speakerId: 2, message: 'I am the human. My voice was invented.', strategyTag: '刀口' },
      { speakerId: 3, message: 'I will cover your claim. We should avoid using the same reasoning.', strategyTag: '补位' },
      { speakerId: 3, message: 'A duplicate. Ignore it.', strategyTag: '补位' },
      { speakerId: 4, message: 'Tomorrow I will follow the other playe', strategyTag: '补位' },
    ]);
    mockPickWolfNightSpeech.mockResolvedValue('Our plan is ready. Tomorrow I will follow the other playe');
    const chat = await generateWolfChat(wolves, players, [], 1, [], 'en');
    expect(chat.map(entry => entry.speakerId)).toEqual([3, 4]);
    expect(chat[0].message).toContain('cover your claim');
    expect(chat[1].message).not.toContain('other playe');
    expect(chat[1].message).toMatch(/[.!?]$/);
  });

  it('provides full pack, latest human instructions first, previous context and distinct personas', async () => {
    const players = packBoard();
    players[2].aiSpeechPersonaId = 'analysis-hesitant';
    const history = [...humanHistory('I will lead the push.'), { ...humanHistory('Player 3, please claim Seer.')[0], id: 'new' }];
    await generateWolfChat([players[2]], players, [], 1, [], 'en', undefined, { history, confirmedTargetId: 5 });
    const [system, prompt] = mockWolfLLM.mock.calls[0];
    expect(system).toContain('two or three complete sentences');
    expect(prompt).toContain('Wolf team: Player 2 (human), Player 3, Player 4');
    expect(prompt).toContain('Requested AI speakers only: Player 3');
    expect(prompt.indexOf('Player 3, please claim Seer.')).toBeLessThan(prompt.indexOf('I will lead the push.'));
    expect(prompt).toContain('Separate observations from inferences');
    expect(prompt).toContain('Confirmed night target: Player 5');
  });

  it('sends private instructions to daytime wolves only and filters private Game Log entries for all actors', async () => {
    const players = packBoard();
    const history = humanHistory('Player 3, please claim Seer. Code pineapple.');
    const logs: GameLog[] = [{ id: 'private', phase: GamePhase.NIGHT_WEREWOLVES, isSystem: false, tone: 'wolf', speakerId: 2, message: 'PRIVATE LOG SECRET' }];
    const wolf = await generateAIDialogue(players[2], players, logs, GamePhase.DAY_DISCUSSION, [], 1, null, [], emptyNight, 'en', undefined, history);
    expect(mockLLM.mock.calls[0][1]).toContain('Code pineapple');
    expect(mockLLM.mock.calls[0][1]).not.toContain('PRIVATE LOG SECRET');
    expect(wolf.en).toContain('claiming Seer');
    expect(wolf.en).not.toMatch(/pineapple|private team|night coordination/);
    await generateAIDialogue(players[4], players, logs, GamePhase.DAY_DISCUSSION, [], 1, null, [], emptyNight, 'en', undefined, history);
    expect(mockLLM.mock.calls[1][1]).not.toMatch(/pineapple|PRIVATE LOG SECRET/);
  });

  it('never falls back or commits results after an interrupted request', async () => {
    const players = packBoard();
    const controller = new AbortController();
    mockWolfLLM.mockImplementationOnce(async () => { controller.abort(); return []; });
    const deferCommit = vi.fn();
    const chat = await generateWolfChat([players[2]], players, [], 1, [], 'en', {
      runWhenActive: async work => work(), deferCommit, signal: controller.signal,
    });
    expect(chat).toEqual([]);
    expect(mockWolfLLM.mock.calls[0][3]).toBe(controller.signal);
    expect(mockPickWolfNightSpeech).not.toHaveBeenCalled();
    expect(deferCommit).not.toHaveBeenCalled();
  });
});

describe('generateAIAction — deterministic action selection (invariants 6, 7)', () => {
  it('does not make a remote action call when expression model changes', async () => {
    const players = makeBoard();
    setAIExpressionModel('gemini-3.6-flash');
    const action = await generateAIAction(players[7], players, [], 'VOTE', []);
    expect(action.targetId).not.toBeNull();
    expect(mockLLM).not.toHaveBeenCalled();
  });

  it('returns a legal deterministic target', async () => {
    const players = makeBoard();
    const action = await generateAIAction(players[7], players, [], 'VOTE', []);

    const valid = players.filter(p => p.isAlive && p.id !== players[7].id).map(p => p.id);
    expect(valid).toContain(action.targetId);
  });
});

describe('per-seat public speech persona', () => {
  const personaIds = ['attack-firm', 'brief-hesitant'] as const;

  it.each(['en', 'zh'] as const)('threads both style dimensions and preserves evidence in %s prompts', async language => {
    const players = makeBoard();
    const speaker = players[4];
    const seerInfo = { targetId: 3, isGood: true };

    for (const [index, id] of personaIds.entries()) {
      speaker.aiSpeechPersonaId = id;
      await dialogue(speaker, players, language, seerInfo);
      const persona = ROLE_PERSONAS.find(candidate => candidate.id === id)!;
      const [systemPrompt, userPrompt] = mockLLM.mock.calls[index];
      expect(systemPrompt).toContain(persona.purpose.prompt[language]);
      expect(systemPrompt).toContain(persona.tone.prompt[language]);
      expect(systemPrompt).toContain(language === 'en' ? 'Player 3 is GOOD' : '3号是金水/好人');
      expect(language === 'en' ? systemPrompt : userPrompt)
        .toContain(language === 'en' ? 'OUTPUT LANGUAGE: English only' : '中文字符');
      expect(userPrompt).toContain(id === 'brief-hesitant'
        ? (language === 'en' ? '20-40 English words' : '30-65中文字符')
        : (language === 'en' ? '25-55 English words' : '45-95中文字符'));
    }
  });

  it.each(['en', 'zh'] as const)('styles %s corpus fallback while guarding language and seat references', async language => {
    const players = makeBoard();
    const speaker = players[7];
    const enCorpus = 'I want to hear the reasoning from Player 99 and keep our discussion focused today.';
    const zhCorpus = '我想听听99号的理由，大家先把发言听完再讨论，今天别急着下结论。';
    mockLLM.mockResolvedValue({ en: '太短了。', zh: 'I am not a Chinese speech.' });
    mockPickSpeech.mockResolvedValue(language === 'en' ? enCorpus : zhCorpus);

    const results = [];
    for (const id of personaIds) {
      speaker.aiSpeechPersonaId = id;
      const speech = (await dialogue(speaker, players, language))[language];
      const persona = ROLE_PERSONAS.find(candidate => candidate.id === id)!;
      expect(speech).toContain(persona.purpose.leadIn[language]);
      expect(speech).toContain(persona.tone.leadIn[language]);
      expect(hasCJK(speech)).toBe(language === 'zh');
      expect(detectNameViolations(speech, players)).toHaveLength(0);
      results.push(speech);
    }
    expect(results[0]).not.toBe(results[1]);
    // Each rejected reply earns exactly one corrected retry, never more.
    expect(mockLLM).toHaveBeenCalledTimes(4);
  });

  it.each(['en', 'zh'] as const)('keeps contextual and nameless %s fallbacks available offline', async language => {
    const players = makeBoard();
    const speaker = players[4];
    speaker.aiSpeechPersonaId = 'analysis-confident';
    mockLLM.mockRejectedValue(new Error('offline'));
    mockPickSpeech.mockRejectedValue(new Error('corpus unavailable'));

    const contextual = await dialogue(speaker, players, language, { targetId: 3, isGood: true });
    expect(contextual[language]).toContain(language === 'en' ? 'I am the seer' : '我是预言家');
    expect(detectNameViolations(contextual[language], players)).toHaveLength(0);

    const nameless = await dialogue(speaker, players, language, { targetId: 99, isGood: true });
    expect(nameless[language]).toBe(namelessFallbackLine(language));
  });

  it('uses the existing prompt when a persona ID is missing, unrecognized, or on a last-words speaker', async () => {
    const players = makeBoard();
    const speaker = players[7];
    speaker.aiModelLabel = 'GPT-4o';
    await dialogue(speaker, players);
    speaker.aiSpeechPersonaId = 'unknown' as RolePersonaId;
    await dialogue(speaker, players);
    speaker.aiSpeechPersonaId = 'brief-hesitant';
    speaker.isAlive = false;
    await dialogue(speaker, players);

    const prompts = mockLLM.mock.calls.map(([prompt]) => prompt);
    expect(prompts[0]).toContain('Delivery tone: You are the calm, controlling leader');
    expect(prompts).toEqual([prompts[0], prompts[0], prompts[0]]);
  });
});

describe('Multi-AI soft-tier Doubao downgrade alignment (TODO-05)', () => {
  const validEn = 'Player 3 contradicted their earlier claim about Player 5, so I am voting for Player 3 today.';

  it('accepts a valid soft-tier Doubao downgrade in day speech even when mixedModels snapshot omits doubao-seed-1.6-flash', async () => {
    const players = makeBoard();
    const speaker = { ...players[7], aiAssignedModel: 'gemini-3.6-flash' as const };
    const sources: unknown[] = [];
    const deferCommit = vi.fn((commit: () => void) => commit());
    mockLLM.mockImplementationOnce(async (_sys, _user, _model, _diff, _sig, onSource) => {
      onSource?.({ model: 'doubao-seed-1.6-flash', fallback: true });
      return { en: validEn, zh: '' };
    });

    const result = await generateAIDialogue(
      speaker, players, [], GamePhase.DAY_DISCUSSION, [], 1, null, [], emptyNight, 'en',
      {
        mixedModels: ['gemini-3.6-flash', 'gemini-3.8-flash', 'deepseek-flash'],
        runWhenActive: async work => work(),
        deferCommit,
        onSource: source => sources.push(source),
      },
    );

    expect(result).toEqual({ en: validEn, zh: '' });
    expect(mockLLM).toHaveBeenCalledTimes(1);
    expect(sources).toEqual([{ model: 'doubao-seed-1.6-flash', fallback: true }]);
    expect(deferCommit).toHaveBeenCalledOnce();
  });

  it('stops wasted mixed-candidate re-entry loops when a soft-tier Doubao downgrade fails content validation', async () => {
    const players = makeBoard();
    const speaker = { ...players[7], aiAssignedModel: 'gemini-3.6-flash' as const };
    mockLLM.mockImplementation(async (_sys, _user, _model, _diff, _sig, onSource) => {
      onSource?.({ model: 'doubao-seed-1.6-flash', fallback: true });
      return { en: 'Too short.', zh: '' };
    });

    const result = await generateAIDialogue(
      speaker, players, [], GamePhase.DAY_DISCUSSION, [], 1, null, [], emptyNight, 'en',
      {
        mixedModels: ['gemini-3.6-flash', 'gemini-3.8-flash', 'deepseek-flash'],
        runWhenActive: async work => work(),
        deferCommit: commit => commit(),
      },
    );

    // No re-entry into other candidates; the seat speaks a local line instead of skipping.
    expect(mockLLM).toHaveBeenCalledTimes(1);
    expect(result?.en).toBeTruthy();
    expect(result?.en).not.toBe('Too short.');
    expect(hasCJK(result?.en ?? '')).toBe(false);
  });

  it('accepts valid soft-tier Doubao downgrade in wolf chat and stops re-entry when incomplete', async () => {
    const players = makeBoard();
    const wolves = players
      .filter(p => p.role === Role.WEREWOLF)
      .map(w => ({ ...w, aiAssignedModel: 'gemini-3.6-flash' as const }));

    mockWolfLLM.mockImplementationOnce(async (_sys, _user, _model, _sig, _diff, onSource) => {
      onSource?.({ model: 'doubao-seed-1.6-flash', fallback: true });
      return [
        { speakerId: 2, message: 'Let us target Player 5 tonight and keep our daytime votes split cleanly.', strategyTag: '刀口' },
        { speakerId: 3, message: 'I will back up Player 2 during discussion and question Player 8.', strategyTag: '补位' },
        { speakerId: 4, message: 'I will stay quiet early and watch who defends Player 5 tomorrow.', strategyTag: '倒钩' },
      ];
    });

    const okChat = await generateWolfChat(wolves, players, [], 1, [], 'en', {
      mixedModels: ['gemini-3.6-flash', 'deepseek-flash'],
      runWhenActive: async work => work(),
      deferCommit: commit => commit(),
    });
    expect(okChat).toHaveLength(3);
    expect(mockWolfLLM).toHaveBeenCalledTimes(1);
    expect(okChat[0].dialogueSource).toEqual({ model: 'doubao-seed-1.6-flash', fallback: true });

    mockWolfLLM.mockClear();
    mockWolfLLM.mockImplementation(async (_sys, _user, _model, _sig, _diff, onSource) => {
      onSource?.({ model: 'doubao-seed-1.6-flash', fallback: true });
      // Only 1 of 3 speakers returned — must NOT re-enter soft-tier downgrade for remaining candidates.
      return [
        { speakerId: 2, message: 'Let us target Player 5 tonight and keep our daytime votes split cleanly.', strategyTag: '刀口' },
      ];
    });

    const partialChat = await generateWolfChat(wolves, players, [], 1, [], 'en', {
      mixedModels: ['gemini-3.6-flash', 'gemini-3.8-flash', 'deepseek-flash'],
      runWhenActive: async work => work(),
      deferCommit: commit => commit(),
    });
    expect(mockWolfLLM).toHaveBeenCalledTimes(1);
    // The two teammates no model voiced still speak, with local lines.
    expect(partialChat.map(entry => entry.speakerId)).toEqual([2, 3, 4]);
    expect(partialChat[0].dialogueSource).toEqual({ model: 'doubao-seed-1.6-flash', fallback: true });
    expect(partialChat.slice(1).every(entry => entry.dialogueSource?.model === 'local' && entry.message.trim())).toBe(true);
  });
});

describe('Multi-AI wait budget with a large pool', () => {
  it('leaves the first model a full attempt when nine models are verified', async () => {
    const players = makeBoard();
    const speaker = { ...players[7], aiAssignedModel: 'claude-haiku-5-5' as const };
    await generateAIDialogue(
      speaker, players, [], GamePhase.DAY_DISCUSSION, [], 1, null, [], emptyNight, 'en',
      { mixedModels: MIXED_POOL_MODEL_IDS, runWhenActive: async work => work(), deferCommit: commit => commit() },
    );
    expect(mockLLM.mock.calls.map(call => call[2])).toEqual([...MIXED_POOL_MODEL_IDS]);
    expect(mockLLM.mock.calls[0][6]).toBe(24_000);
    expect(mockLLM.mock.calls[8][6]).toBeGreaterThan(40_000);
  });

  it('still gives later models a usable window after slow failures', async () => {
    const players = makeBoard();
    const speaker = { ...players[7], aiAssignedModel: 'claude-haiku-5-5' as const };
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    mockLLM.mockImplementation(async (...call) => { now += call[6] ?? 0; return null; });
    try {
      await generateAIDialogue(
        speaker, players, [], GamePhase.DAY_DISCUSSION, [], 1, null, [], emptyNight, 'en',
        { mixedModels: MIXED_POOL_MODEL_IDS, runWhenActive: async work => work(), deferCommit: commit => commit() },
      );
    } finally {
      clock.mockRestore();
    }
    const windows = mockLLM.mock.calls.map(call => call[6]);
    expect(windows).toEqual([24_000, 6_000, 6_000, 6_000, 6_000]);
    expect(windows.every(window => (window ?? 0) >= 6_000)).toBe(true);
  });
});
