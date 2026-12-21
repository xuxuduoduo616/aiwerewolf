import React from 'react';
import { cx } from './focus';
import './ui.css';

export type SealShape = 'square' | 'round';
export type SealTone = 'ink' | 'cinnabar' | 'paper';
/** xs 16 (inline tags on dense surfaces) / sm 24 / md 32 / lg 48. */
export type SealSize = 'xs' | 'sm' | 'md' | 'lg';

export interface SealProps {
  /** One or two CJK characters, e.g. 狼 or 观星. */
  glyph: string;
  /** Accessible name. Leave it out when the seal sits next to its own text. */
  label?: string;
  shape?: SealShape;
  /** cinnabar is the primary-action colour: one per view. */
  tone?: SealTone;
  size?: SealSize;
  className?: string;
}

export const Seal: React.FC<SealProps> = ({
  glyph,
  label,
  shape = 'square',
  tone = 'ink',
  size = 'md',
  className,
}) => {
  const pair = Array.from(glyph).length > 1;
  const a11y = label ? { role: 'img' as const, 'aria-label': label } : { 'aria-hidden': true as const };
  return (
    <span
      {...a11y}
      className={cx(
        'ui-seal',
        `ui-seal--${shape}`,
        `ui-seal--${tone}`,
        `ui-seal--${size}`,
        pair && 'ui-seal--pair',
        className,
      )}
    >
      <span className="ui-seal__glyph" lang="zh-Hans">{glyph}</span>
    </span>
  );
};
