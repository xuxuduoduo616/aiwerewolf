import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { acquireDocumentScrollLock, closeOnBackdropMouseDown } from '../components/AccessibleDialog';
import { cx, getFocusable, handleDrawerKey, restoreFocusOnClose } from './focus';
import { IconButton } from './IconButton';
import './ui.css';

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  children: React.ReactNode;
  closeLabel?: string;
  /** Gets focus back on close. Defaults to whatever had focus when the drawer opened. */
  returnFocusRef?: React.RefObject<HTMLElement>;
  /** Focused on open. Defaults to the first focusable element. */
  initialFocusRef?: React.RefObject<HTMLElement>;
  className?: string;
  /**
   * Asked when the drawer closes. Return false when the close is a navigation
   * that moves focus elsewhere (a new page), so focus is not pulled back.
   */
  shouldReturnFocus?: () => boolean;
}

/**
 * A paper panel from the right edge over a still scene. Interactive on the
 * first frame; it only slides --panel-shift and fades within --dur-panel.
 * Esc closes, Tab stays inside, focus returns to the trigger.
 */
export const Drawer: React.FC<DrawerProps> = ({
  open,
  onClose,
  title,
  children,
  closeLabel = 'Close',
  returnFocusRef,
  initialFocusRef,
  className,
  shouldReturnFocus,
}) => {
  const titleId = `ui-drawer-title-${useId().replace(/:/g, '')}`;
  const panelRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const shouldReturnFocusRef = useRef(shouldReturnFocus);
  shouldReturnFocusRef.current = shouldReturnFocus;

  useEffect(() => {
    if (!open) return undefined;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const releaseScrollLock = acquireDocumentScrollLock(document.body.style);

    const panel = panelRef.current;
    if (panel) {
      const preferred = initialFocusRef?.current;
      (preferred && panel.contains(preferred) ? preferred : getFocusable(panel)[0] ?? panel).focus();
    }

    const onKeyDown = (event: KeyboardEvent) => {
      const current = panelRef.current;
      if (!current) return;
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      handleDrawerKey(event, getFocusable(current), active, current, () => onCloseRef.current());
    };
    const onFocusIn = (event: FocusEvent) => {
      const current = panelRef.current;
      if (!current || current.contains(event.target as Node)) return;
      (getFocusable(current)[0] ?? current).focus();
    };

    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('focusin', onFocusIn);
      releaseScrollLock();
      restoreFocusOnClose(shouldReturnFocusRef.current?.(), returnFocusRef?.current, previous);
    };
  }, [open, initialFocusRef, returnFocusRef]);

  if (!open) return null;

  const drawer = (
    <div className={cx('ui-drawer', className)}>
      <div className="ui-drawer__scrim" aria-hidden="true" onMouseDown={event => closeOnBackdropMouseDown(event, onClose)} />
      <section
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="ui-drawer__panel"
      >
        <header className="ui-drawer__header">
          <h2 id={titleId} className="ui-drawer__title">{title}</h2>
          <IconButton label={closeLabel} onClick={onClose}>
            <X />
          </IconButton>
        </header>
        <div className="ui-drawer__body">{children}</div>
      </section>
    </div>
  );

  // Server rendering (tests) has no document; the browser portals to <body>
  // so no ancestor transform or overflow can trap the fixed panel.
  return typeof document === 'undefined' ? drawer : createPortal(drawer, document.body);
};
