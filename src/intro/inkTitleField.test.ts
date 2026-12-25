import { describe, expect, it } from 'vitest';
import {
  carryInk,
  chooseSampleStep,
  createInkField,
  INK_KIND,
  meanDisplacement,
  particleAppearance,
  sampleInkPoints,
  stepInkField,
  type FieldStepInput,
  type InkField,
} from './inkTitleField';

const fixed = () => 0.5;

/** A w×h RGBA bitmap with an opaque rectangle. */
const bitmap = (w: number, h: number, box: { x0: number; y0: number; x1: number; y1: number }) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = box.y0; y < box.y1; y++) for (let x = box.x0; x < box.x1; x++) data[(y * w + x) * 4 + 3] = 255;
  return data;
};

const step = (field: InkField, frames: number, overrides: Partial<FieldStepInput> = {}, startTime = 10) => {
  for (let i = 0; i < frames; i++) {
    stepInkField(field, {
      time: startTime + i / 60, dt: 1, pointer: null, radius: 80, scatter: 0, centerX: 50, centerY: 50,
      ...overrides,
    });
  }
};

describe('ink wordmark sampling', () => {
  it('places points only inside the painted glyph area', () => {
    const data = bitmap(40, 20, { x0: 10, y0: 4, x1: 30, y1: 16 });
    const points = sampleInkPoints(data, 40, 20, 2, 110, fixed);
    expect(points.length / 2).toBe(10 * 6);
    for (let i = 0; i < points.length; i += 2) {
      expect(points[i]).toBeGreaterThanOrEqual(10);
      expect(points[i]).toBeLessThan(30);
      expect(points[i + 1]).toBeGreaterThanOrEqual(4);
      expect(points[i + 1]).toBeLessThan(16);
    }
  });

  it('coarsens the grid so the particle budget is respected', () => {
    const data = bitmap(200, 100, { x0: 0, y0: 0, x1: 200, y1: 100 });
    const chosen = chooseSampleStep(data, 200, 100, 2, 1000);
    expect(chosen).toBeGreaterThan(2);
    expect(sampleInkPoints(data, 200, 100, chosen, 110, fixed).length / 2).toBeLessThanOrEqual(1000);
    expect(chooseSampleStep(data, 200, 100, 2, 1_000_000)).toBe(2);
    expect(chooseSampleStep(new Uint8ClampedArray(400), 10, 10, 3, 100)).toBe(3);
  });
});

describe('ink field motion', () => {
  const homes = Float32Array.from([40, 50, 50, 50, 60, 50, 50, 40, 50, 60]);

  it('gathers scattered mist into the wordmark, left to right', () => {
    let n = 0;
    const random = () => [0.1, 0.9, 0.3, 0.7, 0.5][n++ % 5];
    const field = createInkField(homes, { spreadX: 400, spreadY: 300, random });
    expect(meanDisplacement(field)).toBeGreaterThan(50);
    // The leftmost home is written first.
    expect(field.delay[0]).toBeLessThan(field.delay[2]);
    expect(particleAppearance(field, 2, 0)).toBe(0);
    step(field, 600, {}, 0);
    expect(meanDisplacement(field)).toBeLessThan(1.5);
    expect(particleAppearance(field, 2, 10)).toBe(1);
  });

  it('pushes nearby ink away from the pointer and lets it settle back', () => {
    const field = createInkField(homes, { spreadX: 0, spreadY: 0, settled: true, random: fixed });
    step(field, 20, { pointer: { x: 46, y: 50, vx: 0, vy: 0, strength: 1 } });
    expect(Math.hypot(field.x[2] - 60, field.y[2] - 50)).toBeGreaterThan(3);
    expect(field.energy[1]).toBeGreaterThan(0.1);
    step(field, 600);
    expect(meanDisplacement(field)).toBeLessThan(1.5);
  });

  it('cannot stir the crystal ball\'s mist, which is behind glass', () => {
    const field = createInkField(homes, {
      spreadX: 0, spreadY: 0, settled: true, random: fixed,
      kinds: [INK_KIND.ink, INK_KIND.ink, INK_KIND.crystal, INK_KIND.ink, INK_KIND.scar],
    });
    expect(Array.from(field.kind)).toEqual([0, 0, 2, 0, 1]);
    step(field, 20, { pointer: { x: 46, y: 50, vx: 0, vy: 0, strength: 1 } });
    expect(Math.hypot(field.x[2] - 60, field.y[2] - 50)).toBeLessThan(1);
    expect(field.energy[2]).toBe(0);
    expect(Math.hypot(field.x[0] - 40, field.y[0] - 50)).toBeGreaterThan(1);
    expect(createInkField(homes, { spreadX: 0, spreadY: 0 }).kind.every(k => k === INK_KIND.ink)).toBe(true);
  });

  it('leaves ink outside the pointer radius untouched', () => {
    const field = createInkField(homes, { spreadX: 0, spreadY: 0, settled: true, random: fixed });
    step(field, 30, { pointer: { x: 500, y: 500, vx: 0, vy: 0, strength: 1 }, radius: 40 });
    expect(meanDisplacement(field)).toBeLessThan(1);
  });

  it('disperses the ink outward and upward when the visitor enters', () => {
    const field = createInkField(homes, { spreadX: 0, spreadY: 0, settled: true, random: fixed });
    step(field, 45, { scatter: 1 });
    expect(meanDisplacement(field)).toBeGreaterThan(20);
    expect(field.x[0]).toBeLessThan(40);
    expect(field.x[2]).toBeGreaterThan(60);
    expect(field.y[1]).toBeLessThan(50);
  });

  it('carries ink over to rewritten letters without a jump, each kind to its own', () => {
    const line = (n: number, width: number) => Float32Array.from({ length: n * 2 }, (_, i) => (i % 2 ? 50 : ((i / 2) * width) / n));
    const kinds = (n: number) => Array.from({ length: n }, (_, i) => (i % 5 === 0 ? INK_KIND.scar : INK_KIND.ink));
    const old = createInkField(line(100, 400), { spreadX: 60, spreadY: 40, kinds: kinds(100) });
    step(old, 40, {}, 0);
    const next = createInkField(line(140, 300), { spreadX: 0, spreadY: 0, settled: true, kinds: kinds(140) });
    carryInk(old, next);
    for (let i = 0; i < next.count; i++) {
      const j = Array.from(old.x).findIndex((x, n) => x === next.x[i] && old.y[n] === next.y[i]);
      expect(j).toBeGreaterThanOrEqual(0);
      expect(old.kind[j]).toBe(next.kind[i]);
      expect([next.vx[i], next.vy[i], next.delay[i]]).toEqual([old.vx[j], old.vy[j], old.delay[j]]);
      // Matched by place in the word: the same share of the way along both.
      expect(Math.abs(old.hx[j] / 400 - next.hx[i] / 300)).toBeLessThan(0.08);
    }
  });

  it('stays finite with degenerate input', () => {
    const field = createInkField(homes, { spreadX: 0, spreadY: 0, settled: true, random: () => 0 });
    step(field, 10, { pointer: { x: 50, y: 50, vx: 0, vy: 0, strength: 1 }, dt: 50 });
    for (let i = 0; i < field.count; i++) {
      expect(Number.isFinite(field.x[i])).toBe(true);
      expect(Number.isFinite(field.y[i])).toBe(true);
    }
    expect(createInkField(new Float32Array(0), { spreadX: 1, spreadY: 1 }).count).toBe(0);
  });
});
