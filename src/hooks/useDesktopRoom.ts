import { useEffect, useState } from 'react';

/** The match room's desktop breakpoint (game-responsive.css). */
export const DESKTOP_ROOM_QUERY = '(min-width: 1024px)';

const read = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(DESKTOP_ROOM_QUERY).matches;

/** Whether the match shows its desktop room; follows a resize. False without a browser. */
export const useDesktopRoom = (): boolean => {
  const [desktop, setDesktop] = useState(read);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia(DESKTOP_ROOM_QUERY);
    const update = () => setDesktop(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);
  return desktop;
};
