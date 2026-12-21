import { describe, expect, it } from 'vitest';
import {
  INTRO_RANGES,
  createValueNoise,
  MOON_DISC_FRACTION,
  paintCloudWisp,
  paintCrescent,
  paintRidgeLayer,
  renderLandscapePiece,
  ridgeHeights,
} from './inkLandscape';

const pixel = (data: Uint8ClampedArray, size: number, x: number, y: number) => {
  const o = (Math.floor(y) * size + Math.floor(x)) * 4;
  return { lum: (data[o] + data[o + 1] + data[o + 2]) / 3, alpha: data[o + 3] };
};

describe('value noise', () => {
  it('is deterministic and stays in 0..1', () => {
    const a = createValueNoise(9);
    const b = createValueNoise(9);
    for (let i = 0; i < 200; i++) {
      const x = i * 0.37 - 20;
      const y = i * 0.11;
      expect(a.noise2(x, y)).toBe(b.noise2(x, y));
      expect(a.fbm2(x, y, 4)).toBeGreaterThanOrEqual(0);
      expect(a.fbm2(x, y, 4)).toBeLessThanOrEqual(1);
    }
  });
});

describe('crescent moon', () => {
  const size = 180;
  const moon = paintCrescent(size);
  const radius = (size * MOON_DISC_FRACTION) / 2;

  it('leaves room around the disc for its glow', () => {
    expect(moon.length).toBe(size * size * 4);
    expect(pixel(moon, size, 2, 2).alpha).toBe(0);
    expect(pixel(moon, size, size / 2 + radius * 1.1, size / 2).alpha).toBe(0);
  });

  it('is a hook: bright along the lower-right limb, the unlit disc left as sky', () => {
    const limb = pixel(moon, size, size / 2 + radius * 0.62, size / 2 + radius * 0.62);
    const inside = pixel(moon, size, size / 2 - radius * 0.2, size / 2 - radius * 0.2);
    expect(limb.alpha).toBeGreaterThan(200);
    expect(limb.lum).toBeGreaterThan(220);
    expect(inside.alpha).toBe(0);
  });

  it('renders the same crescent every time', () => {
    expect(paintCrescent(40)).toEqual(paintCrescent(40));
  });
});

describe('cloud wisp', () => {
  it('is a band with tapered ends', () => {
    const w = 300;
    const h = 60;
    const cloud = paintCloudWisp(w, h);
    const columnInk = (x: number) => {
      let sum = 0;
      for (let y = 0; y < h; y++) sum += cloud[(y * w + x) * 4 + 3];
      return sum;
    };
    expect(columnInk(0)).toBe(0);
    let middle = 0;
    for (let x = 120; x < 180; x++) middle += columnInk(x);
    expect(middle).toBeGreaterThan(0);
  });
});

describe('mountain ranges', () => {
  const layout = { width: 400, height: 300, margin: 20, dpr: 2 };

  it('stay in their band of the sky, near ranges lower than far ones', () => {
    const far = ridgeHeights(INTRO_RANGES.far, layout);
    const front = ridgeHeights(INTRO_RANGES.front, layout);
    expect(far.length).toBe((400 + 40) * 2);
    const mean = (values: Float32Array) => values.reduce((sum, v) => sum + v, 0) / values.length;
    expect(mean(front)).toBeGreaterThan(mean(far));
    for (const y of far) {
      expect(y).toBeGreaterThan(300 * 0.3);
      expect(y).toBeLessThan(300);
    }
  });

  it('paints ink below the ridge only, at device resolution', () => {
    const piece = paintRidgeLayer(INTRO_RANGES.near, layout);
    const ridge = ridgeHeights(INTRO_RANGES.near, layout);
    expect(piece.width).toBe(ridge.length);
    expect(piece.left).toBe(-20);
    const column = 300;
    const ridgeRow = Math.floor(ridge[column] * 2) - Math.floor(piece.top * 2);
    const at = (row: number) => piece.pixels[(row * piece.width + column) * 4 + 3];
    expect(at(Math.max(0, ridgeRow - 3))).toBe(0);
    expect(at(ridgeRow + 6)).toBeGreaterThan(150);
  });

  it('fades the far ranges into mist but keeps the front range solid to the bottom', () => {
    const far = paintRidgeLayer(INTRO_RANGES.far, layout);
    const front = paintRidgeLayer(INTRO_RANGES.front, layout);
    const lastRowAlpha = (p: typeof far) => {
      let sum = 0;
      for (let c = 0; c < p.width; c++) sum += p.pixels[((p.height - 1) * p.width + c) * 4 + 3];
      return sum / p.width;
    };
    expect(lastRowAlpha(far)).toBeLessThan(10);
    expect(lastRowAlpha(front)).toBeGreaterThan(200);
    expect(front.top + front.height / 2).toBeCloseTo(300, 0);
  });

  it('answers worker requests with a transferable buffer of the right size', () => {
    const moon = renderLandscapePiece({ id: 3, kind: 'moon', size: 31.6 });
    expect(moon).toMatchObject({ id: 3, width: 32, height: 32 });
    expect(moon.buffer.byteLength).toBe(32 * 32 * 4);
    const cloud = renderLandscapePiece({ id: 5, kind: 'cloud', width: 90.2, height: 20 });
    expect(cloud).toMatchObject({ id: 5, width: 90, height: 20 });
    const range = renderLandscapePiece({ id: 4, kind: 'range', range: 'mid', layout });
    expect(range.buffer.byteLength).toBe(range.width * range.height * 4);
  });
});
