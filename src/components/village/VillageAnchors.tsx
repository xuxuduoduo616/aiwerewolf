import React, { useEffect, useRef, useState } from 'react';
import { INK_SCENES } from '../../scene/inkSceneConfig';
import { Plaque } from '../../ui';
import { readFirstVisitCue } from './villageCue';
import {
  ANCHOR_MIN_WIDTH,
  layoutVillageAnchors,
  moonHitArea,
  type AnchorPlacement,
  type Size,
  type VillagePlaceId,
} from './villageGeometry';

export interface VillageAnchorPlace {
  id: VillagePlaceId;
  name: string;
  glyph: string;
}

export interface VillageAnchorsProps {
  places: readonly VillageAnchorPlace[];
  onOpenPlace: (id: VillagePlaceId) => void;
  onToggleVillageTime: () => void;
  /** Finished matches on the account; any at all hides the first-visit cue. */
  recordCount?: number;
}

const LOBBY_FOCAL = INK_SCENES.lobby.desktopFocal;

interface SceneLayout {
  view: Size;
  anchors: AnchorPlacement[];
}

const px = (value: number) => `${Math.round(value)}px`;

const measure = (scene: HTMLElement | null): SceneLayout => {
  const view = { width: window.innerWidth, height: window.innerHeight };
  const column = scene?.closest('.village-home')?.querySelector('.village-column');
  const columnRight = column ? column.getBoundingClientRect().right : view.width * (5 / 12);
  return { view, anchors: layoutVillageAnchors({ view, focal: LOBBY_FOCAL, columnRight }) };
};

/**
 * The lamps and plaques hung on the painted buildings, and the clickable moon.
 *
 * Pointer-only on purpose: the legend in the liubai column carries the same
 * three places with their accessible names, so the painting never doubles
 * them for keyboards or screen readers. Focusing a legend row lights its lamp
 * here through CSS (`:has`), so keyboard players still see where it is.
 */
const VillageAnchors: React.FC<VillageAnchorsProps> = ({ places, onOpenPlace, onToggleVillageTime, recordCount = 0 }) => {
  const sceneRef = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<SceneLayout | null>(null);
  const [cue, setCue] = useState(false);

  // Account records can arrive after the village mounts, so the cue follows the count.
  useEffect(() => {
    setCue(readFirstVisitCue(recordCount));
  }, [recordCount]);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setLayout(measure(sceneRef.current)));
    };
    update();
    window.addEventListener('resize', update, { passive: true });
    const column = sceneRef.current?.closest('.village-home')?.querySelector('.village-column');
    const observer = typeof ResizeObserver === 'function' && column ? new ResizeObserver(update) : null;
    if (observer && column) observer.observe(column);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', update);
      observer?.disconnect();
    };
  }, []);

  const wide = layout != null && layout.view.width >= ANCHOR_MIN_WIDTH;
  const moon = wide ? moonHitArea(layout.view, LOBBY_FOCAL) : null;

  return (
    <div ref={sceneRef} className="village-scene" aria-hidden="true">
      <div className="village-scene__drift">
        {moon && (
          <button
            type="button"
            className="village-moon"
            tabIndex={-1}
            onClick={onToggleVillageTime}
            style={{ '--moon-x': px(moon.x), '--moon-y': px(moon.y), '--moon-r': px(moon.radius) } as React.CSSProperties}
          />
        )}
        {wide && layout.anchors.filter(anchor => anchor.visible).map(anchor => {
          const place = places.find(item => item.id === anchor.id);
          if (!place) return null;
          return (
            <div
              key={anchor.id}
              className="village-anchor"
              data-place={anchor.id}
              data-align={anchor.align}
              data-cue={anchor.id === 'terrace' && cue ? 'true' : undefined}
              style={{ '--ax': px(anchor.x), '--ay': px(anchor.y) } as React.CSSProperties}
            >
              <span className="village-anchor__pool" />
              <span className="village-anchor__lamp" />
              <Plaque
                className="village-anchor__plaque"
                glyph={place.glyph}
                name={place.name}
                tabIndex={-1}
                onClick={() => onOpenPlace(anchor.id)}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default VillageAnchors;
