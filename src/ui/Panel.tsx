import React from 'react';
import { cx } from './focus';
import './ui.css';

export type PanelTone = 'paper' | 'raised';

export type PanelProps<E extends React.ElementType = 'div'> = {
  as?: E;
  tone?: PanelTone;
  className?: string;
  children?: React.ReactNode;
} & Omit<React.ComponentPropsWithoutRef<E>, 'as' | 'className' | 'children'>;

/** A sheet of paper: square, hairline edge, no glass. */
export function Panel<E extends React.ElementType = 'div'>({
  as,
  tone = 'paper',
  className,
  children,
  ...rest
}: PanelProps<E>) {
  const Component: React.ElementType = as ?? 'div';
  return (
    <Component {...rest} className={cx('ui-panel', `ui-panel--${tone}`, className)}>
      {children}
    </Component>
  );
}
