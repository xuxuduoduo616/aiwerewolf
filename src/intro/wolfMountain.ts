/**
 * Paints the mountains: the great range across the lake, whose twin summits
 * stand like a wolf's ears if you care to see them, and a paler one far behind.
 * The rock is real relief (see terrain.ts) in ink: moonlight grazes its crests
 * and right-hand faces, gullies hold the dark, pines stand on its spurs, and
 * its foot is lost in the mist. Pure pixels; runs in the landscape worker.
 */
import { clamp, createSheet, createValueNoise, eachCovered, layInk, mix, mulberry32, smoothstep, type Rgb } from './inkNoise';
import type { NightPlan } from './nightPlan';
import type { RidgeLayout, RidgePiece } from './inkLandscape';
import { buildTerrain, type TerrainSpec } from './terrain';

interface RangeSpec extends TerrainSpec {
  /** Scorched ink of the shadows, the haze that pales what is far, the light. */
  ink: Rgb;
  haze: Rgb;
  light: Rgb;
  /** How much farther ground shows above nearer: the eye is a little above the lake. */
  tilt: number;
  /** 0..1: how hazy the whole range is, and how strongly the moon lights it. */
  veil: number;
  moon: number;
  /** Pines on the spurs, per square unit. */
  pines: number;
  /** How solid the range stands in the haze, 0..1. */
  body: number;
}

export const GREAT_RANGE: RangeSpec = {
  seed: 61, from: -8.4, to: 5.2, deep: 3.3, cell: 0.0135, rough: 0.46, rain: 0.42,
  summits: [
    // The twin summits, neither alike: a steep horn, and a broader head with a shoulder.
    [-0.46, 1.9, 1.24, 1.5], [0.56, 1.75, 1.16, 1.4], [0.98, 1.95, 0.9, 1.2], [-0.95, 2.1, 0.86, 1.2], [0.1, 2.3, 0.86, 1.1],
    // Spurs coming down to the lake.
    [-0.35, 1.05, 0.62, 0.8], [0.75, 0.95, 0.52, 0.8], [1.5, 1.6, 0.66, 1.1],
    // The long back, falling away to the left behind the village in one uneven line.
    [-1.35, 2.3, 0.66, 1.2], [-1.9, 2.5, 0.6, 1.3], [-2.75, 2.3, 0.5, 1.4], [-3.7, 2.4, 0.74, 1.5], [-4.25, 2.1, 0.9, 1.5],
    [-5.05, 2.4, 0.78, 1.5], [-6.1, 2.3, 0.5, 1.5], [-7.4, 2.3, 0.34, 1.4],
    [-4.7, 1.2, 0.46, 1.0], [-3.2, 1.3, 0.34, 1.0], [-1.5, 1.4, 0.34, 0.9],
    [2.3, 1.9, 0.44, 1.0], [3.2, 2.1, 0.32, 1.0], [4.3, 2.0, 0.24, 1.0],
  ],
  ink: [9, 12, 17], haze: [52, 62, 75], light: [168, 178, 191], tilt: 0.055, veil: 0, moon: 1, pines: 300, body: 1,
};

/** Another range far beyond it, no more than a breath on the paper. */
export const FAR_RANGE: RangeSpec = {
  seed: 23, from: -8.4, to: 5.2, deep: 2.2, cell: 0.022, rough: 0.5, rain: 0.5,
  summits: [
    [-7.2, 1.2, 0.86, 1.2], [-5.75, 1.1, 1.08, 1.0], [-5.1, 1.3, 0.84, 1.0], [-3.2, 1.2, 0.74, 1.3], [-2.35, 1.1, 0.86, 1.1], [-1.5, 1.3, 0.7, 1.1],
    [0.1, 1.2, 0.92, 1.0], [1.75, 1.2, 0.8, 1.0], [2.5, 1.1, 1.02, 1.1], [3.4, 1.3, 0.78, 1.2], [4.4, 1.2, 0.6, 1.2],
  ],
  ink: [20, 27, 35], haze: [44, 54, 66], light: [104, 116, 130], tilt: 0.03, veil: 0.3, moon: 0.5, pines: 0, body: 0.72,
};

const LIGHT = (() => { const l = Math.hypot(0.78, 0.5, 0.3); return [0.78 / l, 0.5 / l, 0.3 / l] as const; })();

export const paintRange = (spec: RangeSpec, plan: NightPlan, layout: RidgeLayout): RidgePiece => {
  const { margin, dpr } = layout;
  const { unit, waterline, head } = plan;
  const { columns: gridW, rows: gridD, height } = buildTerrain(spec);
  const noise = createValueNoise(spec.seed + 7);
  const columns = Math.max(1, Math.ceil((layout.width + margin * 2) * dpr));
  const px = unit * dpr;

  // Light on every grid cell, and how deep it lies below its surroundings.
  const lit = new Float32Array(gridW * gridD);
  const steep = new Float32Array(gridW * gridD);
  for (let r = 0; r < gridD; r++) {
    for (let c = 0; c < gridW; c++) {
      const o = r * gridW + c;
      const l = height[r * gridW + Math.max(0, c - 1)];
      const e = height[r * gridW + Math.min(gridW - 1, c + 1)];
      const n = height[Math.max(0, r - 1) * gridW + c];
      const f = height[Math.min(gridD - 1, r + 1) * gridW + c];
      const gx = (e - l) / (2 * spec.cell);
      const gz = (f - n) / (2 * spec.cell);
      const len = Math.hypot(gx, 1, gz);
      // Toward the moon: right, up, and a little toward the lake.
      lit[o] = (-gx * LIGHT[0] + LIGHT[1] + gz * LIGHT[2]) / len;
      steep[o] = 1 - 1 / len;
    }
  }

  let peak = 0;
  for (let i = 0; i < height.length; i++) if (height[i] > peak) peak = height[i];
  const devWater = Math.ceil(waterline * dpr);
  const devTop = Math.max(0, Math.floor(devWater - (peak + spec.tilt * spec.deep + 0.05) * px));
  const rows = Math.max(1, devWater - devTop);
  const sheet = createSheet(columns, rows);
  const { pixels } = sheet;

  const stride = Math.min(1, 1.6 / (spec.cell * px));
  const trees: Array<[number, number, number, number]> = [];
  const rand = mulberry32(spec.seed + 3);
  const treeChance = (spec.pines * stride * spec.cell) / px;

  for (let c = 0; c < columns; c++) {
    const u = (c / dpr - margin - head.x) / unit;
    const gx = clamp((u - spec.from) / spec.cell, 0, gridW - 1.001);
    const g0 = Math.floor(gx);
    const gu = gx - g0;
    let horizon = 0; // device px above the water already painted
    for (let gz = 0; gz < gridD - 1.001; gz += stride) {
      const r0 = Math.floor(gz);
      const gv = gz - r0;
      const o = r0 * gridW + g0;
      const w00 = (1 - gu) * (1 - gv);
      const w10 = gu * (1 - gv);
      const w01 = (1 - gu) * gv;
      const w11 = gu * gv;
      const z = gz * spec.cell;
      const land = height[o] * w00 + height[o + 1] * w10 + height[o + gridW] * w01 + height[o + gridW + 1] * w11;
      if (land < 0.004) continue;
      // Fine rock the grid is too coarse for.
      const chip = noise.fbm2(u * 46, z * 46 + land * 30, 3) - 0.5;
      const up = (land + chip * 0.008 + spec.tilt * z) * px;
      if (up <= horizon) continue;

      const light = lit[o] * w00 + lit[o + 1] * w10 + lit[o + gridW] * w01 + lit[o + gridW + 1] * w11;
      const sheer = steep[o] * w00 + steep[o + 1] * w10 + steep[o + gridW] * w01 + steep[o + gridW + 1] * w11;
      const far = smoothstep(0.5, spec.deep, z);
      // Dry-brush strokes (皴) run down the faces and break the light up.
      const cun = noise.fbm2(u * 30 + z * 8, land * 9 + z * 5, 3);
      const face = smoothstep(0.26, 0.96, light + chip * 0.16 + (cun - 0.5) * 0.22);
      const moonward = Math.exp(-(((u - 0.4) / 3) ** 2));
      const glow = clamp(face * (0.2 + 0.4 * moonward) * spec.moon * (0.62 + 0.38 * smoothstep(0.1, 0.9, land)), 0, 1);
      const pale = clamp(0.04 + 0.42 * far + spec.veil + 0.16 * (1 - sheer) + (cun - 0.5) * 0.16, 0, 1);

      const from = Math.floor(horizon);
      const to = Math.min(rows, up);
      for (let y = from; y < to; y++) {
        const cover = Math.min(1, to - y) - (y < horizon ? horizon - y : 0);
        if (cover <= 0) continue;
        // Mist lies thick at the foot and thins upward.
        const high = (y + 0.5) / px;
        const wisp = noise.noise2(u * 1.7 + 5, high * 4);
        const foot = smoothstep(0.02, 0.4 + 0.24 * wisp, high);
        const soak = clamp(pale + (1 - foot) * 0.5, 0, 1);
        layInk(sheet, c, rows - 1 - y,
          mix(mix(spec.ink[0], spec.haze[0], soak), spec.light[0], glow),
          mix(mix(spec.ink[1], spec.haze[1], soak), spec.light[1], glow),
          mix(mix(spec.ink[2], spec.haze[2], soak), spec.light[2], glow),
          cover * (0.1 + 0.9 * foot) * spec.body);
      }
      horizon = up;

      // Pines: in groves, on ground gentle enough to hold them, below the bare tops.
      if (spec.pines > 0 && rand() < treeChance * 4 && land > 0.16 && land < 1.12) {
        const grove = noise.fbm2(u * 3.4 + 80, z * 3.4 + 9, 3);
        if (grove > 0.53 && sheer < 0.46) trees.push([c, rows - up, (0.024 + 0.03 * rand()) * px * (1 - 0.35 * far), clamp(pale * 0.7, 0, 1)]);
      }
    }
  }

  for (let n = trees.length - 1; n >= 0; n--) {
    const [x, y, tall, pale] = trees[n];
    const high = (rows - y) / px;
    const alpha = 0.85 * smoothstep(0.08, 0.5, high);
    const tone = [0, 1, 2].map(k => mix(spec.ink[k] * 0.6, spec.haze[k], pale));
    // A ragged spindle: three tiers of boughs around a leaning trunk.
    const w = tall * 0.3;
    const lean = (rand() - 0.5) * w * 0.5;
    const poly = [x - w * 0.5, y + 1, x - w * 0.2, y - tall * 0.3, x - w * 0.42, y - tall * 0.34, x - w * 0.14, y - tall * 0.66, x + lean, y - tall,
      x + w * 0.16, y - tall * 0.62, x + w * 0.4, y - tall * 0.36, x + w * 0.18, y - tall * 0.28, x + w * 0.5, y + 1];
    eachCovered(poly, columns, rows, (tx, ty, coverage) => layInk(sheet, tx, ty, tone[0], tone[1], tone[2], alpha * coverage));
  }
  return { width: columns, height: rows, top: devTop / dpr, left: -margin, pixels };
};

export const paintWolfMountain = (plan: NightPlan, layout: RidgeLayout): RidgePiece => paintRange(GREAT_RANGE, plan, layout);
export const paintFarRange = (plan: NightPlan, layout: RidgeLayout): RidgePiece => paintRange(FAR_RANGE, plan, layout);
