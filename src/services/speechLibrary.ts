/**
 * Original bilingual (ZH + EN) Jianghu Ink-Wash speech library for AI Werewolf.
 *
 * All six playable roles have dedicated, 100% original pools authored for this
 * project — zero third-party scraped logs, zero Japanese kana, and full support
 * for dynamic `{target}` / `{trust}` seat interpolation and Jianghu archetypes.
 */

import { Role } from '../types';
import { DEFAULT_DISPLAY_LANGUAGE, type DisplayLanguage } from '../i18n';
import type { JianghuArchetypeId } from './jianghuArchetypes';

const KANA_RE = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const ENGLISH_CLAUSE_RE = /\b[A-Za-z]{2,}(?:\s+[A-Za-z]{2,}){2,}\b/;
const UNINTERPOLATED_TOKEN_RE = /\{(?:target|trust)\}/i;

export const isChineseText = (text: string): boolean => {
  if (!text || KANA_RE.test(text) || ENGLISH_CLAUSE_RE.test(text)) return false;
  const cjk = (text.match(/[\u3400-\u9fff]/g) || []).length;
  return cjk / Math.max(1, text.length) > 0.3;
};

export const isEnglishText = (text: string): boolean => {
  return !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) && /[a-zA-Z]/.test(text);
};

const matchesDisplayLanguage = (text: string, language: DisplayLanguage): boolean =>
  language === 'en' ? isEnglishText(text) : isChineseText(text);

/**
 * Self-reveal patterns that leak a wolf-team speaker's hidden role in public
 * speech. Seer claims (预言家/"I am the seer") are legitimate strategy — even
 * when a werewolf fake-claims Seer — and are intentionally NOT matched here.
 */
const WOLF_SELF_REVEAL_PATTERNS: ReadonlyArray<RegExp> = [
  /(私|僕|俺|わたし|あたし)[はがも]?人狼(?!では|じゃ|であり|ではあり)/,
  /我(就|们|們)?是狼(人)?/,
  /\bI\s*(?:am|'m)\s+(?:a\s+|the\s+)?werewolf\b/i,
  /(私|僕|俺|わたし|あたし)[はがも]?狂人(?!では|じゃ|であり|ではあり)/,
  /我(就|们|們)?是狂人/,
  /\bI\s*(?:am|'m)\s+(?:the\s+|a\s+)?possessed\b/i,
];

/**
 * True when picking `text` for a speaker of `role` would self-reveal the
 * speaker's hidden role in day/discussion speech.
 */
export const revealsHiddenRole = (text: string, role: Role): boolean =>
  role === Role.WEREWOLF && WOLF_SELF_REVEAL_PATTERNS.some(p => p.test(text));

export interface SpeechEntry {
  text: string;
  role: string;
  day: number;
  tags: string[];
}

// Lazy-loaded speech pools per role
const pools: Partial<Record<string, SpeechEntry[]>> = {};

const ROLE_FILE_MAP: Record<string, string> = {
  Werewolf: 'werewolf',
  Villager: 'villager',
  Seer: 'seer',
  Witch: 'witch',
  Hunter: 'hunter',
  Idiot: 'idiot',
};

async function loadPool(role: string): Promise<SpeechEntry[]> {
  const key = ROLE_FILE_MAP[role] || 'villager';
  if (pools[key]) return pools[key]!;

  try {
    const module = await import(`../data/${key}_speeches.json`);
    pools[key] = module.default as SpeechEntry[];
  } catch {
    pools[key] = [];
  }
  return pools[key]!;
}

/**
 * Warm every pool a match can draw from (each seat's role plus the wolf night
 * chat pool). Safe to call repeatedly: loaded pools are cached and failed
 * loads resolve to an empty pool instead of rejecting.
 */
export async function preloadSpeechPools(roles: readonly string[]): Promise<void> {
  const needed = new Set<string>([...roles, Role.WEREWOLF]);
  await Promise.all([...needed].map(role => loadPool(role)));
}

export interface PickSpeechOptions {
  /** Preferred display language for the pick. Defaults to English. */
  language?: DisplayLanguage;
  /**
   * Exclude entries that self-reveal the speaker's hidden role or belong to
   * private wolf-team night chat. Defaults to true (day/discussion picks).
   */
  filterSelfReveal?: boolean;
  /** Optional suspect/check target seat ID to interpolate `{target}`. */
  targetId?: number | null;
  /** Optional trusted seat ID to interpolate `{trust}`. */
  trustedId?: number | null;
  /** Optional Jianghu folk archetype tag preference. */
  archetypeId?: JianghuArchetypeId;
}

const isValidSeatId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 12;

const interpolateSeats = (
  text: string,
  targetId?: number | null,
  trustedId?: number | null,
): string => {
  let result = text;
  if (isValidSeatId(targetId)) {
    result = result.replace(/\{target\}/g, String(targetId));
  }
  if (isValidSeatId(trustedId)) {
    result = result.replace(/\{trust\}/g, String(trustedId));
  }
  return result;
};

/**
 * Pure pick over a given entry pool (exported for unit tests with crafted
 * pools). Pipeline: leakage/night filter → placeholder satisfiability →
 * language filter → day proximity → preferred tags → archetype preference →
 * seat interpolation.
 */
export function pickSpeechFromEntries(
  entries: SpeechEntry[],
  role: Role,
  preferTags: string[] = [],
  round = 1,
  options: PickSpeechOptions = {},
): string {
  const {
    language = DEFAULT_DISPLAY_LANGUAGE,
    filterSelfReveal = true,
    targetId = null,
    trustedId = null,
    archetypeId,
  } = options;
  if (entries.length === 0) return '';

  const hasTarget = isValidSeatId(targetId);
  const hasTrust = isValidSeatId(trustedId);

  const safeEntries = entries.filter(e => {
    if (filterSelfReveal && (revealsHiddenRole(e.text, role) || e.tags.includes('wolf_night_chat'))) {
      return false;
    }
    if (e.text.includes('{target}') && !hasTarget) return false;
    if (e.text.includes('{trust}') && !hasTrust) return false;
    return true;
  });

  const matchingEntries = safeEntries.filter(e => matchesDisplayLanguage(e.text, language));
  if (matchingEntries.length === 0) return '';

  // Filter by day proximity when enough candidates match.
  const dayRange = [Math.max(0, round - 1), round + 1];
  const dayMatched = matchingEntries.filter(e => e.day >= dayRange[0] && e.day <= dayRange[1]);
  let pool = dayMatched.length >= 5 ? dayMatched : matchingEntries;

  // Prefer requested tactical tags (e.g., seer_check_wolf, accuse, wolf_night_chat).
  if (preferTags.length > 0) {
    const tagged = pool.filter(e => preferTags.some(t => e.tags.includes(t)));
    if (tagged.length > 0) pool = tagged;
  }

  // Prefer seat-matched Jianghu archetype when available.
  if (archetypeId) {
    const archetypeTag = `archetype:${archetypeId}`;
    const byArchetype = pool.filter(e => e.tags.includes(archetypeTag));
    if (byArchetype.length > 0) pool = byArchetype;
  }

  // Prefer concrete seat-anchored speeches when a target/trusted seat is provided.
  if (hasTarget || hasTrust) {
    const anchored = pool.filter(
      e => (hasTarget && e.text.includes('{target}')) || (hasTrust && e.text.includes('{trust}')),
    );
    if (anchored.length > 0) pool = anchored;
  }

  const chosen = pool[Math.floor(Math.random() * pool.length)];
  const interpolated = interpolateSeats(chosen.text, targetId, trustedId);
  if (UNINTERPOLATED_TOKEN_RE.test(interpolated) || !matchesDisplayLanguage(interpolated, language)) {
    return '';
  }
  return interpolated;
}

/**
 * Pick a speech from the original bilingual library.
 * Returns '' only when the pool is empty or filtered out completely.
 */
export async function pickSpeech(
  role: Role,
  preferTags: string[] = [],
  round = 1,
  options: PickSpeechOptions = {},
): Promise<string> {
  const entries = await loadPool(role as string);
  return pickSpeechFromEntries(entries, role, preferTags, round, options);
}

/**
 * Pick a speech for wolf night chat (wolf-team-internal; self-reveal filter off).
 */
export async function pickWolfNightSpeech(
  language: DisplayLanguage = DEFAULT_DISPLAY_LANGUAGE,
  targetId?: number | null,
  archetypeId?: JianghuArchetypeId,
): Promise<string> {
  return pickSpeech(Role.WEREWOLF, ['wolf_night_chat'], 0, {
    filterSelfReveal: false,
    language,
    targetId,
    archetypeId,
  });
}

/**
 * Pick a seer reporting speech.
 */
export async function pickSeerReportSpeech(
  round: number,
  options: PickSpeechOptions = {},
): Promise<string> {
  return pickSpeech(Role.SEER, ['seer_speech', 'seer_check_wolf', 'seer_check_good'], round, options);
}

/**
 * Get multiple diverse speeches (for wolf chat options).
 */
export async function pickMultipleSpeches(
  role: Role,
  count: number,
  round = 1,
  language?: DisplayLanguage,
): Promise<string[]> {
  const entries = await loadPool(role as string);
  if (entries.length === 0) return [];

  const shuffled = [...entries]
    .filter(e =>
      !UNINTERPOLATED_TOKEN_RE.test(e.text)
      && !KANA_RE.test(e.text)
      && (!language || matchesDisplayLanguage(e.text, language)),
    )
    .sort(() => Math.random() - 0.5);
  return shuffled.slice(0, count).map(e => e.text);
}
