import { useEffect, useState } from 'react';

/**
 * The player's motion choice wins over the system: html[data-motion='reduced']
 * always reduces, html[data-motion='full'] always animates, and anything else
 * follows prefers-reduced-motion (DESIGN.md §7).
 */
export const resolveReducedMotion = (attribute: string | null | undefined, systemReduces: boolean): boolean => {
  if (attribute === 'reduced') return true;
  if (attribute === 'full') return false;
  return systemReduces;
};

const QUERY = '(prefers-reduced-motion: reduce)';

const readNow = (): boolean => {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  const system = typeof window.matchMedia === 'function' && window.matchMedia(QUERY).matches;
  return resolveReducedMotion(document.documentElement.getAttribute('data-motion'), system);
};

/** Live reduced-motion state: follows both the media query and html[data-motion]. */
export const useMotionReduced = (): boolean => {
  const [reduced, setReduced] = useState(readNow);
  useEffect(() => {
    const update = () => setReduced(readNow());
    update();
    const media = typeof window.matchMedia === 'function' ? window.matchMedia(QUERY) : null;
    media?.addEventListener('change', update);
    const observer = typeof MutationObserver !== 'undefined' ? new MutationObserver(update) : null;
    observer?.observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] });
    return () => {
      media?.removeEventListener('change', update);
      observer?.disconnect();
    };
  }, []);
  return reduced;
};
