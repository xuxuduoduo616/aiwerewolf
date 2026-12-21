import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { readMotionAllowed } from './village/villageCue';
import { inPlacePortal } from './village/placePortal';
import '../styles/village/polish.css';

interface Props {
  label?: string;
  /** Inside the shell: keep the shell chrome and only fill the content area. */
  inline?: boolean;
}

/** On-theme placeholder for lazy screens (never a white flash). */
const ScreenFallback: React.FC<Props> = ({ label = 'Loading...', inline = false }) => (
  <div className={inline ? 'screen-fallback screen-fallback--inline' : 'screen-fallback'} role="status" aria-live="polite">
    <Loader2 className="screen-fallback-spinner animate-spin" aria-hidden="true" />
    <span>{label}</span>
  </div>
);

/** Longest the curtain may stay mounted: --dur-panel (280 ms) plus a margin for a slow first paint. */
export const CURTAIN_MAX_MS = 700;

/**
 * Mount-only ink unveil into the village: one paper-coloured sheet that lifts
 * (opacity only, --dur-panel) and removes itself. It portals to
 * document.body at --z-curtain so it covers the HUD and the places, which
 * also portal there, at every width. The lift starts with the shell's
 * first frame: a CSS animation on the compositor, so the village's own
 * start-up work (WebGL, particles) cannot hold it back as a scripted start did.
 * Pointer-transparent and decorative; none at all under reduced motion.
 */
export const ScreenCurtain: React.FC<{ motion?: boolean }> = ({ motion }) => {
  const [enabled] = useState(() => motion ?? readMotionAllowed());
  const [done, setDone] = useState(!enabled);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return undefined;
    const fallback = window.setTimeout(() => setDone(true), CURTAIN_MAX_MS);
    return () => window.clearTimeout(fallback);
  }, [enabled]);

  if (done) return null;
  return inPlacePortal(
    <div
      className="ink-curtain"
      aria-hidden="true"
      onAnimationEnd={() => setDone(true)}
    />,
  );
};

export default ScreenFallback;
