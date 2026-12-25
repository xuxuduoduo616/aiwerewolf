import { describe, expect, it } from 'vitest';
import {
  CALM, createNightWatch, DARK_HOLD, lampsOutAfter, SNUFF_STEP, stepNightWatch, strikeLamp, type NightWatch, type WatchInput,
} from './nightWatch';

const COUNT = 12;
const seeded = () => { let n = 0; return () => { n = (n * 16807 + 11) % 2147483647; return n / 2147483647; }; };
const calm: Omit<WatchInput, 'time' | 'dt'> = { still: 0, gaze: false, vision: 0, welcome: false, leaving: null };

/** Runs the night at 60 fps from `from` to `to` seconds. */
const run = (watch: NightWatch, from: number, to: number, input: (time: number) => Partial<WatchInput> = () => ({})) => {
  for (let time = from; time < to; time += 1 / 60) stepNightWatch(watch, { ...calm, time, dt: 1 / 60, ...input(time) });
};
const burning = (watch: NightWatch) => watch.lamps.filter(lamp => lamp.level > 0.5).length;
const settled = () => { const watch = createNightWatch(COUNT, seeded()); run(watch, 0, 6); return watch; };

describe('the arrival', () => {
  it('begins dark and clear, then the lamps are lit', () => {
    const watch = createNightWatch(COUNT, seeded());
    run(watch, 0, 1.4);
    expect(burning(watch)).toBe(0);
    expect(watch.veil).toBe(0);
    run(watch, 1.4, 6);
    expect(burning(watch)).toBe(COUNT);
    expect(watch.veil).toBe(0);
  });
});

describe('close your eyes', () => {
  it('puts the lamps out one at a time, and only then lets the mist rise', () => {
    expect(lampsOutAfter(CALM - 0.1, COUNT)).toBe(0);
    expect(lampsOutAfter(CALM + SNUFF_STEP * 2.5, COUNT)).toBe(3);
    expect(lampsOutAfter(CALM + SNUFF_STEP * COUNT + DARK_HOLD / 2, COUNT)).toBe(COUNT);
    const watch = settled();
    const still = (time: number) => ({ still: time - 6 });
    let sawMistWithLamps = false;
    for (let t = 6; t < 24; t += 0.5) {
      run(watch, t, t + 0.5, still);
      if (watch.veil > 0.05 && burning(watch) > 0) sawMistWithLamps = true;
    }
    expect(burning(watch)).toBe(0);
    expect(watch.veil).toBeGreaterThan(0.9);
    expect(sawMistWithLamps).toBe(false);
  });

  it('lets the mist sink, without a jerk, when the visitor moves and the lamps come back', () => {
    const watch = settled();
    run(watch, 6, 25, time => ({ still: time - 6 }));
    expect(watch.veil).toBeGreaterThan(0.95);
    let last = watch.veil;
    for (let time = 25; time < 33; time += 1 / 60) {
      stepNightWatch(watch, { ...calm, time, dt: 1 / 60 });
      expect(watch.veil).toBeLessThanOrEqual(last);
      expect(last - watch.veil).toBeLessThan(0.02);
      last = watch.veil;
    }
    expect(watch.veil).toBe(0);
    expect(burning(watch)).toBe(COUNT);
  });

  it('dawns by itself when nobody ever moves', () => {
    const watch = settled();
    run(watch, 6, 33, time => ({ still: time }));
    expect(burning(watch)).toBe(COUNT);
    expect(watch.veil).toBeLessThan(0.05);
  });

  it('never puts the lamps out on a visitor at the door', () => {
    const watch = settled();
    run(watch, 6, 26, time => ({ still: time, welcome: true }));
    expect(burning(watch)).toBe(COUNT);
  });
});

describe('claws, crystal and moon', () => {
  it('loses one lamp to every strike, and the mist rises when none is left', () => {
    const watch = settled();
    const taken = new Set<number>();
    for (let n = 0; n < COUNT; n++) {
      taken.add(strikeLamp(watch, 6 + n, seeded()));
      run(watch, 6 + n, 7 + n);
      expect(burning(watch)).toBe(COUNT - n - 1);
    }
    expect(taken.size).toBe(COUNT);
    expect(strikeLamp(watch, 18)).toBe(-1);
    run(watch, 18, 20.5);
    expect(watch.veil).toBeGreaterThan(0.5);
    run(watch, 20.5, 30);
    expect(burning(watch)).toBe(COUNT);
  });

  it('shows the seer the wolf lamp, red in the rising mist, while the others burn low', () => {
    const watch = settled();
    run(watch, 6, 6.6, () => ({ vision: 0.4 }));
    expect(watch.veil).toBe(0);
    run(watch, 6.6, 12, time => ({ still: time, vision: 1 }));
    expect(watch.suspicion).toBe(1);
    expect(watch.veil).toBeGreaterThan(0.95);
    const wolf = watch.lamps[watch.wolfLamp].level;
    watch.lamps.forEach((lamp, i) => { if (i !== watch.wolfLamp) expect(lamp.level).toBeLessThan(wolf); });
  });

  it('goes dim and misty at a touch of the moon, while the lamps only burn low', () => {
    const watch = settled();
    run(watch, 6, 9, () => ({ gaze: true }));
    expect(watch.veil).toBeGreaterThan(0.9);
    for (const lamp of watch.lamps) { expect(lamp.level).toBeGreaterThan(0.1); expect(lamp.level).toBeLessThan(0.5); }
  });

  it('does not answer a pointer that only passes over the moon', () => {
    const watch = settled();
    run(watch, 6, 6.12, () => ({ gaze: true }));
    run(watch, 6.12, 7);
    expect(watch.veil).toBe(0);
  });

  it('puts every lamp out as the visitor goes in, and calls up no mist', () => {
    const watch = settled();
    run(watch, 6, 6.8, time => ({ leaving: time - 6, welcome: true }));
    expect(burning(watch)).toBe(0);
    expect(watch.veil).toBe(0);
  });

  it('lets sinking mist coast on, with no stop or turn, when the visitor goes in', () => {
    const watch = settled();
    run(watch, 6, 9, () => ({ gaze: true }));
    run(watch, 9, 10);
    const from = watch.veil;
    let last = from;
    let step = 0;
    for (let time = 10; time < 10.8; time += 1 / 60) {
      stepNightWatch(watch, { ...calm, time, dt: 1 / 60, leaving: time - 10 });
      if (step === 0) step = last - watch.veil;
      expect(watch.veil).toBeLessThanOrEqual(last);
      expect(last - watch.veil).toBeLessThanOrEqual(step + 1e-9);
      last = watch.veil;
    }
    expect(from - last).toBeGreaterThan(0.05);
  });
});
