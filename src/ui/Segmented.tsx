import React, { useRef } from 'react';
import { cx, rovingIndex } from './focus';
import './ui.css';

export interface SegmentedOption<V extends string = string> {
  value: V;
  label: React.ReactNode;
}

export interface SegmentedProps<V extends string = string> {
  /** Accessible name for the group. */
  label: string;
  options: readonly SegmentedOption<V>[];
  value: V;
  onChange: (value: V) => void;
  className?: string;
}

/** A radio group drawn as one strip. Arrow keys move and select; one tab stop. */
export function Segmented<V extends string = string>({ label, options, value, onChange, className }: SegmentedProps<V>) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const checked = options.findIndex(option => option.value === value);
  const tabStop = Math.max(0, checked);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const next = rovingIndex(event.key, tabStop, options.length, 'both');
    if (next === null) return;
    event.preventDefault();
    refs.current[next]?.focus();
    if (next !== checked) onChange(options[next].value);
  };

  return (
    <div role="radiogroup" aria-label={label} className={cx('ui-segmented', className)} onKeyDown={onKeyDown}>
      {options.map((option, index) => (
        <button
          key={option.value}
          ref={element => { refs.current[index] = element; }}
          type="button"
          role="radio"
          aria-checked={index === checked}
          tabIndex={index === tabStop ? 0 : -1}
          className="ui-segmented__option"
          onClick={() => { if (index !== checked) onChange(option.value); }}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
