/**
 * The composition of the intro's night, in one pure place: a mountain range
 * that is a wolf asleep, the village it is curled around, the lake at its
 * feet. The painter, the live lamps and the pointer all read their
 * positions from here, so they always agree, at any screen size.
 */
import { clamp } from './inkNoise';

export interface Point { x: number; y: number }

export type HouseKind = 'hall' | 'cottage' | 'tower';

export interface House {
  kind: HouseKind;
  /** Middle of the front wall, on the ground. */
  x: number;
  ground: number;
  /** Wall width and height, roof height, px. */
  width: number;
  wall: number;
  roof: number;
  /** Rows further back are paler, sunk in the mist. 0 = front row. */
  depth: number;
  /** Which gable end shows: -1 left, 1 right. */
  turn: -1 | 1;
}

/** One lit window: one player in the village. */
export interface Lamp extends Point {
  width: number;
  height: number;
  depth: number;
}

export interface NightPlan {
  width: number;
  height: number;
  /** One unit of the wolf, px: about two thirds of its head. */
  unit: number;
  /** Where the lake begins, px from the top. */
  waterline: number;
  head: Point;
  nose: Point;
  houses: readonly House[];
  lamps: readonly Lamp[];
  boat: Point & { size: number };
}

/** A twelve-player village. */
export const LAMP_COUNT = 12;

/** Height of the middle of the head above the water, in wolf units. */
const HEAD_LEVEL = 0.7;
/**
 * The sea of mist that rises over the mountain: how high its sheet reaches and
 * where its surface lies, in wolf units above the water. Over the brow and the
 * back, under the two peaks, so those alone stand clear.
 */
export const SEA_TOP = 1.5;
export const SEA_LEVEL = 0.96;

/**
 * The crest of the great range: [across, height above the water], in wolf units
 * from the middle of its twin summits. Read off the relief that wolfMountain.ts
 * paints (nightPlan.test.ts keeps the two in step), for whatever only needs the
 * outline: the lake's mirror, the rising mist.
 */
export const WOLF_SKYLINE: ReadonlyArray<readonly [number, number]> = [
  [-7.4, 0.48], [-7.2, 0.44], [-7, 0.38], [-6.8, 0.36], [-6.6, 0.39], [-6.4, 0.5], [-6.2, 0.64], [-6.1, 0.7],
  [-6, 0.56], [-5.8, 0.5], [-5.6, 0.57], [-5.4, 0.63], [-5.2, 0.78], [-5, 0.91], [-4.8, 0.74], [-4.6, 0.72],
  [-4.4, 0.88], [-4.3, 0.92], [-4.2, 0.84], [-4, 0.67], [-3.8, 0.68], [-3.6, 0.87], [-3.4, 0.64], [-3.2, 0.57],
  [-3, 0.55], [-2.8, 0.54], [-2.6, 0.49], [-2.4, 0.44], [-2.2, 0.57], [-2, 0.64], [-1.8, 0.63], [-1.6, 0.61],
  [-1.4, 0.75], [-1.2, 0.72], [-1, 0.91], [-0.9, 0.89], [-0.8, 1.07], [-0.7, 1.25], [-0.6, 1.38], [-0.5, 1.42],
  [-0.4, 1.32], [-0.3, 1.15], [-0.2, 1.02], [-0.1, 0.91], [-0, 0.84], [0.1, 0.9], [0.2, 1.08], [0.3, 1.09],
  [0.4, 1.23], [0.5, 1.3], [0.6, 1.25], [0.7, 1.15], [0.8, 1.06], [0.9, 1.07], [1, 1.01], [1.1, 0.9], [1.2, 0.74],
  [1.3, 0.63], [1.4, 0.59], [1.6, 0.69], [1.8, 0.45], [2, 0.38], [2.2, 0.46], [2.3, 0.51], [2.4, 0.43], [2.6, 0.32],
  [2.8, 0.33], [3, 0.44], [3.2, 0.48], [3.4, 0.32], [3.6, 0.24], [3.8, 0.22], [4, 0.23], [4.2, 0.3], [4.4, 0.33],
  [4.6, 0.26],
];

/** Skyline height above the water at `across`, in wolf units (Catmull-Rom through the points). */
export const skylineAt = (across: number): number => {
  const p = WOLF_SKYLINE;
  if (across <= p[0][0]) return p[0][1];
  const last = p.length - 1;
  if (across >= p[last][0]) return p[last][1];
  let i = 0;
  while (p[i + 1][0] < across) i++;
  const [x1, y1] = p[i];
  const [x2, y2] = p[i + 1];
  const [x0, y0] = p[Math.max(0, i - 1)];
  const [x3, y3] = p[Math.min(last, i + 2)];
  const span = x2 - x1;
  const t = (across - x1) / span;
  // Tangents scaled to the uneven spacing, softened so peaks never overshoot.
  const m1 = ((y2 - y0) / (x2 - x0 || 1)) * span * 0.8;
  const m2 = ((y3 - y1) / (x3 - x1 || 1)) * span * 0.8;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * y1 + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * y2 + (t3 - t2) * m2;
};

/** The village on its terraces, 640 px wide: [kind, x, width, wall, roof, depth, lift, lit windows, turn]. */
const STREET: ReadonlyArray<readonly [HouseKind, number, number, number, number, number, number, number, -1 | 1]> = [
  ['cottage', 146, 40, 12, 15, 2, 41, 1, 1],
  ['hall', 214, 54, 14, 18, 2, 47, 1, 1],
  ['cottage', 268, 34, 11, 13, 2, 43, 0, -1],
  ['cottage', 446, 42, 12, 15, 2, 40, 1, -1],
  ['cottage', 84, 48, 15, 18, 1, 15, 1, 1],
  ['tower', 330, 32, 20, 13, 1, 22, 3, 1],
  ['cottage', 398, 40, 13, 16, 1, 19, 0, 1],
  ['hall', 486, 60, 17, 21, 1, 16, 1, -1],
  ['hall', 190, 76, 21, 26, 0, 0, 2, 1],
  ['cottage', 262, 44, 15, 18, 0, 3, 0, -1],
  ['cottage', 416, 58, 18, 23, 0, 0, 1, -1],
  ['cottage', 556, 46, 15, 18, 0, 2, 1, -1],
];

/** Where each kind of house keeps its lit windows, as fractions of its wall: [across, up]. */
const WINDOWS: Record<Exclude<HouseKind, 'tower'>, ReadonlyArray<readonly [number, number]>> = {
  hall: [[-0.25, 0.5], [0.25, 0.5]],
  cottage: [[0.16, 0.5]],
};

/**
 * The watchtower by the water, the village's own lighthouse: a stone foot, a
 * tapering timber shaft, a railed gallery, and one lamp room under one roof.
 * Heights are px above its ground, halves are half widths, px.
 */
export const towerParts = (house: House) => {
  const w = house.width;
  return {
    foot: { top: w * 0.46, half: w * 0.47, halfTop: w * 0.41 },
    shaft: { top: w * 1.42, half: w * 0.33, halfTop: w * 0.26 },
    gallery: { half: w * 0.45, rail: w * 0.17 },
    room: { top: w * 1.95, half: w * 0.27 },
    roof: { top: w * 2.4, half: w * 0.52 },
    /** Its three lights, from the lamp room down: [up, width, height]. */
    lights: [[w * 1.69, w * 0.36, w * 0.3], [w * 0.98, w * 0.17, w * 0.2], [w * 0.22, w * 0.2, w * 0.22]] as const,
  };
};

export const planNight = (viewWidth: number, viewHeight: number): NightPlan => {
  const width = Math.max(1, viewWidth);
  const height = Math.max(1, viewHeight);
  /** 0 on a landscape screen, 1 on a phone held upright. */
  const upright = clamp((1.15 - width / height) / 0.5, 0, 1);
  const waterline = height - clamp(height * 0.115, 40, 150);
  const unit = Math.min(height * (0.25 - 0.06 * upright), width * 0.385);
  const head = {
    x: width / 2 + Math.min(width * 0.275, unit * 2.2) * (1 - upright) + width * 0.17 * upright,
    y: waterline - HEAD_LEVEL * unit,
  };

  // The street runs along the shore, in the crook of the sleeping body.
  const streetScale = clamp(Math.min(height / 900, width / 760), 0.5, 1.35);
  const streetMiddle = width / 2 - Math.min(width * 0.13, unit * 0.8) * (1 - upright) - width * 0.07 * upright;
  const streetLeft = streetMiddle - 320 * streetScale;
  const houses: House[] = [];
  const lamps: Lamp[] = [];
  for (const [kind, x, w, wall, roof, depth, lift, lit, turn] of STREET) {
    const house: House = {
      kind,
      x: streetLeft + x * streetScale,
      ground: waterline - (7 + lift) * streetScale,
      width: w * streetScale,
      wall: wall * streetScale,
      roof: roof * streetScale,
      depth,
      turn,
    };
    houses.push(house);
    if (kind === 'tower') {
      for (const [up, wide, tall] of towerParts(house).lights) {
        lamps.push({ x: house.x, y: house.ground - up, width: wide, height: tall, depth });
      }
      continue;
    }
    for (let n = 0; n < lit; n++) {
      const [across, up] = WINDOWS[kind][n];
      const tall = house.wall * 0.52;
      lamps.push({ x: house.x + across * house.width, y: house.ground - house.wall * up, width: tall * 1.15, height: tall, depth });
    }
  }
  return {
    width, height, unit, waterline, head,
    nose: { x: head.x, y: head.y + 0.6 * unit },
    houses, lamps,
    boat: {
      x: width / 2 - Math.min(width * 0.33, unit * 2.1) * (1 - upright) - width * 0.22 * upright,
      y: waterline + (height - waterline) * 0.56,
      size: 54 * streetScale,
    },
  };
};
