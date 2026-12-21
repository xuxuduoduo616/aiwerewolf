import React, { forwardRef, useId } from 'react';
import { cx } from './focus';
import './ui.css';

export type ButtonVariant = 'seal' | 'ink' | 'text';
export type ButtonSize = 'md' | 'lg';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** seal: the one primary action per view. ink: secondary. text: tertiary. */
  variant?: ButtonVariant;
  size?: ButtonSize;
  /**
   * A quieter second line. It describes the button (aria-describedby) but is
   * kept out of its name, so "Start Game" stays "Start Game" for players and tests.
   */
  sub?: React.ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'ink', size = 'md', sub, className, children, type = 'button', ...rest },
  ref,
) {
  const subId = `ui-button-sub-${useId().replace(/:/g, '')}`;
  const describedBy = cx(rest['aria-describedby'], sub != null && subId) || undefined;
  return (
    <button
      {...rest}
      ref={ref}
      type={type}
      aria-describedby={describedBy}
      className={cx('ui-button', `ui-button--${variant}`, `ui-button--${size}`, className)}
    >
      <span className="ui-button__label ui-brush">{children}</span>
      {sub != null && <span id={subId} className="ui-button__sub" aria-hidden="true">{sub}</span>}
    </button>
  );
});
