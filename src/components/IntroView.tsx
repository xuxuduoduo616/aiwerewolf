import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { DisplayLanguage } from '../i18n';
import { INTRO_EXIT_MS, startIntroInk } from '../intro/introInkEngine';
import { useMotionReduced } from '../intro/motionPreference';
import { useDisplaySettings } from '../settings/displaySettings';
import { Button } from '../ui';
import '../styles/intro.css';

interface Props {
  language: DisplayLanguage;
  /** Called at once when the wanderer moves on (button, any key, any click). */
  onEnter: () => void;
  /** True once the pass has taken over: the ink disperses behind it. */
  leaving?: boolean;
  /** Called when the dispersal has finished and this layer can unmount. */
  onExited?: () => void;
}

export const INTRO_COPY = {
  en: { enter: 'Enter the Village' },
  zh: { enter: '进入村庄' },
} as const;

/** Keys that never advance the arrival: focus travel and bare modifiers. */
const IGNORED_KEYS = new Set(['Tab', 'Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Fn', 'Dead', 'Unidentified']);

export interface ArrivalKey {
  key: string;
  repeat?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  defaultPrevented?: boolean;
}

/** Any ordinary key press moves past the arrival; shortcuts and held keys don't. */
export const advancesArrival = (event: ArrivalKey): boolean =>
  !event.defaultPrevented
  && !event.repeat
  && !event.metaKey && !event.ctrlKey && !event.altKey
  && !IGNORED_KEYS.has(event.key);

/** How long the ink takes to disperse once the pass has taken over. */
export const arrivalExitMs = (reducedMotion: boolean): number => (reducedMotion ? 0 : INTRO_EXIT_MS);

type InkMode = 'pending' | 'live' | 'static';

/**
 * Beat 1 of the entry scene: the ink wordmark "AI Werewolf" gathers over the
 * left mist of the sign-in painting (which EntrySceneView keeps mounted behind
 * it). One button, but any key, click or tap also moves on. Reduced motion
 * shows the settled wordmark at once.
 */
const IntroView: React.FC<Props> = ({ language, onEnter, leaving = false, onExited }) => {
  const copy = INTRO_COPY[language];
  const { time } = useDisplaySettings();
  const reducedMotion = useMotionReduced();
  const [inkMode, setInkMode] = useState<InkMode>('pending');
  const rootRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const exitStartRef = useRef<number | null>(null);
  const enteredRef = useRef(false);
  const onEnterRef = useRef(onEnter);
  onEnterRef.current = onEnter;
  const onExitedRef = useRef(onExited);
  onExitedRef.current = onExited;

  useEffect(() => {
    if (reducedMotion) { setInkMode('static'); return undefined; }
    const canvas = canvasRef.current;
    const slot = slotRef.current;
    const root = rootRef.current;
    if (!canvas || !slot || !root) return undefined;
    setInkMode('pending');
    const stop = startIntroInk({
      canvas, slot, root,
      tone: time,
      getExitStart: () => exitStartRef.current,
      onReady: () => setInkMode('live'),
    });
    if (!stop) { setInkMode('static'); return undefined; }
    return stop;
  }, [reducedMotion, time]);

  // Once the pass has taken over, let the ink scatter, then leave.
  useEffect(() => {
    if (!leaving) return undefined;
    if (exitStartRef.current === null) exitStartRef.current = performance.now();
    const timer = window.setTimeout(() => onExitedRef.current?.(), arrivalExitMs(reducedMotion));
    return () => window.clearTimeout(timer);
  }, [leaving, reducedMotion]);

  const enter = useCallback(() => {
    if (enteredRef.current) return;
    enteredRef.current = true;
    onEnterRef.current();
  }, []);

  useEffect(() => {
    if (leaving) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (!advancesArrival(event)) return;
      // Swallow it: the key that moves on must not also press what comes next.
      event.preventDefault();
      enter();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enter, leaving]);

  return (
    <section
      ref={rootRef}
      className={`intro${leaving ? ' is-leaving' : ''}`}
      data-ink={inkMode}
      data-tone={time}
      lang={language === 'zh' ? 'zh-CN' : 'en'}
      aria-hidden={leaving || undefined}
      onClick={leaving ? undefined : enter}
    >
      <canvas ref={canvasRef} className="intro-ink" aria-hidden="true" />
      <div className="intro-hero">
        <div ref={slotRef} className="intro-title-slot">
          <h1 className="intro-title">
            <span className="intro-title__ai">AI</span>
            <span className="intro-title__name">Werewolf</span>
          </h1>
        </div>
        <Button variant="ink" size="lg" className="intro-enter" disabled={leaving}>
          {copy.enter}
        </Button>
      </div>
    </section>
  );
};

export default IntroView;
