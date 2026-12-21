import { useEffect, useRef } from 'react';

type EscapeKeyEvent = Pick<KeyboardEvent, 'key' | 'defaultPrevented' | 'isComposing'>;

/**
 * Esc leaves a village place. Dialogs inside it (AccessibleDialog) handle Esc
 * first in the capture phase and stop it, and an IME composition keeps its Esc.
 */
export const shouldLeaveOnEscape = (event: EscapeKeyEvent): boolean =>
  event.key === 'Escape' && !event.defaultPrevented && !event.isComposing;

/** Calls the latest `onEscape` whenever Esc reaches the window. */
export const useEscapeKey = (onEscape: () => void): void => {
  const latest = useRef(onEscape);
  latest.current = onEscape;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (shouldLeaveOnEscape(event)) latest.current();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);
};
