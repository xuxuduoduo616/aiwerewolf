/**
 * The rules of the intro's night, as a small pure state machine. Twelve lit
 * windows stand for twelve players, and one rule holds the scene together:
 *
 *   when every lamp is out, the moon goes in and the mist takes the mountain,
 *   until only its two peaks stand clear, like ears. The wolf is never drawn.
 *
 * Lamps go out one by one while the visitor keeps still ("Close your eyes"),
 * and one at a time under the claws in the W, a kill a night. Touching the
 * moon brings the mist early. So does looking into the crystal ball, which also
 * shows which lamp is the wolf's: the one red light left in the mist. Any movement brings the lamps back and lets the mist sink.
 */
import { clamp, smoothstep } from './inkNoise';

export interface LampLife {
  /** How brightly it burns, 0..1. */
  level: number;
  /** Its turn when the lamps go out one after another. */
  turn: number;
  /** Put out by the claws until this time, s. */
  outUntil: number;
  /** When it may catch again after a night, s. */
  relightAt: number;
  /** True only in the step in which it went out: the wick smokes. */
  snuffed: boolean;
}

export interface NightWatch {
  readonly lamps: LampLife[];
  /** The lamp the seer would point at. */
  readonly wolfLamp: number;
  /** 0 a clear night .. 1 the moon behind cloud and the mountain under mist. */
  veil: number;
  /** How fast the veil is moving, per second. */
  veilSpeed: number;
  /** 0..1: how plainly the wolf's lamp shows red. */
  suspicion: number;
  /** Since when every lamp has been out, s; -1 while any burns. */
  darkSince: number;
  /** How long the pointer has rested on the moon, s. */
  gazing: number;
}

export interface WatchInput {
  /** Seconds since the landscape was painted, and since the last step. */
  time: number;
  dt: number;
  /** Seconds since the visitor last moved. */
  still: number;
  /** The pointer rests on the moon. */
  gaze: boolean;
  /** 0..1: how far the crystal ball shows its wolf. */
  vision: number;
  /** The visitor is at the door: the lamps stay lit. */
  welcome: boolean;
  /** Seconds since the visitor chose to enter, or null. */
  leaving: number | null;
}

/** Arrival: a dark village first, then the lamps are lit. */
export const LAMPS_FROM = 1.9;
const LAMP_STAGGER = 0.13;
const ARRIVED = 4.2;

/** Keeping still: calm, then a lamp at a time, then the dark, then dawn. */
export const CALM = 6.5;
export const SNUFF_STEP = 0.42;
const DARK_PAUSE = 0.7;
export const DARK_HOLD = 9;
const DAWN = 12;
const STRUCK_FOR = 18;
/** The lamps wait this long after a movement before they catch again. */
const RELIGHT_PAUSE = 0.5;
/** A pointer only passing over the moon does not stir the mist. */
const GAZE_PAUSE = 0.15;
/** How plainly the crystal ball must show its wolf before the mist answers. */
const SEEN = 0.6;
/** How eagerly the mist rises, and sinks again: natural frequencies, 1/s. */
const VEIL_RISE = 1.6;
const VEIL_SINK = 1.3;

export const createNightWatch = (count: number, random: () => number = Math.random): NightWatch => {
  const turns = Array.from({ length: count }, (_, i) => i);
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [turns[i], turns[j]] = [turns[j], turns[i]];
  }
  return {
    lamps: turns.map(turn => ({ level: 0, turn, outUntil: -1, relightAt: LAMPS_FROM + turn * LAMP_STAGGER, snuffed: false })),
    wolfLamp: Math.floor(random() * count),
    veil: 0, veilSpeed: 0, suspicion: 0, darkSince: -1, gazing: 0,
  };
};

/** How many lamps have gone out after `still` seconds without a movement. */
export const lampsOutAfter = (still: number, count: number): number => {
  const night = CALM + count * SNUFF_STEP + DARK_PAUSE + DARK_HOLD;
  const t = still % (night + DAWN);
  if (t < CALM || t >= night) return 0;
  return Math.min(count, Math.floor((t - CALM) / SNUFF_STEP) + 1);
};

/** The claws take one burning lamp. Returns which, or -1 when none is left. */
export const strikeLamp = (watch: NightWatch, time: number, random: () => number = Math.random): number => {
  const burning = watch.lamps.map((lamp, i) => (lamp.level > 0.2 && lamp.outUntil < time ? i : -1)).filter(i => i >= 0);
  if (burning.length === 0) return -1;
  const taken = burning[Math.floor(random() * burning.length)];
  watch.lamps[taken].outUntil = time + STRUCK_FOR;
  return taken;
};

const toward = (value: number, target: number, up: number, down: number, dt: number): number =>
  target > value ? Math.min(target, value + up * dt) : Math.max(target, value - down * dt);

export const stepNightWatch = (watch: NightWatch, input: WatchInput): void => {
  const { time, still, gaze, vision, welcome, leaving } = input;
  const dt = clamp(input.dt, 0, 0.1);
  const { lamps } = watch;
  const settled = Math.min(still, time - ARRIVED);
  const attended = welcome || gaze || vision > 0.05;
  const out = leaving !== null || attended || settled <= 0 ? 0 : lampsOutAfter(settled, lamps.length);

  watch.gazing = gaze ? watch.gazing + dt : 0;
  watch.suspicion = toward(watch.suspicion, vision, 2.2, 1.6, dt);

  // Every lamp taken by the claws: the wolf has the village. A while in the dark, then it lets go.
  if (watch.darkSince >= 0 && time - watch.darkSince > DARK_PAUSE + DARK_HOLD * 0.5 && lamps.every(lamp => lamp.outUntil > time)) {
    for (const lamp of lamps) { lamp.outUntil = -1; lamp.relightAt = time + 0.4 + lamp.turn * LAMP_STAGGER; }
  }

  let burning = 0;
  lamps.forEach((lamp, i) => {
    const asleep = lamp.turn < out;
    if (asleep) lamp.relightAt = time + RELIGHT_PAUSE + lamp.turn * 0.07;
    const gone = leaving !== null && leaving > 0.02 * lamp.turn;
    let target = asleep || gone || lamp.outUntil > time || time < lamp.relightAt ? 0 : 1;
    if (target > 0) burning++;
    if (gaze) target *= 1 - 0.7 * smoothstep(0.1, 0.7, watch.gazing);
    if (vision > 0 && i !== watch.wolfLamp) target *= 1 - 0.55 * vision;
    const before = lamp.level;
    lamp.level = toward(lamp.level, target, 2.4, leaving !== null ? 12 : 5.5, dt);
    lamp.snuffed = before > 0.12 && lamp.level <= 0.12 && target === 0;
  });

  if (burning > 0 || time < LAMPS_FROM) watch.darkSince = -1;
  else if (watch.darkSince < 0) watch.darkSince = time;

  // Leaving has its own curtain: moving mist only coasts to a rest behind it.
  if (leaving !== null) {
    watch.veilSpeed *= Math.exp(-4 * dt);
    watch.veil = clamp(watch.veil + watch.veilSpeed * dt, 0, 1);
    return;
  }
  const dark = watch.darkSince >= 0 && time - watch.darkSince > DARK_PAUSE;
  const target = dark || watch.gazing > GAZE_PAUSE || vision > SEEN ? 1 : 0;
  // Critically damped, so it turns back mid-way without a jerk.
  const pace = target ? VEIL_RISE : VEIL_SINK;
  watch.veilSpeed += (pace * pace * (target - watch.veil) - 2 * pace * watch.veilSpeed) * dt;
  watch.veil = clamp(watch.veil + watch.veilSpeed * dt, 0, 1);
  if (Math.abs(target - watch.veil) < 0.002 && Math.abs(watch.veilSpeed) < 0.01) { watch.veil = target; watch.veilSpeed = 0; }
};
