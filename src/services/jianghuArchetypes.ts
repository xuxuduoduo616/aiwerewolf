/**
 * Six role-agnostic Jianghu folk archetypes for AI players.
 *
 * Each seat (2..12) receives a deterministic archetype independent of hidden
 * Werewolf alignment so speaking style never leaks role information. Both live
 * LLM prompts and the original bilingual fallback corpus draw from these exact
 * archetypes to keep voice, ink-wash portraits, and tactical reasoning unified.
 */

import type { DisplayLanguage } from '../i18n';

export type JianghuArchetypeId =
  | 'elder'
  | 'swordsman'
  | 'scholar'
  | 'tavern'
  | 'hermit'
  | 'ranger';

export interface JianghuArchetype {
  id: JianghuArchetypeId;
  label: { zh: string; en: string };
  prompt: { zh: string; en: string };
  leadIn: { zh: string; en: string };
}

export const JIANGHU_ARCHETYPES: readonly JianghuArchetype[] = [
  {
    id: 'elder',
    label: { zh: '观象老翁', en: 'Village Elder' },
    prompt: {
      zh: '你是沉稳阅世的江湖老翁（可自然自称“老夫”），惯于借月色、风向与众人神态断是非；语气古朴从容，但逻辑结论直截了当。',
      en: 'Speak as a seasoned village elder who reads the table like weather beneath the moon—calm, slightly folktale-inflected, yet blunt about who you suspect or trust.',
    },
    leadIn: { zh: '老夫观之，', en: 'As an old watcher sees it, ' },
  },
  {
    id: 'swordsman',
    label: { zh: '冷面剑客', en: 'Cold Swordsman' },
    prompt: {
      zh: '你是惜字如金的冷面剑客，不绕弯子、不讲废话，直指破绽与票型，句句简短凌厉。',
      en: 'Speak as a terse, cold-eyed swordsman—spare with words, cutting straight through excuses to name the flaw and the vote.',
    },
    leadIn: { zh: '废话少说，', en: 'Cut the talk—' },
  },
  {
    id: 'scholar',
    label: { zh: '白衣书生', en: 'Wandering Scholar' },
    prompt: {
      zh: '你是条分缕析的白衣书生（可自然自称“在下”），爱把前夜死讯、发言漏洞与票型串成清晰因果链，言辞雅正有理。',
      en: 'Speak as a composed wandering scholar who keeps a mental ledger of deaths, claims, and votes—clear, measured, and incisive.',
    },
    leadIn: { zh: '依在下推演，', en: 'Tracing the ledger, ' },
  },
  {
    id: 'tavern',
    label: { zh: '客栈豪客', en: 'Tavern Regular' },
    prompt: {
      zh: '你是直爽热络的客栈江湖豪客，习惯向全桌喊话定调、直指带节奏之人，语气豪迈干脆。',
      en: 'Speak as a candid tavern regular addressing the whole lantern-lit table—direct, warm to allies, and quick to call out anyone steering the crowd.',
    },
    leadIn: { zh: '诸位听我一言，', en: 'Hear me out at this table—' },
  },
  {
    id: 'hermit',
    label: { zh: '游方隐士', en: 'Misty Hermit' },
    prompt: {
      zh: '你是审慎冷静的游方隐士，常以山雾、灯影比喻迷局，谨慎权衡正反线索后再落定判断。',
      en: 'Speak as a quiet mountain hermit weighing the mist before striking—reflective and careful, yet clear about your current lean and vote.',
    },
    leadIn: { zh: '山雾未散，', en: 'Through the evening mist, ' },
  },
  {
    id: 'ranger',
    label: { zh: '敏锐侠女', en: 'Sharp-Eyed Ranger' },
    prompt: {
      zh: '你是眼疾口快的江湖侠女，专抓辩解里的心虚与替狼打掩护的话术，追问犀利果断。',
      en: 'Speak as a sharp-eyed ranger quick to catch a cracked alibi or a rushed defense—alert, vivid, and decisive on the vote.',
    },
    leadIn: { zh: '我看得真切，', en: 'Make no mistake—' },
  },
] as const;

const ARCHETYPE_BY_ID = new Map<JianghuArchetypeId, JianghuArchetype>(
  JIANGHU_ARCHETYPES.map(item => [item.id, item]),
);

/** Stable seat-to-archetype mapping aligned with the 12 local Jianghu folk portraits. */
export const getSeatArchetype = (seatId: number): JianghuArchetype => {
  const index = Math.abs(Math.floor(seatId) - 2) % JIANGHU_ARCHETYPES.length;
  return JIANGHU_ARCHETYPES[index] ?? JIANGHU_ARCHETYPES[0];
};

export const getArchetypeById = (id?: JianghuArchetypeId): JianghuArchetype | undefined =>
  id ? ARCHETYPE_BY_ID.get(id) : undefined;

export const JIANGHU_STYLE_RULE: Record<DisplayLanguage, string> = {
  zh: '表达风格：采用轻江湖白话（与水墨孤月村庄氛围呼应），自然融入狼人杀术语（如查杀、金水、银水、悍跳、倒钩、盘逻辑、票型）。控制篇幅在2–3句（45–95字），必须明确写出“X号”和清晰立场（怀疑/信任/投谁），严禁空洞古文或晦涩谜语。',
  en: 'STYLE: Atmospheric Wuxia-noir folktale English (echoing moonlit lanterns, ink, and village mist—clear, literary, modern prose, NEVER haiku or archaic theatrics). Keep it punchy: 2–3 sentences (25–55 words) so voice playback stays crisp. Use natural English deduction terms (confirmed wolf, cleared, saved, fake Seer) and ALWAYS name explicit seats as "Player N" with a clear verdict.',
};
