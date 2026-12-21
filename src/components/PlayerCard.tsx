import React from 'react';
import { getPlayerModelBadge } from '../ai/modelRouting';
import { Player, Role } from '../types';
import { Mic, Check } from 'lucide-react';
import { Seal } from '../ui';
import type { SkinProduct } from '../economy/catalog';
import { WuxiaAvatar, type WuxiaAvatarFrame } from './WuxiaAvatar';

interface PlayerCardProps {
  player: Player;
  isMe: boolean;
  revealRole: boolean;
  onClick: () => void;
  isSelected?: boolean;
  isSpeaking?: boolean;
  hasSpoken?: boolean;
  compact?: boolean;
  customBadge?: React.ReactNode;
  isWolfTeammate?: boolean;
  equippedSkin?: SkinProduct | null;
  equippedFrame?: WuxiaAvatarFrame | null;
}

const ROLE_LABELS_EN: Record<Role, string> = {
  [Role.WEREWOLF]: 'Werewolf',
  [Role.VILLAGER]: 'Villager',
  [Role.SEER]: 'Seer',
  [Role.WITCH]: 'Witch',
  [Role.HUNTER]: 'Hunter',
  [Role.IDIOT]: 'Idiot',
};

/** Role seal glyphs: roles are marked with seals, not stock icons (DESIGN.md §1, §12). */
export const ROLE_GLYPHS: Record<Role, string> = {
  [Role.WEREWOLF]: '狼',
  [Role.SEER]: '卜',
  [Role.WITCH]: '巫',
  [Role.HUNTER]: '猎',
  [Role.IDIOT]: '痴',
  [Role.VILLAGER]: '民',
};

const AIModelBadge = ({ label }: { label: string }) => {
  return (
    <span title={label} role="img" aria-label={label} data-model-badge className="game-seat-card__model">
      {label}
    </span>
  );
};

export const PlayerCard: React.FC<PlayerCardProps> = ({
  player,
  isMe,
  revealRole,
  onClick,
  isSelected,
  isSpeaking,
  hasSpoken,
  compact,
  customBadge,
  isWolfTeammate,
  equippedSkin,
  equippedFrame,
}) => {
  const showRole = revealRole || isMe || player.isRevealed;

  const stateClasses = [
    'game-seat-card',
    compact ? 'game-seat-card--compact' : '',
    player.isAlive ? '' : 'is-out',
    isSelected ? 'is-selected' : '',
    isSpeaking ? 'is-speaking speaking-ring' : '',
    hasSpoken && player.isAlive && !isSpeaking ? 'has-spoken' : '',
  ].filter(Boolean).join(' ');

  return (
    <button type="button" onClick={onClick} className={stateClasses}>
      <div className="game-seat-card__number">{player.id}</div>

      {!player.canVote && player.isAlive && (
        <div className="game-seat-card__no-vote">No Vote</div>
      )}

      <div className="game-seat-card__portrait">
        {isMe ? (
          <WuxiaAvatar
            skin={equippedSkin}
            frame={equippedFrame}
            size={compact ? 'seat-compact' : 'seat'}
            alt={equippedSkin ? `${player.name} wearing ${equippedSkin.name}` : player.name}
            userAuthoredAlt
          />
        ) : (
          <WuxiaAvatar
            src={player.avatarUrl}
            size={compact ? 'seat-compact' : 'seat'}
            alt={player.name}
            userAuthoredAlt
          />
        )}
        {customBadge && <div className="game-seat-card__custom">{customBadge}</div>}
        {isWolfTeammate && (
          <div className="game-seat-card__teammate">
            <span role="img" title="Werewolf teammate" aria-label="Werewolf teammate">wolf</span>
          </div>
        )}
        {!player.isAlive && (
          <div className="game-seat-card__out-veil" aria-hidden="true" />
        )}
        {isSpeaking && (
          <div className="game-seat-card__marker game-seat-card__marker--speaking">
            <Mic aria-hidden="true" />
          </div>
        )}
        {hasSpoken && player.isAlive && !isSpeaking && (
          <div className="game-seat-card__marker" aria-label="Finished speaking">
            <Check aria-hidden="true" />
          </div>
        )}
      </div>

      <div className="game-seat-card__caption">
        <div className="game-seat-card__name">
          {isMe ? 'You' : <span data-ui-copy-category="USER_AUTHORED" data-ui-copy-allow="USER_PLAYER_NAME">{player.name}</span>}
          {isMe && player.role === Role.WEREWOLF && (
            <Seal glyph={ROLE_GLYPHS[Role.WEREWOLF]} label="I am a werewolf" tone="paper" size="xs" />
          )}
        </div>

        {!isMe && !player.isHuman && player.isAlive && <AIModelBadge label={getPlayerModelBadge(player)} />}

        {showRole && (
          <div className="game-seat-card__role" data-wolf={player.role === Role.WEREWOLF || undefined}>
            <Seal glyph={ROLE_GLYPHS[player.role]} tone={player.role === Role.WEREWOLF ? 'ink' : 'paper'} size="xs" />
            <span>{ROLE_LABELS_EN[player.role]}</span>
          </div>
        )}

        {!player.isAlive && (
          <div className="game-seat-card__out">OUT</div>
        )}
      </div>
    </button>
  );
};
