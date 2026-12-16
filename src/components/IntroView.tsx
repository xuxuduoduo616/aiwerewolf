import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { DisplayLanguage } from '../i18n';
import { INTRO_EXIT_MS, startIntroInk } from '../intro/introInkEngine';
import { startIntroLandscape, type RangeId } from '../intro/introLandscape';
import { useReducedMotion } from '../scene/InkWorldBackdrop';
import { resolveInkScene } from '../scene/inkSceneConfig';
import { useDisplaySettings } from '../settings/displaySettings';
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

type InkMode = 'pending' | 'live' | 'static';

const RANGES: RangeId[] = ['far', 'mid', 'near', 'front'];

/**
 * The first screen a new visitor sees: an ink-wash night under a hook of moon, with a living
 * "AI WEREWOLF" wordmark that scatters and regathers under the pointer.
 * One action leads on to the login page.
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
  const moonRef = useRef<HTMLCanvasElement>(null);
  const cloudRef = useRef<HTMLCanvasElement>(null);
  const rangeRefs = useRef<Partial<Record<RangeId, HTMLCanvasElement | null>>>({});
  const exitStartRef = useRef<number | null>(null);
  const exitTimerRef = useRef(0);
  const onEnterRef = useRef(onEnter);
  onEnterRef.current = onEnter;

  useEffect(() => {
    if (reducedMotion) { setInkMode('static'); return undefined; }
    const canvas = canvasRef.current;
    const slot = slotRef.current;
    const root = rootRef.current;
    if (!canvas || !slot || !root) return undefined;
    setInkMode('pending');
    const stop = startIntroInk({
      canvas, slot, root,
      getExitStart: () => exitStartRef.current,
      onReady: () => setInkMode('live'),
    });
    if (!stop) { setInkMode('static'); return undefined; }
    return stop;
  }, [reducedMotion]);

  useEffect(() => {
    const moon = moonRef.current;
    const cloud = cloudRef.current;
    const ranges = rangeRefs.current;
    if (!moon || !cloud || RANGES.some(id => !ranges[id])) return undefined;
    return startIntroLandscape({ moon, cloud, ranges: ranges as Record<RangeId, HTMLCanvasElement> });
  }, []);

  // Warm the login backdrop so the next screen paints at once.
  useEffect(() => {
    const image = new Image();
    image.decoding = 'async';
    image.src = resolveInkScene('sign-in', time).imageSrc;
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

  const range = (id: RangeId) => (
    <div className={`intro-parallax intro-parallax--${id}`}>
      <canvas ref={node => { rangeRefs.current[id] = node; }} className={`intro-range intro-range--${id}`} />
    </div>
  );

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
            <span className="intro-moon-halo" />
            <canvas ref={moonRef} className="intro-moon-disc" />
            <canvas ref={cloudRef} className="intro-moon-cloud" />
          </div>
        </div>
        {range('far')}
        <div className="intro-mist intro-mist--high" />
        {range('mid')}
        <div className="intro-mist intro-mist--low" />
        {range('near')}
        {range('front')}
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
          <button type="button" className="intro-enter" onClick={enter} disabled={leaving}>
            <span>{copy.enter}</span>
            <ChevronRight size={17} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      </section>

      <div className="intro-veil" aria-hidden="true" />
    </main>
  );
};

export default IntroView;
