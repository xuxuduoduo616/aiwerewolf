import { useEffect } from 'react';
import { readMotionAllowed } from './villageCue';

/** Custom properties (−1..1) that village.css turns into transform-only drift. */
export const PARALLAX_X = '--village-px';
export const PARALLAX_Y = '--village-py';

/** Pointer position as −1..1 from the viewport centre, clamped. */
export const pointerToParallax = (clientX: number, clientY: number, width: number, height: number) => {
  const clamp = (value: number) => Math.max(-1, Math.min(1, value));
  return {
    x: clamp((clientX / Math.max(width, 1) - 0.5) * 2),
    y: clamp((clientY / Math.max(height, 1) - 0.5) * 2),
  };
};

/**
 * 2.5D depth on the village: the pointer drifts the foreground pine and bamboo
 * up to 12px and the painting (with its lamps) up to 4px. rAF-throttled, fine
 * pointers only, and off whenever motion is reduced. Renders nothing.
 */
const VillageParallax = (): null => {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const fine = window.matchMedia('(hover: hover) and (pointer: fine)');
    const root = document.documentElement;
    let frame = 0;
    let latest = { x: 0, y: 0 };
    const write = () => {
      frame = 0;
      root.style.setProperty(PARALLAX_X, latest.x.toFixed(3));
      root.style.setProperty(PARALLAX_Y, latest.y.toFixed(3));
    };
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      latest = fine.matches && readMotionAllowed()
        ? pointerToParallax(event.clientX, event.clientY, window.innerWidth, window.innerHeight)
        : { x: 0, y: 0 };
      if (!frame) frame = requestAnimationFrame(write);
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      cancelAnimationFrame(frame);
      root.style.removeProperty(PARALLAX_X);
      root.style.removeProperty(PARALLAX_Y);
    };
  }, []);
  return null;
};

export default VillageParallax;
