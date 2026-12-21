import React, { forwardRef } from 'react';
import { cx } from './focus';
import './ui.css';

export interface IconButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'children'> {
  /** Accessible name; also shown as a tooltip on fine-pointer hover. */
  label: string;
  /** The icon. It is decorative; the label names the button. */
  children: React.ReactNode;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, children, className, type = 'button', ...rest },
  ref,
) {
  return (
    <button {...rest} ref={ref} type={type} aria-label={label} className={cx('ui-icon-button', className)}>
      <span className="ui-icon-button__icon" aria-hidden="true">{children}</span>
      <span className="ui-icon-button__tip" aria-hidden="true">{label}</span>
    </button>
  );
});
