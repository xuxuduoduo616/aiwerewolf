import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { DisplayLanguage } from '../i18n';
import { INTRO_EXIT_MS, startIntroInk } from '../intro/introInkEngine';
import { startIntroLandscape, type MistId, type RangeId } from '../intro/introLandscape';
import { createNightScene, type NightScene } from '../intro/nightScene';
import { resolveInkScene } from '../scene/inkSceneConfig';
import { loadSceneImage } from '../scene/sceneLoading';
import { useDisplaySettings, useReducedMotion } from '../settings/displaySettings';
import '../styles/intro.css';

interface Props {
  language: DisplayLanguage;
  /** Called once the exit animation has finished. */
  onEnter: () => void;
}

export const INTRO_COPY = {
  en: {
    eyebrow: 'Shadows of the Village',
    tagline: 'Night falls. Close your eyes.',
    enter: 'Enter the Village',
  },
  zh: {
    eyebrow: '村庄暗影',
    tagline: '天黑了，请闭眼。',
    enter: '进入村庄',
  },
} as const;

/** Two scrolls curling out of the frame line, joined by a lobe across the corner, and a trailing wisp. */
const CLOUD_LINE = 'M60 1.5H25a7.5 7.5 0 0 0 0 15a5.4 5.4 0 0 0 0-10.8a3.5 3.5 0 0 0 0 7a1.7 1.7 0 0 0 0-3.4'
  + 'M17.6 8.2C13 3.4 5.6 6 5.4 12.2C2.6 13.4 1.5 16 1.5 19V34'
  + 'M1.5 22a5.6 5.6 0 0 1 11.2 0a4 4 0 0 1-8 0a2.5 2.5 0 0 1 5 0'
  + 'M12.7 22.6C16 26.4 21 25.6 23.4 22.4C26.4 24.6 31 24 33 20.6M32.4 9C35 13.6 41 13.8 44 10.4C47 12.6 51 12.2 54 9.6';
const CLOUD_BODY = 'M27 1.5H25C19 1.5 17 5 17.6 8.2C13 3.4 5.6 6 5.4 12.2C2.6 13.4 1.5 16 1.5 19V24C2 28 4.4 27.6 7 27.6C10.4 27.6 12.4 25.4 12.7 22.6C16 26.4 21 25.6 23.4 22.4C26.4 24.6 31 24 33 20.6C31.6 17 32.4 13 32.4 9C32.4 5 30.4 1.5 27 1.5Z';

type InkMode = 'pending' | 'live' | 'static';

type Canvases = Partial<Record<RangeId | MistId | 'sea' | 'night' | 'moon' | 'cloud' | 'shade', HTMLCanvasElement | null>>;

/** An auspicious cloud (祥云) in inlaid line, for a corner of the door. Drawn for the top left; the styles turn it. One of them carries the dye all four are drawn in. */
const CloudCorner: React.FC<{ low?: boolean; dye?: boolean }> = ({ low, dye }) => (
  <svg className={`intro-cloud${low ? ' intro-cloud--low' : ''}`} viewBox="0 0 60 34" fill="none">
    {dye && (
      <linearGradient id="intro-cloud-silk" gradientUnits="userSpaceOnUse" x1="0" y1="34" x2="60" y2="0">
        <stop offset="0" className="intro-cloud-a" />
        <stop offset="0.28" className="intro-cloud-b" />
        <stop offset="0.48" className="intro-cloud-c" />
        <stop offset="0.66" className="intro-cloud-d" />
        <stop offset="1" className="intro-cloud-c" />
      </linearGradient>
    )}
    <path className="intro-cloud-body" d={CLOUD_BODY} />
    <path className="intro-cloud-line" d={CLOUD_LINE} />
  </svg>
);

/**
 * The first screen a new visitor sees: an ink-wash night under a hook of moon. A lamplit village
 * sleeps by a lake, in the crook of a mountain range that is a wolf asleep. When its lamps are out,
 * or the moon is touched, the mist rises until only two peaks stand clear, like ears. Above it hangs a living "AI WEREWOLF" wordmark that scatters and
 * regathers under the pointer. One action leads on to the login page.
 */
const IntroView: React.FC<Props> = ({ language, onEnter }) => {
  const copy = INTRO_COPY[language];
  const { time } = useDisplaySettings();
  const reducedMotion = useReducedMotion();
  const [inkMode, setInkMode] = useState<InkMode>('pending');
  const [leaving, setLeaving] = useState(false);
  const rootRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const canvases = useRef<Canvases>({});
  const nightRef = useRef<NightScene | null>(null);
  const paintedRef = useRef(false);
  /** Puts the living marks on a freshly painted landscape: moving, or as one still picture. */
  const lightRef = useRef<() => void>(() => undefined);
  const exitStartRef = useRef<number | null>(null);
  const exitTimerRef = useRef(0);
  const onEnterRef = useRef(onEnter);
  onEnterRef.current = onEnter;

  useEffect(() => {
    const canvas = canvasRef.current;
    const slot = slotRef.current;
    const root = rootRef.current;
    const { night: nightCanvas, moon } = canvases.current;
    if (!canvas || !slot || !root) return undefined;
    const night = nightCanvas && moon ? createNightScene(nightCanvas, root, moon) : null;
    nightRef.current = night;
    // Nothing moves: the lamps are lit, the mountain sleeps, the heading stands in for the ink.
    const beStill = () => {
      lightRef.current = () => night?.still();
      if (paintedRef.current) lightRef.current();
      setInkMode('static');
    };
    if (reducedMotion) { beStill(); return undefined; }
    lightRef.current = () => { night?.place(); night?.begin(performance.now()); };
    if (paintedRef.current) lightRef.current();
    setInkMode('pending');
    const stop = startIntroInk({
      canvas, slot, root, night,
      getExitStart: () => exitStartRef.current,
      onReady: () => setInkMode('live'),
    });
    if (!stop) { beStill(); return undefined; }
    return stop;
  }, [reducedMotion]);

  useEffect(() => {
    const { far, mid, near, front, high, valley, low, sea, moon, cloud, shade } = canvases.current;
    if (!far || !mid || !near || !front || !high || !valley || !low || !sea || !moon || !cloud || !shade) return undefined;
    return startIntroLandscape({
      moon, cloud, shade, sea,
      ranges: { far, mid, near, front },
      mists: { high, valley, low },
      onPainted: () => {
        paintedRef.current = true;
        lightRef.current();
      },
    });
  }, []);

  // Warm the next two backdrops, nearest first, so each paints at once.
  useEffect(() => {
    void loadSceneImage(resolveInkScene('sign-in', time).imageSrc)
      .then(() => loadSceneImage(resolveInkScene('lobby', time).imageSrc));
  }, [time]);

  useEffect(() => () => window.clearTimeout(exitTimerRef.current), []);

  const enter = useCallback(() => {
    if (exitStartRef.current !== null) return;
    exitStartRef.current = performance.now();
    setLeaving(true);
    exitTimerRef.current = window.setTimeout(() => onEnterRef.current(), reducedMotion ? 0 : INTRO_EXIT_MS);
  }, [reducedMotion]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target && target !== document.body && target.closest('button, a, input, select, textarea')) return;
      enter();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enter]);

  const layer = (id: keyof Canvases, className: string) => (
    <canvas ref={node => { canvases.current[id] = node; }} className={className} />
  );
  const range = (id: RangeId) => (
    <div className={`intro-parallax intro-parallax--${id}`}>
      {layer(id, `intro-range intro-range--${id}`)}
    </div>
  );
  const atDoor = (near: boolean) => () => nightRef.current?.welcome(near);

  return (
    <main
      ref={rootRef}
      className={`intro${leaving ? ' is-leaving' : ''}`}
      data-ink={inkMode}
      lang={language === 'zh' ? 'zh-CN' : 'en'}
    >
      <div className="intro-world" aria-hidden="true">
        <div className="intro-sky" />
        <div className="intro-parallax intro-parallax--moon">
          <div className="intro-moon">
            <div className="intro-moon-light">
              <span className="intro-moon-halo" />
              {layer('moon', 'intro-moon-disc')}
            </div>
            {layer('cloud', 'intro-moon-cloud')}
            {layer('shade', 'intro-moon-shade')}
          </div>
        </div>
        {range('far')}
        {layer('high', 'intro-mist intro-mist--high')}
        {range('mid')}
        <div className="intro-dusk" />
        {layer('sea', 'intro-mist intro-mist--sea')}
        {layer('valley', 'intro-mist intro-mist--valley')}
        {range('front')}
        {range('near')}
        {layer('night', 'intro-night')}
        {layer('low', 'intro-mist intro-mist--low')}
        <div className="intro-vignette" />
        <div className="intro-grain" />
      </div>

      <canvas ref={canvasRef} className="intro-ink" aria-hidden="true" />

      <header className="intro-nav">
        <span className="intro-wordmark"><b>AI</b> Werewolf</span>
      </header>

      <section className="intro-hero">
        <p className="intro-eyebrow">{copy.eyebrow}</p>
        <div ref={slotRef} className="intro-title-slot">
          <h1 className="intro-title">AI Werewolf</h1>
        </div>
        <p className="intro-tagline">{copy.tagline}</p>
        <div className="intro-actions">
          <button
            type="button"
            className="intro-enter"
            onClick={enter}
            disabled={leaving}
            onPointerEnter={atDoor(true)}
            onPointerLeave={atDoor(false)}
            onFocus={atDoor(true)}
            onBlur={atDoor(false)}
          >
            <span className="intro-enter-light" aria-hidden="true" />
            <span className="intro-enter-leaf intro-enter-leaf--left" aria-hidden="true"><CloudCorner dye /><CloudCorner low /></span>
            <span className="intro-enter-leaf intro-enter-leaf--right" aria-hidden="true"><CloudCorner /><CloudCorner low /></span>
            <span className="intro-enter-label">{copy.enter}</span>
          </button>
        </div>
      </section>

      <div className="intro-veil" aria-hidden="true" />
    </main>
  );
};

export default IntroView;
