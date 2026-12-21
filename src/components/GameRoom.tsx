import React, { useEffect, useRef } from 'react';
import { Clock3, Hourglass } from 'lucide-react';
import InkWorldBackdrop from '../scene/InkWorldBackdrop';

interface GameRoomProps {
  header: React.ReactNode;
  children: React.ReactNode;
  sidebar: React.ReactNode;
  boardLabel: string;
  /** Drives the day/night atmosphere styles. */
  timeOfDay?: 'day' | 'night';
}

interface GamePlayerSeatProps {
  children: React.ReactNode;
  desktopStyle: React.CSSProperties;
  className?: string;
}

interface ResponsiveMediaQuery {
  readonly matches: boolean;
  addEventListener(type: 'change', listener: (event: { matches: boolean }) => void): void;
  removeEventListener(type: 'change', listener: (event: { matches: boolean }) => void): void;
}

export const bindResponsiveRoomScrollReset = (
  room: Pick<HTMLElement, 'scrollTop'>,
  mediaQuery: ResponsiveMediaQuery,
  requestFrame: (callback: FrameRequestCallback) => number,
  cancelFrame: (handle: number) => void,
) => {
  let wasResponsive = mediaQuery.matches;
  let pendingFrame: number | null = null;

  const handleChange = ({ matches: isResponsive }: { matches: boolean }) => {
    if (!isResponsive && pendingFrame !== null) {
      cancelFrame(pendingFrame);
      pendingFrame = null;
    }

    if (!wasResponsive && isResponsive) {
      pendingFrame = requestFrame(() => {
        pendingFrame = null;
        room.scrollTop = 0;
      });
    }

    wasResponsive = isResponsive;
  };

  mediaQuery.addEventListener('change', handleChange);

  return () => {
    mediaQuery.removeEventListener('change', handleChange);
    if (pendingFrame !== null) {
      cancelFrame(pendingFrame);
      pendingFrame = null;
    }
  };
};

/**
 * Presentation-only game shell. Responsive behavior lives in
 * game-responsive.css so game state and callbacks remain owned by App.
 */
const GameRoom: React.FC<GameRoomProps> = ({ header, children, sidebar, boardLabel, timeOfDay }) => {
  const roomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const room = roomRef.current;
    if (!room || typeof window.matchMedia !== 'function') return;

    return bindResponsiveRoomScrollReset(
      room,
      window.matchMedia('(max-width: 1023px)'),
      window.requestAnimationFrame.bind(window),
      window.cancelAnimationFrame.bind(window),
    );
  }, []);

  return (
    <div ref={roomRef} className="game-room sketch-scene text-zinc-200 font-sans" data-time={timeOfDay}>
      <InkWorldBackdrop sceneId={timeOfDay === 'day' ? 'game-day' : 'game-night'} />
      <div className="game-room-layout">
        <main className="game-room-main">
          {header}
          <section className="game-room-board" aria-label={boardLabel}>
            {children}
          </section>
        </main>
        {sidebar}
      </div>
    </div>
  );
};

export const GamePlayerSeat: React.FC<GamePlayerSeatProps> = ({ children, desktopStyle, className }) => (
  <div className={className ? `game-player-seat ${className}` : 'game-player-seat'} style={desktopStyle}>
    {children}
  </div>
);

/** The last ten seconds of any match countdown get the low-time cue. */
export const LOW_TIME_SECONDS = 10;

export const isLowTime = (seconds: number | null, paused: boolean): boolean =>
  seconds !== null && !paused && seconds >= 0 && seconds <= LOW_TIME_SECONDS;

interface MatchTimerProps {
  seconds: number;
  paused: boolean;
}

/**
 * A countdown pill. In the last ten seconds it turns --danger and changes shape
 * and weight (hourglass, square corners, heavier line and figure), so the cue
 * never rests on colour alone. The figure pulses at most once per second: it is
 * keyed on the second, so each tick replays one short pulse; reduced motion
 * turns the pulse off.
 */
export const MatchTimer: React.FC<MatchTimerProps> = ({ seconds, paused }) => {
  const low = isLowTime(seconds, paused);
  const Icon = low ? Hourglass : Clock3;
  return (
    <div className={low ? 'timer-pill timer-pill--low' : 'timer-pill'} data-low-time={low || undefined}>
      <Icon className="timer-pill__icon" aria-hidden="true" />
      <span key={low ? seconds : 'steady'} className="timer-pill__value">{seconds}s</span>
    </div>
  );
};

export default GameRoom;
