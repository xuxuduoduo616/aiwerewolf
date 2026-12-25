/**
 * Real relief for the intro's mountains. A landform is raised from a handful of
 * summits on a grid, broken up by ridged noise, then weathered: thousands of
 * raindrops run down it, cutting gullies and leaving spurs and screes, the way
 * water makes mountains. The painter looks across it from the lake, column by
 * column, so nearer spurs truly stand in front of farther ones.
 *
 * Lengths are in the units of the night plan; x runs across, z away from the
 * lake, heights stand above the water. Pure numbers from seeded noise.
 */
import { clamp, createValueNoise, mulberry32, smoothstep } from './inkNoise';

/** One summit: [across, away, height, reach]. Reach is where its slopes run out. */
export type Summit = readonly [number, number, number, number];

export interface TerrainSpec {
  seed: number;
  summits: readonly Summit[];
  /** The stretch of country the grid covers. */
  from: number;
  to: number;
  deep: number;
  /** Grid spacing. */
  cell: number;
  /** How broken the rock is, as a share of its height. */
  rough: number;
  /** Raindrops per grid cell. */
  rain: number;
}

export interface Terrain {
  spec: TerrainSpec;
  columns: number;
  rows: number;
  height: Float32Array;
}

/** Slopes steepen toward a summit, as real ones do, and run out flat. */
const slope = (t: number): number => (t <= 0 ? 0 : t * (0.42 + 0.58 * t));

const raise = (spec: TerrainSpec, columns: number, rows: number): Float32Array => {
  const noise = createValueNoise(spec.seed);
  const height = new Float32Array(columns * rows);
  for (let r = 0; r < rows; r++) {
    const z = r * spec.cell;
    for (let c = 0; c < columns; c++) {
      const x = spec.from + c * spec.cell;
      // Bend the country, so no slope is a cone and no ridge is straight.
      const bx = x + (noise.fbm2(x * 1.5 + 11, z * 1.5 + 3, 3) - 0.5) * 0.5;
      const bz = z + (noise.fbm2(x * 1.5 + 47, z * 1.5 + 29, 3) - 0.5) * 0.7;
      let land = 0;
      for (const [sx, sz, high, reach] of spec.summits) {
        if (Math.abs(sx - x) > reach * 1.4) continue;
        const near = Math.hypot(sx - x, sz - z) / reach;
        if (near > 1.4) continue;
        // The bend fades out right at the top, so summits stay where they are put.
        const hold = smoothstep(0, 0.3, near);
        const t = 1 - Math.hypot(sx - (x + (bx - x) * hold), (sz - (z + (bz - z) * hold)) * 0.86) / reach;
        const h = high * slope(t);
        // Joined softly, as slopes run together in a saddle.
        const k = 0.07;
        const m = clamp(0.5 + (h - land) / (2 * k), 0, 1);
        land = land + (h - land) * m + k * m * (1 - m);
      }
      if (land <= 0) continue;
      let ridges = 0;
      let amp = 0.5;
      let freq = 1.55;
      let carry = 1;
      for (let o = 0; o < 5; o++) {
        const n = 1 - Math.abs(2 * noise.noise2(bx * freq + o * 19.7, bz * freq + o * 7.1) - 1);
        const v = n * n * carry;
        ridges += amp * v;
        carry = clamp(v * 1.6, 0, 1);
        amp *= 0.46;
        freq *= 2.07;
      }
      height[r * columns + c] = Math.max(0, land + (ridges - 0.3) * spec.rough * smoothstep(0, 0.9, land));
    }
  }
  return height;
};

/** Rain: each drop runs downhill, taking rock where it is fast and dropping it where it slows. */
const weather = (height: Float32Array, columns: number, rows: number, drops: number, cell: number, seed: number): void => {
  const rand = mulberry32(seed);
  const scale = 1 / cell;
  for (let i = 0; i < height.length; i++) height[i] *= scale;
  for (let n = 0; n < drops; n++) {
    let x = 1 + rand() * (columns - 4);
    let y = 1 + rand() * (rows - 4);
    let dx = 0;
    let dy = 0;
    let speed = 1;
    let water = 1;
    let load = 0;
    for (let life = 0; life < 64; life++) {
      const cx = Math.floor(x);
      const cy = Math.floor(y);
      const u = x - cx;
      const v = y - cy;
      const o = cy * columns + cx;
      const a = height[o];
      const b = height[o + 1];
      const c = height[o + columns];
      const d = height[o + columns + 1];
      const gx = (b - a) * (1 - v) + (d - c) * v;
      const gy = (c - a) * (1 - u) + (d - b) * u;
      if (a + b + c + d <= 0) break;
      const here = a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
      dx = dx * 0.22 - gx * 0.78;
      dy = dy * 0.22 - gy * 0.78;
      const length = Math.hypot(dx, dy);
      if (length < 1e-6) break;
      dx /= length;
      dy /= length;
      x += dx;
      y += dy;
      if (x < 1 || y < 1 || x >= columns - 2 || y >= rows - 2) break;
      const nx = Math.floor(x);
      const ny = Math.floor(y);
      const nu = x - nx;
      const nv = y - ny;
      const p = ny * columns + nx;
      const next = height[p] * (1 - nu) * (1 - nv) + height[p + 1] * nu * (1 - nv)
        + height[p + columns] * (1 - nu) * nv + height[p + columns + 1] * nu * nv;
      const drop = next - here;
      const room = Math.max(-drop, 0.01) * speed * water * 4;
      if (load > room || drop > 0) {
        const lay = drop > 0 ? Math.min(drop, load) : (load - room) * 0.3;
        load -= lay;
        height[o] += lay * (1 - u) * (1 - v);
        height[o + 1] += lay * u * (1 - v);
        height[o + columns] += lay * (1 - u) * v;
        height[o + columns + 1] += lay * u * v;
      } else {
        const take = Math.min((room - load) * 0.3, -drop);
        load += take;
        // Taken from a little way around, so gullies are cut wide enough to see.
        height[o] -= take * 0.3;
        height[o + 1] -= take * 0.15;
        height[o - 1] -= take * 0.15;
        height[o + columns] -= take * 0.2;
        height[o - columns] -= take * 0.2;
      }
      speed = Math.sqrt(Math.max(0, speed * speed - drop * 4));
      water *= 0.98;
    }
  }
  // Weathered rock is worn smooth between its edges, and scree far smoother than the tops.
  for (let pass = 0; pass < 3; pass++) {
    const worn = Float32Array.from(height);
    for (let r = 1; r < rows - 1; r++) {
      for (let c = 1; c < columns - 1; c++) {
        const o = r * columns + c;
        const round = (worn[o - 1] + worn[o + 1] + worn[o - columns] + worn[o + columns]) * 0.25;
        const low = 1 - smoothstep(0.35, 1.02, worn[o] * cell);
        height[o] = worn[o] + (round - worn[o]) * (pass === 0 ? 0.42 + 0.4 * low : 0.8 * low);
      }
    }
  }
  for (let i = 0; i < height.length; i++) height[i] = Math.max(0, height[i] * cell);
};

export const buildTerrain = (spec: TerrainSpec): Terrain => {
  const columns = Math.ceil((spec.to - spec.from) / spec.cell) + 1;
  const rows = Math.ceil(spec.deep / spec.cell) + 1;
  const height = raise(spec, columns, rows);
  weather(height, columns, rows, Math.round(columns * rows * spec.rain), spec.cell, spec.seed + 1);
  return { spec, columns, rows, height };
};
