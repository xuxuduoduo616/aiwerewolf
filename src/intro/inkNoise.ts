/**
 * The raw materials of the intro's ink painting: seeded randomness, value
 * noise, and a small anti-aliased polygon rasteriser that lays washes over an
 * RGBA sheet. Pure functions, so they run in the Web Worker, on the main
 * thread and in unit tests alike.
 */

export const mulberry32 = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export interface ValueNoise {
  noise2(x: number, y: number): number;
  fbm2(x: number, y: number, octaves: number): number;
}

/** Smooth 2D value noise in 0..1. */
export const createValueNoise = (seed: number): ValueNoise => {
  const rand = mulberry32(seed);
  const values = new Float32Array(256);
  const perm = new Uint8Array(512);
  for (let i = 0; i < 256; i++) { values[i] = rand(); perm[i] = i; }
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const swap = perm[i]; perm[i] = perm[j]; perm[j] = swap;
  }
  for (let i = 0; i < 256; i++) perm[i + 256] = perm[i];

  const noise2 = (x: number, y: number): number => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const X = x0 & 255;
    const Y = y0 & 255;
    const xf = x - x0;
    const yf = y - y0;
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
    const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
    const a = values[perm[perm[X] + Y]];
    const b = values[perm[perm[X + 1] + Y]];
    const c = values[perm[perm[X] + Y + 1]];
    const d = values[perm[perm[X + 1] + Y + 1]];
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const fbm2 = (x: number, y: number, octaves: number): number => {
    let sum = 0;
    let amp = 0.5;
    let norm = 0;
    let freq = 1;
    for (let o = 0; o < octaves; o++) {
      sum += amp * noise2(x * freq + o * 17.31, y * freq + o * 9.13);
      norm += amp;
      amp *= 0.5;
      freq *= 2.03;
    }
    return sum / norm;
  };
  return { noise2, fbm2 };
};

export const smoothstep = (edge0: number, edge1: number, value: number): number => {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

export const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

export type Rgb = readonly [number, number, number];

/** A transparent RGBA painting in device pixels. */
export interface InkSheet {
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
}

export const createSheet = (width: number, height: number): InkSheet => {
  const w = Math.max(1, Math.ceil(width));
  const h = Math.max(1, Math.ceil(height));
  return { width: w, height: h, pixels: new Uint8ClampedArray(w * h * 4) };
};

/** Lays one translucent touch of colour over whatever is already on the sheet. */
export const layInk = (sheet: InkSheet, x: number, y: number, r: number, g: number, b: number, alpha: number): void => {
  if (alpha <= 0.002 || x < 0 || y < 0 || x >= sheet.width || y >= sheet.height) return;
  const a = alpha > 1 ? 1 : alpha;
  const o = (y * sheet.width + x) * 4;
  const p = sheet.pixels;
  const under = p[o + 3] / 255;
  const out = a + under * (1 - a);
  p[o] = (r * a + p[o] * under * (1 - a)) / out;
  p[o + 1] = (g * a + p[o + 1] * under * (1 - a)) / out;
  p[o + 2] = (b * a + p[o + 2] * under * (1 - a)) / out;
  p[o + 3] = out * 255 + 0.5;
};

const SUBROWS = 4;

/**
 * Walks every pixel a polygon (flat x,y pairs, device px) touches and reports
 * how much of it is covered, 0..1. Even-odd rule.
 */
export const eachCovered = (
  poly: readonly number[],
  width: number,
  height: number,
  visit: (x: number, y: number, coverage: number) => void,
): void => {
  let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
  for (let i = 0; i < poly.length; i += 2) {
    minX = Math.min(minX, poly[i]); maxX = Math.max(maxX, poly[i]);
    minY = Math.min(minY, poly[i + 1]); maxY = Math.max(maxY, poly[i + 1]);
  }
  const x0 = Math.max(0, Math.floor(minX));
  const x1 = Math.min(width - 1, Math.ceil(maxX));
  if (x1 < x0) return;
  const row = new Float32Array(x1 - x0 + 1);
  const crossings: number[] = [];
  for (let y = Math.max(0, Math.floor(minY)); y <= Math.min(height - 1, Math.ceil(maxY)); y++) {
    row.fill(0);
    for (let s = 0; s < SUBROWS; s++) {
      const sy = y + (s + 0.5) / SUBROWS;
      crossings.length = 0;
      for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
        const yi = poly[i + 1];
        const yj = poly[j + 1];
        if ((yi > sy) !== (yj > sy)) crossings.push(poly[i] + ((sy - yi) / (yj - yi)) * (poly[j] - poly[i]));
      }
      crossings.sort((p, q) => p - q);
      for (let c = 0; c + 1 < crossings.length; c += 2) {
        const from = Math.max(x0, crossings[c]);
        const to = Math.min(x1 + 1, crossings[c + 1]);
        for (let x = Math.floor(from); x < to; x++) {
          row[x - x0] += Math.min(x + 1, to) - Math.max(x, from);
        }
      }
    }
    for (let x = x0; x <= x1; x++) {
      const coverage = row[x - x0] / SUBROWS;
      if (coverage > 0.004) visit(x, y, coverage > 1 ? 1 : coverage);
    }
  }
};

/** Outline of a brush stroke through points [x, y, width], pressed and lifted along the way. */
export const strokeOutline = (points: ReadonlyArray<readonly [number, number, number]>): number[] => {
  const left: number[] = [];
  const right: number[] = [];
  const last = points.length - 1;
  for (let i = 0; i <= last; i++) {
    const [ax, ay] = points[Math.max(0, i - 1)];
    const [bx, by] = points[Math.min(last, i + 1)];
    const length = Math.hypot(bx - ax, by - ay) || 1;
    const nx = -(by - ay) / length;
    const ny = (bx - ax) / length;
    const [x, y, w] = points[i];
    left.push(x + (nx * w) / 2, y + (ny * w) / 2);
    right.push(x - (nx * w) / 2, y - (ny * w) / 2);
  }
  for (let i = right.length - 2; i >= 0; i -= 2) left.push(right[i], right[i + 1]);
  return left;
};
