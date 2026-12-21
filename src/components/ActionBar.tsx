import React from 'react';
import { Seal } from '../ui';
import { GamePhase, NightState, Player, Role } from '../types';
import { canWitchSelfSave } from '../gameEngine';
import type { DisplayLanguage } from '../i18n';

export type ActionLabelKey =
  | 'KILL'
  | 'CHECK'
  | 'SAVE'
  | 'POISON'
  | 'PASS'
  | 'SHOOT'
  | 'VOTE'
  | 'NO_VOTE';

const ACTION_LABELS: Record<ActionLabelKey, string> = {
  KILL: 'KILL',
  CHECK: 'CHECK',
  SAVE: 'SAVE',
  POISON: 'POISON',
  PASS: 'PASS',
  SHOOT: 'SHOOT',
  VOTE: 'VOTE',
  NO_VOTE: 'NO VOTE',
};

export const actionLabel = (key: ActionLabelKey, _language: DisplayLanguage): string =>
  ACTION_LABELS[key];

/** Visible text in sentence case (DESIGN.md §4); the accessible name keeps actionLabel. */
const shownLabel = (key: ActionLabelKey, language: DisplayLanguage): string => {
  const label = actionLabel(key, language);
  return label.charAt(0) + label.slice(1).toLowerCase();
};

/**
 * Single eligibility predicate for the human Witch SAVE button.
 * Self-save is permitted ONLY on Night 1 (`roundCount <= 1`).
 */
export const canHumanWitchSave = ({
  me,
  witchStatus,
  nightState,
  roundCount = 1,
}: {
  me?: Pick<Player, 'id' | 'role' | 'isAlive'>;
  witchStatus: { hasSave: boolean; hasPoison: boolean };
  nightState: Pick<NightState, 'wolfKillId'>;
  roundCount?: number;
}): boolean => {
  if (!me?.isAlive || me.role !== Role.WITCH || !witchStatus.hasSave) return false;
  return canWitchSelfSave(Math.max(1, roundCount), me.id, nightState.wolfKillId);
};

/** Decorative seal glyphs for the actions (DESIGN.md §1: seals, not stock icons). */
const ActionSeal = ({ glyph }: { glyph: string }) => (
  <Seal glyph={glyph} tone="paper" size="xs" className="action-button__seal" />
);

const ActionBar = ({
  phase,
  me,
  selectedPlayer,
  isProcessingAI,
  witchStatus,
  nightState,
  roundCount = 1,
  onAction,
  onVoteSkip,
  onWitchSave,
  onWitchSkip,
  onSkipWolfChat,
}: {
  phase: GamePhase;
  me?: Player;
  selectedPlayer?: Player;
  isProcessingAI: boolean;
  witchStatus: { hasSave: boolean; hasPoison: boolean };
  nightState: NightState;
  roundCount?: number;
  onAction: () => void;
  onVoteSkip: () => void;
  onWitchSave: () => void;
  onWitchSkip: () => void;
  onSkipWolfChat?: () => void;
}) => {
  const language: DisplayLanguage = 'en';
  const selectedAlive = Boolean(selectedPlayer?.isAlive);
  const selectedOther = selectedAlive && selectedPlayer?.id !== me?.id;
  const canSave = canHumanWitchSave({ me, witchStatus, nightState, roundCount });

  return (
    <div className="mt-4 flex flex-wrap gap-2">
      {phase === GamePhase.NIGHT_WEREWOLVES && me?.role === Role.WEREWOLF && (
        nightState.wolfKillId === null
          ? <button aria-label={actionLabel('KILL', language)} onClick={onAction} disabled={!me.isAlive || isProcessingAI || !selectedAlive} className="action-button danger"><ActionSeal glyph="杀" />{shownLabel('KILL', language)}</button>
          : <button type="button" onClick={onSkipWolfChat} disabled={!me.isAlive || isProcessingAI} className="action-button muted">Skip night chat</button>
      )}
      {phase === GamePhase.NIGHT_SEER && me?.role === Role.SEER && (
        <button aria-label={actionLabel('CHECK', language)} onClick={onAction} disabled={isProcessingAI || !selectedOther} className="action-button"><ActionSeal glyph="卜" />{shownLabel('CHECK', language)}</button>
      )}
      {phase === GamePhase.NIGHT_WITCH && me?.role === Role.WITCH && (
        <>
          <button aria-label={actionLabel('SAVE', language)} onClick={onWitchSave} disabled={isProcessingAI || !canSave} className="action-button"><ActionSeal glyph="救" />{shownLabel('SAVE', language)}</button>
          <button aria-label={actionLabel('POISON', language)} onClick={onAction} disabled={isProcessingAI || !witchStatus.hasPoison || !selectedOther} className="action-button danger"><ActionSeal glyph="毒" />{shownLabel('POISON', language)}</button>
          <button aria-label={actionLabel('PASS', language)} onClick={onWitchSkip} disabled={isProcessingAI} className="action-button muted">{shownLabel('PASS', language)}</button>
        </>
      )}
      {phase === GamePhase.DAY_HUNTER_SHOT && (
        <button aria-label={actionLabel('SHOOT', language)} onClick={onAction} disabled={isProcessingAI || !selectedOther} className="action-button danger"><ActionSeal glyph="射" />{shownLabel('SHOOT', language)}</button>
      )}
      {phase === GamePhase.DAY_VOTING && (
        <>
          <button aria-label={actionLabel('VOTE', language)} onClick={onAction} disabled={isProcessingAI || !selectedAlive || !me?.isAlive || !me.canVote} className="action-button"><ActionSeal glyph="票" />{shownLabel('VOTE', language)}</button>
          {!me?.canVote && <button aria-label={actionLabel('NO_VOTE', language)} onClick={onVoteSkip} disabled={isProcessingAI} className="action-button muted">{shownLabel('NO_VOTE', language)}</button>}
        </>
      )}
    </div>
  );
};

export default ActionBar;
