/**
 * rosterGuard — final-boundary roster check for every displayed AI speech
 * (card: ai-speech-roster-name-fix, H8 output guard + H2 prompt hygiene +
 * H5 translation referent protection).
 *
 * Reuses the detection logic of the accepted diagnosis harness
 * (src/diagnostics/nameDetector.ts) by importing it — the guard and the audit
 * therefore always agree on what counts as an out-of-roster reference.
 *
 * Guarantees:
 *   - a foreign name is NEVER mapped onto a real playerId/seat — repair only
 *     substitutes seat-neutral placeholders or drops a contradicting name
 *     while keeping its structural seat reference;
 *   - detected-bad text never reaches the display path: callers either use
 *     the repaired text (`ok === true`) or fall through to the next layer /
 *     the nameless fallback line, which contains no player reference at all.
 */

import type { Player } from '../types';
import { DEFAULT_DISPLAY_LANGUAGE, type DisplayLanguage } from '../i18n';
import { AI_NAMES } from '../constants';
import {
  AGENT_REF_RE,
  detectNameViolations,
  extractSeatRefs,
  type NameViolation,
} from '../diagnostics/nameDetector';
import entities from '../diagnostics/aiwolf-entities.json';

// ─── entity patterns (same boundary rules as the detector; the katakana
// matcher additionally absorbs a trailing honorific so 「サクラさん」 repairs
// to a bare placeholder) ─────────────────────────────────────────────────────

const KANA_RE = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;

const KNOWN_FOREIGN_LATIN = new Set<string>(entities.latinNames);
const KNOWN_FOREIGN_KATAKANA = new Set<string>(entities.katakanaNames);
const PRODUCT_AI_NAMES = new Set<string>(AI_NAMES);

const SAFE_SEAT_PARENTHETICALS = new Set([
  'seer', 'witch', 'hunter', 'villager', 'werewolf', 'wolf', 'idiot',
  'good', 'evil', 'bad', 'human', 'ai', 'bot', 'npc', 'player',
  'alive', 'dead', 'cleared', 'checked', 'confirmed', 'suspect',
  'trusted', 'saved', 'poisoned', 'exiled', 'sheriff', 'host', 'ok',
]);

const sortedKatakanaAlternation = [...entities.katakanaNames]
  .sort((a, b) => b.length - a.length)
  .join('|');

const PAIRED_ZH_PAREN_RE = /(\d{1,2})\s*号\s*[（(]\s*([^)）\n]{1,32}?)\s*[)）]/g;
const PAIRED_EN_PAREN_RE = /\b(Player)\s*(\d{1,2})\s*[（(]\s*([^)）\n]{1,32}?)\s*[)）]/gi;
const PAIRED_ZH_LATIN_RE = /(\d{1,2})\s*号\s*(Agent\s*\[\s*\d+\s*\]|[A-Z][A-Za-z]+)/g;
const PAIRED_EN_LATIN_RE = /\b(Player)\s*(\d{1,2})[ \t]+(Agent\s*\[\s*\d+\s*\]|[A-Z][A-Za-z]+)/gi;
const PAIRED_ZH_KATAKANA_RE = new RegExp(
  `(\\d{1,2})\\s*\\u53f7\\s*((?:${sortedKatakanaAlternation})(?:さん|くん|ちゃん|\\u541b|\\u6c0f)?)(?![ァ-ヶー])`,
  'g',
);
const PAIRED_EN_KATAKANA_RE = new RegExp(
  `\\b(Player)\\s*(\\d{1,2})\\s*((?:${sortedKatakanaAlternation})(?:さん|くん|ちゃん|\\u541b|\\u6c0f)?)(?![ァ-ヶー])`,
  'gi',
);

const shouldDropPairedName = (
  seatNum: number,
  rawName: string,
  parenthesized: boolean,
  roster: Player[],
  rosterNames: Set<string>,
): boolean => {
  const name = rawName.trim();
  if (!name) return false;
  if (/^Agent\s*\[\s*\d+\s*\]$/.test(name)) return true;

  const baseKatakana = name.replace(/(?:さん|くん|ちゃん|君|氏)$/, '');
  if (KNOWN_FOREIGN_KATAKANA.has(baseKatakana) && !rosterNames.has(baseKatakana)) return true;
  if (KNOWN_FOREIGN_LATIN.has(name) && !rosterNames.has(name)) return true;

  const player = roster.find(p => p.id === seatNum);
  if (PRODUCT_AI_NAMES.has(name)) {
    return !rosterNames.has(name) || !player || player.name !== name;
  }
  if (rosterNames.has(name)) {
    return !player || player.name !== name;
  }
  if (parenthesized && /^[A-Z][a-z]{1,20}$/.test(name) && !SAFE_SEAT_PARENTHETICALS.has(name.toLowerCase())) {
    return !player || player.name !== name;
  }
  return false;
};

const latinNamePatterns: ReadonlyArray<{ name: string; re: RegExp }> = entities.latinNames.map(
  name => ({ name, re: new RegExp(`(?<![A-Za-z])${name}(?![a-z])`, 'g') }),
);

const katakanaNamePatterns: ReadonlyArray<{ name: string; re: RegExp }> = entities.katakanaNames.map(
  name => ({ name, re: new RegExp(`(?<![ァ-ヶー])${name}(?:さん|くん|ちゃん|君|氏)?(?![ァ-ヶー])`, 'g') }),
);

const productNamePatterns: ReadonlyArray<{ name: string; re: RegExp }> = AI_NAMES.map(
  name => ({ name, re: new RegExp(`(?<![A-Za-z])${name}(?![a-z])`, 'g') }),
);

const PLACEHOLDERS: Record<DisplayLanguage, [string, string]> = {
  zh: ['那位玩家', '另一位玩家'],
  en: ['that player', 'the other player'],
};

const PROMPT_PLACEHOLDER: Record<DisplayLanguage, string> = {
  zh: '某玩家',
  en: 'another player',
};

/** Nameless safe fallback lines — no player reference by construction. */
const NAMELESS_FALLBACK: Record<DisplayLanguage, string> = {
  zh: '这一轮我先多听大家的发言，把票型和逻辑盘清楚之后再给出我的判断。',
  en: 'I will hold my read for now and listen carefully to what everyone says this round before committing my vote anywhere.',
};

export const namelessFallbackLine = (language: DisplayLanguage): string =>
  NAMELESS_FALLBACK[language];

// ─── prompt hygiene (H2) ─────────────────────────────────────────────────────

/**
 * Strip known foreign entities (raw `Agent[XX]` refs + AIWolf corpus names)
 * from text that flows into LLM prompts (historical log lines), so pre-fix
 * pollution can never recycle into new model output. Roster names are safe:
 * the product AI name list is disjoint from the AIWolf entity list.
 */
export const sanitizeForeignEntities = (
  text: string,
  language: DisplayLanguage = DEFAULT_DISPLAY_LANGUAGE,
): string => {
  if (!text) return text;
  const placeholder = PROMPT_PLACEHOLDER[language];
  let out = text.replace(AGENT_REF_RE, placeholder);
  for (const { re } of [...latinNamePatterns, ...katakanaNamePatterns]) {
    out = out.replace(re, placeholder);
  }
  return out;
};

// ─── output guard (H8) ───────────────────────────────────────────────────────

export interface GuardResult {
  /** True when `text` is safe to display (possibly after repair). */
  ok: boolean;
  /** The safe text when ok; the original text when not repairable. */
  text: string;
  /** True when a structural repair was applied. */
  repaired: boolean;
  /** Violations found in the original text (empty when it was clean). */
  violations: NameViolation[];
}

/**
 * Structural repair: replace every out-of-roster reference with a
 * seat-neutral placeholder (first/second distinct entity get distinct
 * placeholders so short sentences stay coherent), and resolve
 * roster-contradicting "N号 Name" pairs by keeping the structural seat
 * reference and dropping the name. Never guesses a playerId.
 */
const repairText = (text: string, roster: Player[], language: DisplayLanguage): string => {
  const rosterIds = new Set(roster.map(p => p.id));
  const rosterNames = new Set(roster.map(p => p.name));
  const placeholders = PLACEHOLDERS[language];
  const placeholderIndex = new Map<string, number>();
  const placeholderFor = (key: string): string => {
    if (!placeholderIndex.has(key)) placeholderIndex.set(key, placeholderIndex.size);
    return placeholders[Math.min(placeholderIndex.get(key)!, placeholders.length - 1)];
  };

  let out = text;

  // 1) Paired seat + foreign/off-roster/contradicting name (including parenthesized
  //    forms such as "Player 3 (Sakura)", "3号サクラ", "3号(Alice)", "3号 Luna") →
  //    collapse cleanly to the structural seat reference without leaving awkward
  //    generic placeholders or stray parentheses. Never fabricates a seat for an
  //    unpaired name; out-of-roster seats are still scrubbed in step 5 below.
  out = out
    .replace(PAIRED_ZH_PAREN_RE, (m, seat: string, inner: string) =>
      shouldDropPairedName(Number(seat), inner, true, roster, rosterNames) ? `${seat}号` : m)
    .replace(PAIRED_EN_PAREN_RE, (m, prefix: string, seat: string, inner: string) =>
      shouldDropPairedName(Number(seat), inner, true, roster, rosterNames) ? `${prefix} ${seat}` : m)
    .replace(PAIRED_ZH_KATAKANA_RE, (m, seat: string, name: string) =>
      shouldDropPairedName(Number(seat), name, false, roster, rosterNames) ? `${seat}号` : m)
    .replace(PAIRED_EN_KATAKANA_RE, (m, prefix: string, seat: string, name: string) =>
      shouldDropPairedName(Number(seat), name, false, roster, rosterNames) ? `${prefix} ${seat}` : m)
    .replace(PAIRED_ZH_LATIN_RE, (m, seat: string, name: string) =>
      shouldDropPairedName(Number(seat), name, false, roster, rosterNames) ? `${seat}号` : m)
    .replace(PAIRED_EN_LATIN_RE, (m, prefix: string, seat: string, name: string) =>
      shouldDropPairedName(Number(seat), name, false, roster, rosterNames) ? `${prefix} ${seat}` : m);

  // 2) Raw AIWolf agent references → neutral placeholder (never a seat).
  out = out.replace(AGENT_REF_RE, m => placeholderFor(m.replace(/\s+/g, '')));

  // 3) Known AIWolf corpus names → neutral placeholder.
  for (const { name, re } of [...latinNamePatterns, ...katakanaNamePatterns]) {
    if (rosterNames.has(name)) continue;
    out = out.replace(re, () => placeholderFor(name));
  }

  // 4) Product AI names not seated in this game → neutral placeholder.
  for (const { name, re } of productNamePatterns) {
    if (rosterNames.has(name)) continue;
    out = out.replace(re, () => placeholderFor(name));
  }

  // 5) Seat references outside the roster → neutral placeholder.
  out = out
    .replace(/(\d{1,2})\s*号/g, (m, seat: string) =>
      rosterIds.has(Number(seat)) ? m : placeholderFor(`seat-${seat}`))
    .replace(/Player\s*(\d{1,2})/gi, (m, seat: string) =>
      rosterIds.has(Number(seat)) ? m : placeholderFor(`seat-${seat}`));

  return out;
};

/**
 * Final-boundary check for a displayed speech text. Clean text passes
 * through; polluted text gets a structural repair verified against the
 * detector; unrepairable text returns `ok: false` — the caller must fall
 * through to the next layer or use `namelessFallbackLine`.
 */
export const guardSpeechText = (
  text: string,
  roster: Player[],
  language: DisplayLanguage = DEFAULT_DISPLAY_LANGUAGE,
): GuardResult => {
  const violations = detectNameViolations(text, roster);
  const repaired = repairText(text, roster, language);
  const changed = repaired !== text;

  // Reject any text that still contains Japanese kana after structural repair
  // (e.g., mixed Japanese/Chinese residuals like "那位玩家はどう思う？" or
  // kana-only Japanese sentences), so mixed-script text never leaks into display.
  if (KANA_RE.test(repaired)) {
    return { ok: false, text, repaired: false, violations };
  }

  if (violations.length === 0 && !changed) {
    return { ok: true, text, repaired: false, violations };
  }

  if (detectNameViolations(repaired, roster).length === 0) {
    return { ok: true, text: repaired, repaired: changed, violations };
  }
  return { ok: false, text, repaired: false, violations };
};

// ─── translation referent protection (H5) ────────────────────────────────────

/** Seat numbers referenced by a text (re-exported for the translation flow). */
export { extractSeatRefs } from '../diagnostics/nameDetector';

/**
 * True when a translation introduces a player referent absent from its
 * source: a new seat number, a known AIWolf entity, or a product AI name.
 * Checked without a roster (the display-layer call site has none): any
 * introduced entity is drift regardless of roster. Dropped referents are NOT
 * flagged — the existing service contract (see translationService tests)
 * accepts summarizing translations, and a dropped seat cannot point at a
 * wrong player. Callers fall back to the original text on violation.
 */
export const translationViolatesReferents = (
  original: string,
  translated: string,
): boolean => {
  const srcSeats = new Set(extractSeatRefs(original));
  for (const seat of extractSeatRefs(translated)) {
    if (!srcSeats.has(seat)) return true;
  }
  for (const violation of detectNameViolations(translated, [])) {
    if (!original.includes(violation.match)) return true;
  }
  return false;
};

// ─── dev-only diagnostics (fix invariant 8) ──────────────────────────────────

export interface SpeechDiagnosticMeta {
  context: 'day-speech' | 'wolf-chat' | 'vote-reason';
  source: 'remote-model' | 'library' | 'hardcoded-fallback' | 'nameless-fallback';
  /** Model route for remote-model sources (no keys, no prompts). */
  model?: string;
  speakerId?: number;
  repaired?: boolean;
  fallbackReason?: string;
}

/** Dev-console-only gate: enabled in `vite dev`, never in tests or builds. */
export const speechDiagnosticsEnabled = (): boolean =>
  Boolean(import.meta.env?.DEV) && import.meta.env?.MODE !== 'test';

/**
 * Dev-only diagnostic metadata for generated speeches. Console-only, never
 * player-visible, no secrets (the meta shape carries no prompts or keys).
 */
export const emitSpeechDiagnostic = (meta: SpeechDiagnosticMeta): void => {
  if (!speechDiagnosticsEnabled()) return;
  console.debug('[speech-diagnostic]', meta);
};
