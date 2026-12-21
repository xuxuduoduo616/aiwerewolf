import React, { useLayoutEffect, useRef } from 'react';
import { measureBannerSpot } from '../motion/bannerSpot';
import type { PhaseCue, TimeOfDay } from '../motion/phaseCues';

interface Props {
  timeOfDay: TimeOfDay;
  cue: (PhaseCue & { id: number }) | null;
}

/**
 * Day/night veil plus the transient phase banner. Both layers are fixed,
 * pointer-transparent, and animate opacity/transform only so they stay on
 * the compositor even above blurred panels. The banner is placed once, when
 * its cue appears: in the middle of the round table, or on the header band.
 */
const PhaseAtmosphere: React.FC<Props> = ({ timeOfDay, cue }) => {
  const regionRef = useRef<HTMLDivElement>(null);
  const cueId = cue?.id ?? null;

  useLayoutEffect(() => {
    const region = regionRef.current;
    if (!region || cueId === null) return;
    const spot = measureBannerSpot();
    if (!spot) return;
    region.style.setProperty('--banner-x', `${spot.x}px`);
    region.style.setProperty('--banner-y', `${spot.y}px`);
    region.style.setProperty('--banner-width', `${spot.width}px`);
    region.dataset.place = spot.place;
  }, [cueId]);

  return (
    <>
      <div className="phase-veil" data-time={timeOfDay} aria-hidden="true" />
      <div ref={regionRef} className="phase-banner-region" role="status" aria-live="polite">
        {cue && (
          <div key={cue.id} className={`phase-banner phase-banner--${cue.kind}`}>
            <strong>{cue.title}</strong>
            <span>{cue.subtitle}</span>
          </div>
        )}
      </div>
    </>
  );
};

export default PhaseAtmosphere;
