import type { HumanSkillCueKind } from '../../services/roleShowcaseConfig';

/** The match buttons' own action glyphs, for skill scenes without artwork (or when it fails to load). */
export const SKILL_GLYPHS: Record<HumanSkillCueKind, string> = {
  SEER_CHECK: '卜',
  WITCH_SAVE: '救',
  WITCH_POISON: '毒',
  WITCH_HOLD: '药',
  WOLF_KILL_CONFIRM: '杀',
};
