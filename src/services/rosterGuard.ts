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
 *     drops a contradicting name glued to a real seat, keeping that seat;
 *   - a reference to someone not in this game (unknown seat, unpaired foreign
 *     name) is never softened into a vague placeholder: the text is rejected
 *     and the caller retries the model once or substitutes another speech;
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
// matcher additionally absorbs a trailing honorific so prompt hygiene turns
// 「サクラさん」 into a bare placeholder) ──────────────────────────────────────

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

const PAIRED_ZH_PAREN_RE = /(?<!\d)(\d{1,2})\s*号\s*[（(]\s*([^)）\n]{1,32}?)\s*[)）]/g;
const PAIRED_EN_PAREN_RE = /\b(Player)\s*(\d{1,2})\s*[（(]\s*([^)）\n]{1,32}?)\s*[)）]/gi;
const PAIRED_ZH_LATIN_RE = /(?<!\d)(\d{1,2})\s*号\s*(Agent\s*\[\s*\d+\s*\]|[A-Z][A-Za-z]+)/g;
const PAIRED_EN_LATIN_RE = /\b(Player)\s*(\d{1,2})[ \t]+(Agent\s*\[\s*\d+\s*\]|[A-Z][A-Za-z]+)/gi;
const PAIRED_ZH_KATAKANA_RE = new RegExp(
  `(?<!\\d)(\\d{1,2})\\s*\\u53f7\\s*((?:${sortedKatakanaAlternation})(?:さん|くん|ちゃん|\\u541b|\\u6c0f)?)(?![ァ-ヶー])`,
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
  /** Why the text was rejected (only when `ok` is false). */
  rejection?: GuardRejection;
  /** The offending seat numbers or names (only when `ok` is false). */
  offending?: string[];
}

export type GuardRejection = 'out-of-roster-seat' | 'foreign-name' | 'kana-residual' | 'unrepairable';

/** Seat numbers the text names that are not in this game's roster. */
export const outOfRosterSeats = (text: string, roster: Player[]): number[] => {
  const rosterIds = new Set(roster.map(p => p.id));
  // Raw Agent[N] refs are foreign entities, reported as foreign names.
  return [...new Set(extractSeatRefs(text.replace(AGENT_REF_RE, ' ')).filter(seat => !rosterIds.has(seat)))];
};

/**
 * Structural repair: only a roster-contradicting or foreign name glued to a
 * real seat ("3号(Sakura)", "Player 3 Luna") is dropped, keeping the seat.
 * Anything else that points at a player who is not in this game (unknown
 * seat, unpaired foreign name) is rejected by guardSpeechText instead of
 * being softened into a vague "那位玩家" / "that player". Never guesses a
 * playerId.
 */
const repairText = (text: string, roster: Player[]): string => {
  const rosterNames = new Set(roster.map(p => p.name));

  // Paired seat + foreign/off-roster/contradicting name (including parenthesized
  // forms such as "Player 3 (Sakura)", "3号サクラ", "3号(Alice)", "3号 Luna") →
  // collapse cleanly to the structural seat reference without stray
  // parentheses. The speech keeps its meaning because the real seat stays.
  return text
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
};

const FOREIGN_KINDS = new Set(['agent-ref', 'aiwolf-name', 'out-of-roster-name']);

/**
 * Final-boundary check for a displayed speech text. Clean text passes
 * through; polluted text gets a structural repair verified against the
 * detector; unrepairable text returns `ok: false` — the caller must fall
 * through to the next layer or use `namelessFallbackLine`.
 */
export const guardSpeechText = (
  text: string,
  roster: Player[],
  // Kept for call-site compatibility; repair no longer inserts language text.
  _language: DisplayLanguage = DEFAULT_DISPLAY_LANGUAGE,
): GuardResult => {
  const violations = detectNameViolations(text, roster);

  // A seat that does not exist in this game ("10号" in a 9p game, "112号",
  // "Player 12") cannot be repaired without changing the speech's meaning, so
  // the whole text is rejected and the caller substitutes another speech.
  const missingSeats = outOfRosterSeats(text, roster);
  if (missingSeats.length > 0) {
    return {
      ok: false, text, repaired: false, violations,
      rejection: 'out-of-roster-seat', offending: missingSeats.map(String),
    };
  }

  const repaired = repairText(text, roster);
  const changed = repaired !== text;
  const remaining = detectNameViolations(repaired, roster);

  // A name of someone who is not seated here (AIWolf corpus name, raw
  // Agent[N], unseated product AI name) is rejected the same way.
  const foreign = remaining.filter(v => FOREIGN_KINDS.has(v.kind));
  if (foreign.length > 0) {
    return {
      ok: false, text, repaired: false, violations,
      rejection: 'foreign-name', offending: [...new Set(foreign.map(v => v.match))],
    };
  }

  // Reject any text that still contains Japanese kana (kana-only Japanese
  // sentences or mixed residuals), so mixed-script text never reaches display.
  if (KANA_RE.test(repaired)) {
    return { ok: false, text, repaired: false, violations, rejection: 'kana-residual', offending: [] };
  }

  if (remaining.length > 0) {
    return { ok: false, text, repaired: false, violations, rejection: 'unrepairable', offending: [] };
  }
  return { ok: true, text: changed ? repaired : text, repaired: changed, violations };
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
