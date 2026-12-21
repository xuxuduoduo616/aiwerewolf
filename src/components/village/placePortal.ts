import type React from 'react';
import { createPortal } from 'react-dom';

/**
 * Village places (Folk, Lodging) are panels over the whole painting, so they
 * render into document.body, above the shell's own stacking contexts, the way
 * the Drawer atom does. Without a document (server markup in tests) they
 * render in place.
 */
export const inPlacePortal = (node: React.ReactElement): React.ReactElement =>
  typeof document === 'undefined' ? node : createPortal(node, document.body) as React.ReactElement;
