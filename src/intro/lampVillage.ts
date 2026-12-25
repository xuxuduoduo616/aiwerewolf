/**
 * Paints the village the wolf is curled around: a street of tiled roofs with
 * upturned eaves on a stone bank, a watchtower, a few pines, all in ink wash.
 * Its windows are left dark; the lamps in them are alive (see nightScene.ts).
 * No people anywhere. Pure pixels; runs in the landscape worker.
 */
import {
  createSheet, createValueNoise, eachCovered, layInk, mix, mulberry32, smoothstep, strokeOutline,
  type InkSheet, type Rgb,
} from './inkNoise';
import { towerParts, type House, type NightPlan } from './nightPlan';
import type { RidgeLayout, RidgePiece } from './inkLandscape';

/** Front to back, buildings sink into the mist. */
const WALL: readonly Rgb[] = [[13, 15, 19], [22, 26, 32], [35, 42, 51]];
const ROOF: readonly Rgb[] = [[29, 34, 41], [36, 43, 52], [45, 53, 64]];
const LINE: readonly Rgb[] = [[4, 5, 7], [11, 13, 17], [25, 30, 37]];
const MOONLIT: Rgb = [170, 180, 192];

type Curve = Array<[number, number]>;

const quad = (a: [number, number], b: [number, number], c: [number, number], steps = 10): Curve => {
  const out: Curve = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const s = 1 - t;
    out.push([s * s * a[0] + 2 * s * t * b[0] + t * t * c[0], s * s * a[1] + 2 * s * t * b[1] + t * t * c[1]]);
  }
  return out;
};

export const paintLampVillage = (plan: NightPlan, layout: RidgeLayout): RidgePiece => {
  const { margin, dpr } = layout;
  const scale = plan.houses[0].width / 40;
  const top = Math.max(0, Math.floor(plan.waterline - 160 * scale));
  const bottom = Math.min(plan.height, Math.ceil(plan.waterline + 3));
  const sheet = createSheet((plan.width + margin * 2) * dpr, (bottom - top) * dpr);
  const noise = createValueNoise(83);
  const X = (x: number) => (x + margin) * dpr;
  const Y = (y: number) => (y - top) * dpr;

  /** Fills a shape (CSS px) with a wash: `tone` picks colour and strength per pixel. */
  const wash = (shape: readonly number[], tone: (x: number, y: number) => readonly [number, number, number, number]) => {
    const poly: number[] = [];
    for (let i = 0; i < shape.length; i += 2) poly.push(X(shape[i]), Y(shape[i + 1]));
    eachCovered(poly, sheet.width, sheet.height, (px, py, coverage) => {
      const [r, g, b, a] = tone(px / dpr - margin, py / dpr + top);
      layInk(sheet, px, py, r, g, b, a * coverage);
    });
  };
  const flat = (rgb: Rgb, alpha: number, dry = 0) => (x: number, y: number) => {
    const grain = dry ? smoothstep(dry * 0.62, dry * 0.62 + 0.3, noise.noise2(x * 0.7, y * 1.9)) : 1;
    return [rgb[0], rgb[1], rgb[2], alpha * (dry ? 0.35 + 0.65 * grain : 1)] as const;
  };
  const stroke = (points: Array<[number, number]>, width: (t: number) => number, rgb: Rgb, alpha: number, dry = 0) => {
    const last = Math.max(1, points.length - 1);
    wash(strokeOutline(points.map(([x, y], i) => [x, y, width(i / last)] as const)), flat(rgb, alpha, dry));
  };

  const thin = Math.max(0.8, 1.3 * scale);

  /** Roof tiles: courses that run down the slope and fan out with it; thatch is a rough wash. */
  const roofTone = (x: number, crown: number, rise: number, ridge: number, over: number, depth: number, thatch: boolean) => {
    const [r, g, b] = ROOF[depth];
    const courses = Math.max(6, over / Math.max(1.1, 1.7 * scale));
    return (px: number, py: number) => {
      const down = (py - crown) / rise;
      const course = (px - x) / mix(ridge, over, Math.max(0, Math.min(1, down)));
      const tiles = thatch
        ? noise.noise2((course * over) / (1.1 * scale) + depth * 31, down * 2.4)
        : 0.5 + 0.5 * Math.cos(course * Math.PI * courses);
      const worn = noise.noise2(px * 0.12, py * 0.3 + depth * 9);
      const bright = 0.66 + 0.34 * tiles - 0.3 * down + 0.42 * worn;
      return [r * bright, g * bright, b * bright, 0.98] as const;
    };
  };

  const planks = (shape: readonly number[], ground: number, wall: number, depth: number, dim: number) => {
    const [r, g, b] = WALL[depth];
    wash(shape, (px, py) => {
      const up = (ground - py) / wall;
      const k = dim * (0.8 + 0.36 * noise.noise2((px * 0.8) / Math.max(0.6, scale), 2.5) + 0.12 * up);
      return [r * k, g * k, b * k, 0.98];
    });
  };

  /** The watchtower: built like the houses round it, only taller, with a lamp room for a head. */
  const tower = (item: House) => {
    const { x, ground, depth } = item;
    const { foot, shaft, gallery, room, roof } = towerParts(item);
    const trapezoid = (low: number, high: number, half: number, halfTop: number) =>
      [x - half, ground - low, x - halfTop, ground - high, x + halfTop, ground - high, x + half, ground - low];
    const post = (x0: number, y0: number, x1: number, y1: number, width = 0.9, alpha = 0.85) =>
      stroke([[x0, ground - y0], [x1, ground - y1]], () => thin * width, LINE[depth], alpha);

    planks(trapezoid(foot.top - 1, shaft.top, shaft.half, shaft.halfTop), ground, shaft.top, depth, 1);
    // Dry-stone foot, in courses.
    const [r, g, b] = ROOF[depth];
    wash(trapezoid(0, foot.top, foot.half, foot.halfTop), (px, py) => {
      const course = (ground - py) / (2.6 * scale);
      const stone = noise.noise2(px / (3.4 * scale) + Math.floor(course) * 7.3, Math.floor(course) * 3.1);
      const joint = smoothstep(0, 0.22, course - Math.floor(course));
      const k = (0.46 + 0.42 * stone) * (0.62 + 0.38 * joint);
      return [r * k, g * k, b * k, 0.98];
    });
    post(-foot.halfTop * 1.06 + x, foot.top, foot.halfTop * 1.06 + x, foot.top, 1.2);
    // Its timber frame: corner posts and one pair of braces.
    for (const side of [-1, 1]) {
      post(x + side * shaft.half, foot.top, x + side * shaft.halfTop, shaft.top);
      post(x + side * shaft.half * 0.96, foot.top, x - side * shaft.halfTop, shaft.top, 0.55, 0.5);
      post(x + side * shaft.halfTop, shaft.top - 5 * scale, x + side * gallery.half * 0.92, shaft.top, 0.8);
    }
    // The lamp room, and the gallery around it.
    planks(trapezoid(shaft.top, room.top, room.half, room.half), ground - shaft.top, room.top - shaft.top, depth, 0.7);
    for (const side of [-1, 1]) post(x + side * room.half, shaft.top, x + side * room.half, room.top, 1.1);
    post(x - gallery.half, shaft.top, x + gallery.half, shaft.top, 1.7, 0.96);
    post(x - gallery.half, shaft.top + gallery.rail, x + gallery.half, shaft.top + gallery.rail, 0.8);
    for (let n = 0; n <= 6; n++) {
      const at = x + (n / 3 - 1) * gallery.half;
      post(at, shaft.top, at, shaft.top + gallery.rail, 0.6, 0.8);
    }
    // One tiled roof, the same cut as the hall's.
    const eaves = ground - room.top;
    const crown = ground - roof.top;
    const rise = eaves - crown;
    const ridge = roof.half * 0.44;
    const lift = rise * 0.14;
    const left = quad([x - roof.half, eaves - lift], [x - ridge * 1.25, eaves - rise * 0.34], [x - ridge, crown]);
    const right = quad([x + ridge, crown], [x + ridge * 1.25, eaves - rise * 0.34], [x + roof.half, eaves - lift]);
    const under = quad([x + roof.half, eaves - lift], [x, eaves + rise * 0.16], [x - roof.half, eaves - lift], 14);
    wash([...left, ...right, ...under].flat(), roofTone(x, crown, rise, ridge, roof.half, depth, false));
    stroke(under, t => thin * (0.6 + 0.7 * Math.sin(Math.PI * t)), LINE[depth], 0.95);
    const top = quad([x - ridge, crown - lift], [x, crown + lift * 0.5], [x + ridge, crown - lift], 12);
    stroke(top, t => thin * (1.3 + 0.5 * Math.abs(2 * t - 1)), LINE[depth], 0.96);
    stroke(top.map(([px, py]) => [px, py - thin * 0.7] as [number, number]), () => Math.max(0.6, 0.7 * scale), MOONLIT, [0.55, 0.38, 0.24][depth], 0.7);
  };

  /** A house seen from its corner: front wall, one gable end, and the long roof over both. */
  const house = (item: House) => {
    const { x, ground, wall, depth, turn } = item;
    const half = item.width / 2;
    const thatch = item.kind === 'cottage';
    const side = item.width * 0.36;
    const eaves = ground - wall;
    const crown = eaves - item.roof;
    // Everything is drawn as if the right gable showed, then mirrored about x.
    const at = (dx: number, y: number): [number, number] => [x + turn * dx, y];
    const gable: Curve = [
      at(half - 0.5, ground), at(half + side, ground - side * 0.12), at(half + side, eaves - side * 0.16), at(half + side * 0.5, crown + item.roof * 0.1), at(half - 0.5, eaves),
    ];
    planks(gable.flat(), ground, wall, depth, 0.62);
    planks([at(-half, ground), at(-half, eaves - 2), at(half, eaves - 2), at(half, ground)].flat(), ground, wall, depth, 1.06);
    for (const post of [-1, 0, 1]) stroke([at(post * half * 0.98, ground), at(post * half * 0.98, eaves)], () => thin * 0.9, LINE[depth], 0.75);

    const over = half * 0.2 + 2 * scale;
    const kick = item.roof * (thatch ? 0.03 : 0.17);
    const nearEave = at(half + over * 0.5, eaves - kick * 0.5 + item.roof * 0.04);
    const farEave = at(-half - over, eaves - kick);
    const ridgeFar = at(-half * 0.8 + side * 0.34, crown);
    const ridgeNear = at(half + side * 0.56, crown);
    // The far slope shows only as the edge of the roof over the gable.
    stroke(quad(ridgeNear, at(half + side * 0.8, eaves - item.roof * 0.42), at(half + side + over * 0.5, eaves - side * 0.16 + item.roof * 0.04)),
      t => thin * (2.1 - 0.7 * t), ROOF[depth], 1);
    const up = quad(farEave, at(-half * 0.92 + side * 0.16, eaves - item.roof * 0.3), ridgeFar);
    const down = quad(ridgeNear, at(half + side * 0.16, eaves - item.roof * 0.34), nearEave);
    const under = quad(nearEave, at(0, eaves + item.roof * (thatch ? 0.12 : 0.16)), farEave, 14);
    wash([...up, ...down, ...under].flat(), roofTone(x + turn * side * 0.2, crown, item.roof, half * 0.86, half + over, depth, thatch));
    stroke(down, () => thin * 0.9, LINE[depth], 0.85);
    stroke(under, t => thin * (0.6 + 0.7 * Math.sin(Math.PI * t)), LINE[depth], 0.95);
    // Ridge: a pressed ink line with raised ends, and the moon lying along it.
    const horn = thatch ? 0 : item.roof * 0.15;
    const ridge = quad([ridgeFar[0], crown - horn], at(side * 0.4, crown + horn * 0.5), [ridgeNear[0], crown - horn], 12);
    stroke(ridge, t => thin * (1.3 + 0.5 * Math.abs(2 * t - 1)), LINE[depth], 0.96);
    stroke(ridge.map(([px, py]) => [px, py - thin * 0.7] as [number, number]), () => Math.max(0.6, 0.7 * scale), MOONLIT, [0.55, 0.38, 0.24][depth], 0.7);
  };

  /** A pine in the literati manner: a leaning trunk and flat cloud-pads of needles. */
  const pine = (x: number, ground: number, tall: number, depth: number, lean: number, seed: number) => {
    const rand = mulberry32(seed);
    const line = LINE[depth];
    const trunk = quad([x, ground], [x + lean * tall * 0.05, ground - tall * 0.5], [x + lean * tall * 0.3, ground - tall]);
    stroke(trunk, t => tall * 0.062 * (1 - 0.72 * t), line, 0.96);
    for (let n = 0; n < 5; n++) {
      const t = 0.42 + n * 0.145;
      const [bx, by] = trunk[Math.min(trunk.length - 1, Math.round(t * (trunk.length - 1)))];
      const side = n % 2 ? 1 : -1;
      const cx = bx + side * tall * (0.2 - n * 0.026) * (0.8 + rand() * 0.4);
      const cy = by - tall * 0.02;
      const rx = tall * (0.25 - n * 0.02) * (0.85 + rand() * 0.3);
      const ry = rx * 0.24;
      stroke([[bx, by + tall * 0.03], [(bx + cx) / 2, by + tall * 0.005], [cx, cy]], s => tall * 0.022 * (1 - 0.6 * s), line, 0.9);
      // Needles: short strokes fanned over a pad, dense in the middle.
      for (let s = 0; s < 58; s++) {
        const a = rand() * Math.PI * 2;
        const q = Math.sqrt(rand());
        const nx = cx + Math.cos(a) * rx * q;
        const ny = cy + Math.sin(a) * ry * q;
        const up = -Math.PI / 2 + (nx - cx) / rx * 0.95 + (rand() - 0.5) * 0.5;
        const l = tall * (0.045 + rand() * 0.035);
        stroke([[nx, ny], [nx + Math.cos(up) * l, ny + Math.sin(up) * l]], s2 => Math.max(0.6, tall * 0.018 * (1 - 0.7 * s2)), line, 0.78);
      }
    }
  };

  const first = plan.houses[0];
  const at = (x: number) => first.x + (x - 146) * scale;
  const west = at(-6);
  const east = at(650);

  // The bank: terraces of dark earth, a dry-stone wall down to the water.
  const terrace = (from: number, to: number, lift: number, depth: number, seed: number) => {
    const shape: number[] = [from - 40 * scale, plan.waterline + 1];
    const steps = 40;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const ends = Math.pow(Math.sin(Math.PI * t), 0.42);
      const x = mix(from - 40 * scale, to + 40 * scale, t);
      shape.push(x, plan.waterline - (lift * ends + (noise.noise2(t * 9 + seed, seed) - 0.5) * 5) * scale * Math.min(1, ends * 1.6));
    }
    shape.push(to + 40 * scale, plan.waterline + 1);
    const [r, g, b] = WALL[depth];
    wash(shape, (x, y) => {
      const t = noise.fbm2(x * 0.05 + seed, y * 0.22, 3);
      const low = smoothstep(lift * scale, 0, plan.waterline - y);
      const k = 0.7 + 0.75 * t;
      return [r * k, g * k, b * k, depth === 0 ? 0.97 : 0.92 - 0.6 * low];
    });
  };

  const byDepth = (depth: number) => plan.houses.filter(item => item.depth === depth);
  terrace(west + 90 * scale, east - 120 * scale, 46, 2, 5);
  byDepth(2).forEach(house);
  terrace(west + 30 * scale, east - 40 * scale, 22, 1, 9);
  pine(at(292), plan.waterline - 24 * scale, 70 * scale, 1, -1, 7);
  pine(at(524), plan.waterline - 20 * scale, 52 * scale, 1, 1, 21);
  byDepth(1).forEach(item => (item.kind === 'tower' ? tower(item) : house(item)));
  terrace(west, east, 8, 0, 14);
  pine(at(26), plan.waterline - 5 * scale, 82 * scale, 0, 1, 3);
  byDepth(0).forEach(house);
  pine(at(612), plan.waterline - 4 * scale, 50 * scale, 0, -1, 11);

  // The jetty, and the last line of the bank against the lake.
  const jetty = at(306);
  const deck = plan.waterline - 4 * scale;
  for (let n = 0; n < 4; n++) {
    stroke([[jetty + n * 13 * scale, deck], [jetty + n * 13 * scale, plan.waterline + 2]], () => Math.max(0.8, 1.6 * scale), LINE[0], 0.95);
  }
  stroke([[jetty - 6 * scale, deck], [jetty + 46 * scale, deck]], () => Math.max(1, 2.4 * scale), WALL[0], 1);

  return { width: sheet.width, height: sheet.height, top, left: -margin, pixels: (sheet as InkSheet).pixels };
};
