import React, { useEffect, useRef, useState } from 'react';
import {
  INK_FOREGROUND_LAYERS,
  resolveInkScene,
  scenePreview,
  type InkSceneId,
} from './inkSceneConfig';
import { InkWebGLRenderer } from './inkSceneShader';
import InkParticlesCanvas from './InkParticlesCanvas';
import { loadSceneImage } from './sceneLoading';
import { useDisplaySettings } from '../settings/displaySettings';
import '../styles/ink-world.css';

interface Props {
  sceneId: InkSceneId;
  className?: string;
}

// Honours both prefers-reduced-motion and the player's Motion setting.
export { useReducedMotion } from '../settings/displaySettings';
import { useReducedMotion } from '../settings/displaySettings';

/** Scenes whose painting drifts through CSS (village.css) rather than the shader. */
const CSS_PARALLAX_SCENES: ReadonlySet<InkSceneId> = new Set<InkSceneId>(['lobby']);

/**
 * Reusable dynamic Oriental ink-wash world backdrop.
 * Combines 2K concept art, WebGL localized wind/water/mist/moonlight shaders,
 * independent foreground botanical layers, and living ambient ink/petal particles.
 */
const InkWorldBackdrop: React.FC<Props> = ({ sceneId, className }) => {
  const { time } = useDisplaySettings();
  const spec = resolveInkScene(sceneId, time);
  const onPaper = time === 'day' && sceneId !== 'game-night';
  const inkedForeground = time === 'day' && sceneId === 'lobby';
  const reducedMotion = useReducedMotion();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<InkWebGLRenderer | null>(null);
  const [webglReady, setWebglReady] = useState(false);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const paintingReady = loadedSrc === spec.imageSrc;
  // The village lobby drifts as one CSS layer (painting, lamps, inked copy), so
  // the shader's own parallax stays at rest there to keep them in register.
  const shaderParallaxRef = useRef(true);
  shaderParallaxRef.current = !CSS_PARALLAX_SCENES.has(sceneId);

  // Initialize WebGL renderer once when motion is allowed.
  useEffect(() => {
    if (reducedMotion || typeof window === 'undefined') {
      setWebglReady(false);
      return undefined;
    }
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const renderer = InkWebGLRenderer.create(canvas, spec);
    if (!renderer) {
      setWebglReady(false);
      return undefined;
    }

    rendererRef.current = renderer;
    renderer.resize();
    renderer.setScene(spec, () => setWebglReady(true));
    renderer.start();

    const onResize = () => renderer.resize();
    // The box can change without a window resize (the village sheet on phones).
    const boxObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(onResize) : null;
    boxObserver?.observe(canvas);
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      if (!shaderParallaxRef.current) {
        renderer.setParallax(0, 0);
        return;
      }
      const nx = (event.clientX / Math.max(window.innerWidth, 1) - 0.5) * 2;
      const ny = (event.clientY / Math.max(window.innerHeight, 1) - 0.5) * 2;
      renderer.setParallax(nx, ny);
    };
    const onContextLost = (event: Event) => {
      event.preventDefault();
      setWebglReady(false);
    };

    window.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    canvas.addEventListener('webglcontextlost', onContextLost);

    return () => {
      window.removeEventListener('resize', onResize);
      boxObserver?.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      renderer.dispose();
      rendererRef.current = null;
      setWebglReady(false);
    };
    // Intentionally initialize once per reducedMotion toggle; scene swaps happen below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reducedMotion]);

  // Smoothly crossfade scenes without tearing down the WebGL context.
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    // Until the new texture is in, the canvas still shows the previous scene.
    setWebglReady(false);
    renderer.setScene(spec, () => setWebglReady(true));
  }, [spec]);

  // Warm adjacent scenes so page switches feel instant, but only once this one is
  // painted, and one at a time: they must not slow down the scene on screen.
  useEffect(() => {
    if (!paintingReady) return undefined;
    const targets: InkSceneId[] = sceneId === 'sign-in'
      ? ['lobby']
      : sceneId === 'lobby'
        ? ['match-setup', 'shop', 'profile', 'village']
        : sceneId === 'match-setup'
          ? ['game-night', 'game-day']
          : [];

    let cancelled = false;
    const warm = async () => {
      for (const id of targets) {
        if (cancelled) return;
        await loadSceneImage(resolveInkScene(id, time).imageSrc);
      }
    };
    void warm();
    return () => { cancelled = true; };
  }, [paintingReady, sceneId, time]);

  const objectPositionDesktop = `${Math.round(spec.desktopFocal[0] * 100)}% ${Math.round(spec.desktopFocal[1] * 100)}%`;
  const objectPositionMobile = `${Math.round(spec.mobileFocal[0] * 100)}% ${Math.round(spec.mobileFocal[1] * 100)}%`;

  return (
    <div
      className={className ? `ink-world ${className}` : 'ink-world'}
      data-ink-scene={sceneId}
      data-webgl-active={webglReady ? 'true' : 'false'}
      aria-hidden="true"
      style={{
        '--ink-fallback': spec.fallbackGradient,
        '--ink-scrim-opacity': String(spec.scrimOpacity),
        '--ink-focal-desktop': objectPositionDesktop,
        '--ink-focal-mobile': objectPositionMobile,
        '--ink-fg-opacity': String(spec.foreground.opacity),
      } as React.CSSProperties}
    >
      {/* Shared zero-footprint SVG dry-brush (feibai) edge filter for hero ink-wash typography */}
      <svg
        aria-hidden="true"
        width="0"
        height="0"
        style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden', pointerEvents: 'none' }}
      >
        <defs>
          <filter id="ink-brush-edge" x="-6%" y="-6%" width="112%" height="112%">
            <feTurbulence type="fractalNoise" baseFrequency="0.042" numOctaves="3" seed="7" result="inkNoise" />
            <feDisplacementMap in="SourceGraphic" in2="inkNoise" scale="1.35" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </defs>
      </svg>

      {/* Inline preview: the scene is there from the first frame, whatever the network does */}
      <img className="ink-world-preview" src={scenePreview(spec)} alt="" />

      {/* The painting, also the crisp reduced-motion / non-WebGL fallback. Keyed, so a
          switch never leaves the previous painting up while the next one loads. */}
      <img
        key={spec.imageSrc}
        className={`ink-world-still ink-world-painting${paintingReady ? ' is-ready' : ''}`}
        src={spec.imageSrc}
        alt=""
        decoding="async"
        onLoad={() => setLoadedSrc(spec.imageSrc)}
      />

      {/* GPU living shader layer (wind sway, cloth flutter, water ripples, FBM mist, moonlight) */}
      {!reducedMotion && (
        <canvas
          ref={canvasRef}
          className={`ink-world-webgl${webglReady ? ' is-ready' : ''}`}
        />
      )}

      {/* Village Day lobby: an inked copy of the painting, multiplied over the
          foreground only, so near things read dark and sharp and far things pale. */}
      {inkedForeground && paintingReady && (
        <img className="ink-world-inked" src={spec.imageSrc} alt="" decoding="async" />
      )}

      {/* Subtle ambient drifting CSS mist veil (enhances depth & supports non-WebGL fallback) */}
      <div className="ink-world-mist ink-world-mist--far" />
      <div className="ink-world-mist ink-world-mist--near" />

      {/* Independent transparent foreground botanical layers */}
      {spec.foreground.pineTop && (
        <img
          className="ink-world-layer ink-world-layer--pine"
          src={INK_FOREGROUND_LAYERS.pineTop}
          alt=""
          decoding="async"
        />
      )}
      {spec.foreground.bambooRight && (
        <img
          className="ink-world-layer ink-world-layer--bamboo"
          src={INK_FOREGROUND_LAYERS.bambooRight}
          alt=""
          decoding="async"
        />
      )}

      {/* Living ambient ink motes, bamboo leaves, plum petals, and lantern embers */}
      <InkParticlesCanvas profile={spec.particles} onPaper={onPaper} disabled={reducedMotion} />

      {/* Atmospheric Xuan-paper vignette & readability scrim */}
      <div className="ink-world-scrim" />
    </div>
  );
};

export default InkWorldBackdrop;
