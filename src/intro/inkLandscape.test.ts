import { describe, expect, it } from 'vitest';
import {
  createValueNoise,
  MOON_DISC_FRACTION,
  paintCloudWisp,
  paintCrescent,
  paintLake,
  paintMistBank,
  paintMistCurl,
  paintMistSea,
  paintMoonShade,
  renderLandscapePiece,
} from './inkLandscape';
import { planNight, SEA_LEVEL, SEA_TOP } from './nightPlan';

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

describe('the cloud the moon goes behind', () => {
  it('lies over the moon and never shows the edge of its sheet', () => {
    const [w, h] = [240, 114];
    const shade = paintMoonShade(w, h, 5);
    const alpha = (x: number, y: number) => shade[(y * w + x) * 4 + 3];
    let over = 0;
    for (let y = h / 2 - 10; y < h / 2 + 10; y++) for (let x = w / 2 - 10; x < w / 2 + 10; x++) over += alpha(x, y);
    expect(over / 400).toBeGreaterThan(90);
    for (let x = 0; x < w; x++) { expect(alpha(x, 0)).toBeLessThan(4); expect(alpha(x, h - 1)).toBeLessThan(4); }
    for (let y = 0; y < h; y++) { expect(alpha(0, y)).toBeLessThan(4); expect(alpha(w - 1, y)).toBeLessThan(4); }
  });
});

describe('mist', () => {
  const alphaAt = (pixels: Uint8ClampedArray, w: number, x: number, y: number) => pixels[(y * w + x) * 4 + 3];

  it('banks dissolve at every edge, so they can drift', () => {
    const [w, h] = [320, 60];
    const bank = paintMistBank(w, h, 8);
    let ink = 0;
    for (let i = 3; i < bank.length; i += 4) ink += bank[i];
    expect(ink).toBeGreaterThan(0);
    for (let y = 0; y < h; y++) {
      expect(alphaAt(bank, w, 0, y)).toBe(0);
      expect(alphaAt(bank, w, w - 1, y)).toBeLessThan(4);
    }
    for (let x = 0; x < w; x++) expect(alphaAt(bank, w, x, h - 1)).toBeLessThan(4);
  });

  it('the rising sea is clear sky above its surface and hides what lies below', () => {
    const [w, h] = [400, 80];
    const sea = paintMistSea(w, h, 29);
    const row = (up: number) => Math.floor(h * (1 - up / SEA_TOP));
    for (let x = 40; x < 360; x += 8) {
      expect(alphaAt(sea, w, x, 0)).toBe(0);
      expect(alphaAt(sea, w, x, row(SEA_LEVEL - 0.6))).toBeGreaterThan(200);
      expect(alphaAt(sea, w, x, row(0.1))).toBeGreaterThan(230);
    }
    for (let y = 0; y < h; y++) expect(alphaAt(sea, w, 0, y)).toBe(0);
    expect(paintMistSea(w, h, 29)).toEqual(sea);
  });

  it('curls are round and leave their corners clear', () => {
    const curl = paintMistCurl(64, 3);
    expect(alphaAt(curl, 64, 0, 0)).toBe(0);
    expect(alphaAt(curl, 64, 32, 32)).toBeGreaterThan(20);
  });
});

describe('lake and requests', () => {
  const layout = { width: 400, height: 300, margin: 20, dpr: 2 };

  it('lays the lake solid from the waterline to past the bottom of the screen', () => {
    const plan = planNight(layout.width, layout.height);
    const lake = paintLake(plan, layout);
    expect(lake.top).toBeCloseTo(plan.waterline, 0);
    expect(lake.top + lake.height / layout.dpr).toBeGreaterThan(layout.height);
    for (let i = 3; i < lake.pixels.length; i += 4) if (lake.pixels[i] !== 255) throw new Error('a hole in the lake');
  });

  it('answers worker requests with a transferable buffer of the right size', () => {
    const moon = renderLandscapePiece({ id: 3, kind: 'moon', size: 31.6 });
    expect(moon).toMatchObject({ id: 3, width: 32, height: 32 });
    expect(moon.buffer.byteLength).toBe(32 * 32 * 4);
    const cloud = renderLandscapePiece({ id: 5, kind: 'cloud', width: 90.2, height: 20 });
    expect(cloud).toMatchObject({ id: 5, width: 90, height: 20 });
    const mist = renderLandscapePiece({ id: 6, kind: 'mist', width: 90.2, height: 20, seed: 1 });
    expect(mist).toMatchObject({ id: 6, width: 90, height: 20 });
    const sea = renderLandscapePiece({ id: 11, kind: 'sea', width: 90.2, height: 20, seed: 1 });
    expect(sea).toMatchObject({ id: 11, width: 90, height: 20 });
    for (const request of [
      { id: 7, kind: 'far', layout }, { id: 8, kind: 'village', layout }, { id: 9, kind: 'lake', layout },
      { id: 10, kind: 'wolf', layout },
    ] as const) {
      const piece = renderLandscapePiece(request);
      expect(piece.id).toBe(request.id);
      expect(piece.width).toBe((400 + 40) * 2);
      expect(piece.buffer.byteLength).toBe(piece.width * piece.height * 4);
    }
  });
});
