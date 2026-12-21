import React, { forwardRef, useId } from 'react';
import { cx } from './focus';
import { Seal } from './Seal';
import './ui.css';

export interface PlaqueProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'name'> {
  /** Place seal, e.g. 星 for the Star Terrace. */
  glyph: string;
  /** Place name; this is the button's accessible name. */
  name: React.ReactNode;
  /** One short line under the name; it describes the button. */
  sub?: React.ReactNode;
}

/** A place label hung on the painting. Hover and focus light it like a lantern. */
export const Plaque = forwardRef<HTMLButtonElement, PlaqueProps>(function Plaque(
  { glyph, name, sub, className, type = 'button', ...rest },
  ref,
) {
  const subId = `ui-plaque-sub-${useId().replace(/:/g, '')}`;
  const describedBy = cx(rest['aria-describedby'], sub != null && subId) || undefined;
  return (
    <button
      {...rest}
      ref={ref}
      type={type}
      aria-describedby={describedBy}
      className={cx('ui-plaque', className)}
    >
      <span className="ui-plaque__halo" aria-hidden="true" />
      <span className="ui-plaque__board">
        <Seal glyph={glyph} tone="ink" size="sm" />
        <span className="ui-plaque__text">
          <span className="ui-plaque__name ui-brush">{name}</span>
          {sub != null && <span id={subId} className="ui-plaque__sub" aria-hidden="true">{sub}</span>}
        </span>
      </span>
    </button>
  );
});
