/**
 * Keyboard and focus logic for the atoms, kept as plain functions so it can be
 * tested without a DOM. Tab wrapping reuses AccessibleDialog's helper.
 */
import { getFocusLoopTarget } from '../components/AccessibleDialog';

export const cx = (...parts: Array<string | false | null | undefined>): string =>
  parts.filter(Boolean).join(' ');

/** 'horizontal' for tabs (←/→); 'both' for radio groups (←/→ and ↑/↓). */
export type RovingOrientation = 'horizontal' | 'both';

/**
 * Where focus moves in a roving-tabindex group, or null when the key does not
 * move it. Arrows wrap; Home and End jump to the ends.
 */
export const rovingIndex = (
  key: string,
  current: number,
  count: number,
  orientation: RovingOrientation = 'horizontal',
): number | null => {
  if (count <= 0) return null;
  const from = current >= 0 && current < count ? current : 0;
  const next = (step: number) => (from + step + count) % count;
  switch (key) {
    case 'ArrowRight': return next(1);
    case 'ArrowLeft': return next(-1);
    case 'ArrowDown': return orientation === 'both' ? next(1) : null;
    case 'ArrowUp': return orientation === 'both' ? next(-1) : null;
    case 'Home': return 0;
    case 'End': return count - 1;
    default: return null;
  }
};

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export const getFocusable = (container: HTMLElement): HTMLElement[] =>
  Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(element => (
    !element.hidden
    && element.getAttribute('aria-hidden') !== 'true'
    && element.getClientRects().length > 0
  ));

export type DrawerKeyAction<T> = { type: 'close' } | { type: 'focus'; target: T | null } | null;

/** Escape closes; Tab and Shift+Tab wrap inside the drawer. */
export const drawerKeyAction = <T,>(
  key: string,
  shiftKey: boolean,
  focusable: readonly T[],
  current: T | null,
): DrawerKeyAction<T> => {
  if (key === 'Escape') return { type: 'close' };
  if (key !== 'Tab') return null;
  const target = getFocusLoopTarget(focusable, current, shiftKey);
  return target === undefined ? null : { type: 'focus', target };
};

interface KeyEventLike {
  key: string;
  shiftKey: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

interface Focusable { focus(): void }

/** Applies drawerKeyAction to a real key event. Returns true when it acted. */
export const handleDrawerKey = <T extends Focusable>(
  event: KeyEventLike,
  focusable: readonly T[],
  current: T | null,
  panel: Focusable,
  onClose: () => void,
): boolean => {
  const action = drawerKeyAction(event.key, event.shiftKey, focusable, current);
  if (!action) return false;
  event.preventDefault();
  if (action.type === 'close') {
    event.stopPropagation();
    onClose();
  } else {
    (action.target ?? panel).focus();
  }
  return true;
};

interface Returnable extends Focusable { isConnected: boolean }

/** The trigger gets focus back: an explicit return target first, else whatever had focus before. */
export const focusReturnTarget = <T extends Returnable>(
  explicit: T | null | undefined,
  previous: T | null | undefined,
): T | null => {
  if (explicit?.isConnected) return explicit;
  if (previous?.isConnected) return previous;
  return null;
};

export const restoreFocus = <T extends Returnable>(
  explicit: T | null | undefined,
  previous: T | null | undefined,
): T | null => {
  const target = focusReturnTarget(explicit, previous);
  target?.focus();
  return target;
};

/**
 * Drawer close: return focus unless the close is a navigation (the caller's
 * shouldReturnFocus answered false), where the new page takes focus itself.
 */
export const restoreFocusOnClose = <T extends Returnable>(
  shouldReturn: boolean | undefined,
  explicit: T | null | undefined,
  previous: T | null | undefined,
): T | null => (shouldReturn === false ? null : restoreFocus(explicit, previous));
