import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPlayerClock } from './useMatchTimers';

describe('createPlayerClock', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { setTimeout, clearTimeout });
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('displays initial seconds, counts down, and fires timeout once at 0', () => {
    const displayed: number[] = [];
    const onTimeout = vi.fn();
    const onClockCleared = vi.fn();
    let now = 10_000;

    const clock = createPlayerClock({
      initialMs: 3_000,
      getNow: () => now,
      canTick: () => true,
      onDisplay: s => displayed.push(s),
      onTimeout,
      onClockCleared,
    });

    expect(displayed).toEqual([3]);
    clock.resume();

    now += 1_000;
    vi.advanceTimersByTime(1_000);
    expect(displayed).toEqual([3, 2]);
    expect(onTimeout).not.toHaveBeenCalled();

    now += 1_000;
    vi.advanceTimersByTime(1_000);
    expect(displayed).toEqual([3, 2, 1]);
    expect(onTimeout).not.toHaveBeenCalled();

    now += 1_000;
    vi.advanceTimersByTime(1_000);
    expect(displayed).toEqual([3, 2, 1, 0]);
    expect(onClockCleared).toHaveBeenCalledTimes(1);
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  it('preserves fractional milliseconds across pause and resume', () => {
    const displayed: number[] = [];
    const onTimeout = vi.fn();
    let now = 50_000;

    const clock = createPlayerClock({
      initialMs: 3_000,
      getNow: () => now,
      canTick: () => true,
      onDisplay: s => displayed.push(s),
      onTimeout,
    });

    clock.resume();
    // Pause after 400ms (2600ms remaining -> still displays 3)
    now += 400;
    vi.advanceTimersByTime(400);
    clock.pause();
    expect(displayed.at(-1)).toBe(3);

    // Wall clock jumps 10s while paused — must not consume countdown
    now += 10_000;
    vi.advanceTimersByTime(10_000);
    expect(onTimeout).not.toHaveBeenCalled();

    // Resume: next tick should align on the 600ms remainder to land at 2000ms (display 2)
    clock.resume();
    now += 600;
    vi.advanceTimersByTime(600);
    expect(displayed.at(-1)).toBe(2);
    expect(onTimeout).not.toHaveBeenCalled();

    now += 2_000;
    vi.advanceTimersByTime(2_000);
    expect(displayed.at(-1)).toBe(0);
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  it('cancels pending timers on stop() and ignores ticks when canTick returns false', () => {
    const onTimeout = vi.fn();
    let active = true;
    let now = 1_000;

    const clock = createPlayerClock({
      initialMs: 2_000,
      getNow: () => now,
      canTick: () => active,
      onDisplay: () => {},
      onTimeout,
    });

    clock.resume();
    clock.stop();
    now += 5_000;
    vi.advanceTimersByTime(5_000);
    expect(onTimeout).not.toHaveBeenCalled();

    active = false;
    clock.resume();
    now += 5_000;
    vi.advanceTimersByTime(5_000);
    expect(onTimeout).not.toHaveBeenCalled();
  });
});
