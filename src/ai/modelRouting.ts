import { DEFAULT_EXPRESSION_MODEL, MIXED_POOL_MODEL_IDS, getExpressionModel, type AIExpressionModel, type AIExpressionModelId } from './modelCatalog';
import type { Difficulty, Player } from '../types';

export type RoutedModelId = Exclude<AIExpressionModelId, 'multi-ai-model' | 'deepseek-auto'>;
export type ExpressionRequestRoute = RoutedModelId | 'deepseek-auto';
export interface DialogueSource {
  model: RoutedModelId | 'local' | 'unknown' | 'unavailable';
  fallback: boolean;
  fallbackReason?: 'soft-tier' | 'verified-backup' | 'deepseek-auto';
}
export const LOCAL_DIALOGUE_SOURCE: DialogueSource = { model: 'local', fallback: true };
export const UNAVAILABLE_DIALOGUE_SOURCE: DialogueSource = { model: 'unavailable', fallback: false };

export const resolveSingleRoute = (model: AIExpressionModelId, difficulty: Difficulty): RoutedModelId => {
  if (model === 'deepseek-auto') return difficulty === 'hard' ? 'deepseek-v4-pro' : 'deepseek-flash';
  return model === 'multi-ai-model' ? DEFAULT_EXPRESSION_MODEL : model;
};

export const resolveRequestRoute = (
  selection: AIExpressionModelId,
  difficulty: Difficulty,
  assigned?: RoutedModelId,
): ExpressionRequestRoute => {
  const preferred = resolveSingleRoute(selection, difficulty);
  if (selection === 'deepseek-auto' && (!assigned || assigned === preferred)) return selection;
  return assigned ?? preferred;
};

/** The backup can take over, but it only gets initial seats if it is the sole verified route. */
export const getVerifiedMixedRoutes = (available: readonly AIExpressionModel[]): RoutedModelId[] =>
  [...MIXED_POOL_MODEL_IDS, DEFAULT_EXPRESSION_MODEL].filter(id => available.some(model => model.id === id && model.available === true));

const vendorOf = (id: RoutedModelId) => id.split('-')[0];

/** One model per vendor comes first, so every vendor is seated even when the pool outnumbers the seats. */
const vendorFirst = (routes: readonly RoutedModelId[]): RoutedModelId[] => {
  const seen = new Set<string>();
  const first = routes.filter(id => !seen.has(vendorOf(id)) && Boolean(seen.add(vendorOf(id))));
  return [...first, ...routes.filter(id => !first.includes(id))];
};

export const createSeatRoutes = (count: number, selection: AIExpressionModelId, difficulty: Difficulty,
  available: readonly AIExpressionModel[] = []): (RoutedModelId | undefined)[] => {
  if (selection !== 'multi-ai-model') return Array.from({ length: count }, () => resolveSingleRoute(selection, difficulty));
  const verified = getVerifiedMixedRoutes(available);
  const participating = verified.filter(id => id !== DEFAULT_EXPRESSION_MODEL);
  const routes = participating.length ? vendorFirst(participating) : verified;
  return Array.from({ length: count }, (_, index) => routes.length ? routes[index % routes.length] : undefined);
};

export const SOFT_TIER_DOWNGRADE_MODEL: RoutedModelId = 'doubao-seed-1.6-flash';

export const isSoftTierDowngradeSource = (source: DialogueSource): boolean =>
  source.fallback && (source.model === SOFT_TIER_DOWNGRADE_MODEL || source.fallbackReason === 'soft-tier');

export const getMixedRouteCandidates = (assigned: RoutedModelId | undefined, verified: readonly RoutedModelId[]): RoutedModelId[] =>
  [...new Set(assigned && verified.includes(assigned) ? [assigned, ...verified] : verified)];

export const isVerifiedRemoteSource = (source: DialogueSource, verified: readonly RoutedModelId[]): source is DialogueSource & { model: RoutedModelId } =>
  source.model !== 'unknown'
  && source.model !== 'local'
  && source.model !== 'unavailable'
  && (verified.includes(source.model) || (verified.length > 0 &&
    (isSoftTierDowngradeSource(source) || source.fallbackReason === 'verified-backup')));

/** Accept the actual requested route, documented Gemini fallback, or soft-tier Doubao downgrade. */
export const validateDialogueSource = (
  requested: ExpressionRequestRoute,
  used: unknown,
  fallback: unknown,
  reason?: unknown,
  difficulty: Difficulty = 'normal',
): DialogueSource => {
  if (used === 'local-fallback' && fallback === true) {
    return reason === 'soft-tier' ? { ...LOCAL_DIALOGUE_SOURCE, fallbackReason: reason } : LOCAL_DIALOGUE_SOURCE;
  }
  const preferred = resolveSingleRoute(requested, difficulty);
  if (used === preferred && fallback === false) return { model: preferred, fallback: false };
  if (requested === 'deepseek-auto' && difficulty === 'hard' && used === 'deepseek-flash' &&
      fallback === true && reason === 'deepseek-auto') {
    return { model: 'deepseek-flash', fallback: true, fallbackReason: reason };
  }
  if ((requested === 'gemini-3.6-flash' || requested === 'gemini-3.8-flash') && used === 'gemini-2.5-flash' && fallback === true) {
    return reason === 'verified-backup'
      ? { model: 'gemini-2.5-flash', fallback: true, fallbackReason: reason }
      : { model: 'gemini-2.5-flash', fallback: true };
  }
  if (requested !== SOFT_TIER_DOWNGRADE_MODEL && used === SOFT_TIER_DOWNGRADE_MODEL && fallback === true) {
    return { model: SOFT_TIER_DOWNGRADE_MODEL, fallback: true };
  }
  return { model: 'unknown', fallback: false };
};

export const getPlayerModelBadge = (player: Pick<Player, 'aiAssignedModel' | 'aiDialogueSource'>): string => {
  const assigned = player.aiAssignedModel && getExpressionModel(player.aiAssignedModel).label;
  const source = player.aiDialogueSource;
  if (!source) return assigned ?? 'AI player';
  // Template lines keep a neutral badge: no model is credited and no
  // "local fallback" label is shown; the source record itself stays 'local'.
  if (source.model === 'local') return 'AI player';
  if (source.model === 'unavailable') return 'Dialogue unavailable';
  if (source.model === 'unknown') return 'Unverified dialogue source';
  return getExpressionModel(source.model).label;
};
