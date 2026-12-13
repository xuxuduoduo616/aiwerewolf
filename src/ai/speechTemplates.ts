/**
 * Local day-speech templates: what an AI seat says when no model produced a
 * usable speech. Each template is written per role and has seat blanks that
 * are filled from the current game (living seats, the speaker's suspect, last
 * night's deaths), so a local line always names real seats instead of a vague
 * "that player" and never names a seat that does not exist.
 *
 * Expression only: the target comes from the belief tracker (passed in as
 * `suspectId`) or a deterministic pick among living seats; nothing here
 * changes votes, kills or any game rule.
 */

import type { Player } from '../types';

export interface TemplateSpeechInput {
  speaker: Player;
  players: Player[];
  round: number;
  seerInfo: { targetId: number; isGood: boolean } | null;
  /** The speaker's current top suspect from the belief tracker, if any. */
  suspectId?: number | null;
  /** Seats that died last night. */
  deadThisRound?: number[];
}

type Line = (zhSeat: string, enSeat: string) => { zh: string; en: string };

const line = (zh: string, en: string): Line => (zhSeat, enSeat) => ({
  zh: zh.split('{T}').join(zhSeat),
  en: en.split('{T}').join(enSeat),
});

const VILLAGER_LINES: Line[] = [
  line('我站好人视角盘，{T}的发言有问题，建议今天集中看他的逻辑漏洞。',
    'From the village side, the speech from {T} has real problems. I suggest we focus on the holes in that logic today.'),
  line('{T}的逻辑断点太明显了，不解释清楚我就先投他。',
    'The logic from {T} breaks down far too obviously. Without a clear explanation I am voting there first.'),
  line('场上先不乱分票，{T}要先说清楚自己的立场再说。',
    "Let's not scatter our votes today. {T} needs to make their position clear before anything else moves."),
  line('我这轮重点听{T}，他前后的态度对不上，今天的票我先挂在他身上。',
    'This round I am listening hardest to {T}. Their stance keeps shifting, so my vote sits there for now.'),
];

const WITCH_LINES: Line[] = [
  line('我先不聊自己，{T}今天的发言太顺了，像提前准备好的，我想听他解释为什么这么站边。',
    'I will leave myself out of this. {T} sounded too rehearsed today, and I want to hear why they lined up that way.'),
  line('{T}的视角开得有点多，知道的好像比我们都多，我会盯着他的票，今天倾向出他。',
    '{T} seems to know more than the rest of us should. I am watching that vote closely and lean toward exiling them today.'),
  line('夜里的信息我还在盘，但{T}的立场摇摆最明显，今天我先投他。',
    'I am still working through what happened at night, but {T} has wavered the most, so that is where my vote goes today.'),
];

const HUNTER_LINES: Line[] = [
  line('我话放在这，{T}今天说不清楚我就投他，好人别跟着分票。',
    'I will say it plainly: if {T} cannot explain themselves today, I vote there. Villagers, do not split the vote.'),
  line('{T}的逻辑我不认，他必须正面回答，我这票很坚定。',
    'I do not accept the logic from {T}. They need to answer directly, and my vote is firm.'),
  line('我不怕被怀疑，{T}的发言漏洞最大，今天先出他。',
    'I am not afraid of suspicion. {T} left the biggest holes today, so they should go first.'),
];

// Wolves blend in: the same village-side reasoning, aimed at a non-wolf.
const WEREWOLF_LINES: Line[] = [
  line('{T}的发言前后不一致，逻辑不是自然盘出来的，我倾向于投他。',
    '{T} keeps contradicting earlier statements. That logic was not built naturally, so I lean toward voting there today.'),
  line('场上{T}的表水太虚了，这个位置我要带节奏，大家一起看他的发言。',
    'The defense from {T} is far too hollow. I want to push on this seat, and everyone should re-read those speeches.'),
  line('我先不站死边，但{T}的视角开得太早，像在带节奏找抗推位。',
    'I will not lock my read yet, but {T} opened a full view way too early, like someone steering the village onto a mislynch.'),
];

const NO_TARGET = {
  zh: '场上能聊的位置不多了，我先听完所有人的发言，再按票型决定。',
  en: 'There are very few seats left to discuss, so I will hear everyone out and then decide from the vote record.',
};

const zhSeat = (id: number) => `${id}号`;
const enSeat = (id: number) => `Player ${id}`;

const deathNote = (dead: number[] | undefined): { zh: string; en: string } => {
  if (!dead?.length) return { zh: '', en: '' };
  return {
    zh: `昨晚${dead.map(zhSeat).join('、')}倒牌。`,
    en: `${dead.map(enSeat).join(' and ')} ${dead.length > 1 ? 'were' : 'was'} lost last night. `,
  };
};

/** The seat a template speech points at: the speaker's suspect when it is a
 * legal living target, otherwise a deterministic living seat for this round. */
export const pickTemplateTarget = (
  speaker: Player, players: Player[], round: number, suspectId?: number | null,
): number | null => {
  const legal = players.filter(p => p.isAlive && p.id !== speaker.id
    && (speaker.role !== 'Werewolf' || p.role !== 'Werewolf'));
  if (suspectId != null && legal.some(p => p.id === suspectId)) return suspectId;
  if (legal.length === 0) return null;
  return legal[(speaker.id + Math.max(1, round)) % legal.length].id;
};

const linesFor = (role: Player['role']): Line[] => {
  if (role === 'Werewolf') return WEREWOLF_LINES;
  if (role === 'Witch') return WITCH_LINES;
  if (role === 'Hunter') return HUNTER_LINES;
  return VILLAGER_LINES; // Villager, Idiot, Seer without a result
};

/** A complete bilingual day speech for the speaker, with real seats filled in. */
export const buildTemplateSpeech = ({
  speaker, players, round, seerInfo, suspectId, deadThisRound,
}: TemplateSpeechInput): { zh: string; en: string } => {
  if (speaker.role === 'Seer' && seerInfo) {
    const checked = seerInfo.targetId;
    return seerInfo.isGood
      ? {
          zh: `我是预言家，昨晚验了${checked}号，结果是金水/好人。今天先围绕这个结果盘逻辑。`,
          en: `I am the seer. Last night I checked Player ${checked} and the result is good — a confirmed villager-side player. Let's build today's discussion around this result first.`,
        }
      : {
          zh: `我是预言家，昨晚验了${checked}号，结果是查杀/狼人。今天先围绕这个结果盘逻辑，好人集中出${checked}号。`,
          en: `I am the seer. Last night I checked Player ${checked} and the result is a werewolf — that is a hard check. Let's build today's discussion around this result and vote Player ${checked} out together.`,
        };
  }

  const target = pickTemplateTarget(speaker, players, round, suspectId);
  const death = deathNote(deadThisRound);
  if (target === null) return { zh: `${death.zh}${NO_TARGET.zh}`, en: `${death.en}${NO_TARGET.en}` };
  const lines = linesFor(speaker.role);
  const chosen = lines[(speaker.id + Math.max(1, round) - 1) % lines.length](zhSeat(target), enSeat(target));
  return { zh: `${death.zh}${chosen.zh}`, en: `${death.en}${chosen.en}` };
};
