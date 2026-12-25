import { describe, expect, it } from 'vitest';
import { LAMP_COUNT, planNight, SEA_LEVEL, SEA_TOP, skylineAt, WOLF_SKYLINE } from './nightPlan';
import { paintLampVillage } from './lampVillage';
import { buildTerrain } from './terrain';
import { GREAT_RANGE, paintWolfMountain } from './wolfMountain';

const SCREENS = [[1440, 900], [1920, 1080], [2560, 1080], [1024, 768], [844, 390], [390, 844], [375, 667], [320, 568]] as const;

describe('the wolf on the skyline', () => {
  it('passes through its own outline and never overshoots an ear', () => {
    for (const [across, height] of WOLF_SKYLINE) expect(skylineAt(across)).toBeCloseTo(height, 5);
    const tallest = Math.max(...WOLF_SKYLINE.map(point => point[1]));
    for (let u = -8; u <= 7; u += 0.01) {
      expect(skylineAt(u)).toBeLessThan(tallest + 0.03);
      expect(skylineAt(u)).toBeGreaterThan(-0.01);
    }
  });

  it('has twin summits, not alike, with a saddle between them and a lower range beside them', () => {
    const [left, saddle, right] = [-0.5, 0, 0.5].map(skylineAt);
    expect(left).toBeGreaterThan(saddle + 0.3);
    expect(right).toBeGreaterThan(saddle + 0.3);
    expect(left - right).toBeGreaterThan(0.05);
    for (let u = -7.4; u < -1.1; u += 0.1) expect(skylineAt(u)).toBeLessThan(right - 0.25);
  });
});

describe('the sea of mist', () => {
  it('covers the brow and the whole back, and leaves only the two peaks standing', () => {
    const clear: number[] = [];
    for (let u = -8; u <= 7; u += 0.01) if (skylineAt(u) > SEA_LEVEL + 0.06) clear.push(u);
    for (const u of clear) expect(Math.abs(Math.abs(u) - 0.5)).toBeLessThan(0.48);
    expect(clear.some(u => u < 0)).toBe(true);
    expect(clear.some(u => u > 0)).toBe(true);
    expect(SEA_TOP).toBeGreaterThan(SEA_LEVEL);
  });
});

describe('the composition', () => {
  it.each(SCREENS)('fits %i x %i: both peaks and the village lamps, all on screen', (width, height) => {
    const plan = planNight(width, height);
    expect(plan.lamps).toHaveLength(LAMP_COUNT);
    for (const peak of [-0.52, 0.51]) {
      expect(plan.head.x + peak * plan.unit).toBeGreaterThan(0);
      expect(plan.head.x + peak * plan.unit).toBeLessThan(width);
    }
    for (const lamp of plan.lamps) {
      expect(lamp.x - lamp.width).toBeGreaterThan(0);
      expect(lamp.x + lamp.width).toBeLessThan(width);
      expect(lamp.y).toBeLessThan(plan.waterline);
      expect(plan.houses.some(house => Math.abs(lamp.x - house.x) < house.width / 2)).toBe(true);
    }
    expect(plan.waterline).toBeLessThan(height);
    expect(plan.boat.x - plan.boat.size).toBeGreaterThan(0);
    expect(plan.boat.y).toBeLessThan(height);
  });

  it('leaves the wolf clear of the middle column on a landscape screen', () => {
    const plan = planNight(1440, 900);
    expect(plan.head.x - plan.unit * 0.6).toBeGreaterThan(1440 / 2 + 190);
  });
});

describe('weathered relief', () => {
  it('is the same country every time, dry land above the lake, and rain cuts into it', () => {
    const spec = { ...GREAT_RANGE, cell: 0.05, from: -1.5, to: 1.5 };
    const land = buildTerrain(spec);
    expect(buildTerrain(spec).height).toEqual(land.height);
    expect(Math.min(...land.height)).toBeGreaterThanOrEqual(0);
    expect(land.height.every(Number.isFinite)).toBe(true);
    expect(buildTerrain({ ...spec, rain: 0 }).height).not.toEqual(land.height);
  });
});

describe('the painted mountain and village', () => {
  const layout = { width: 480, height: 300, margin: 20, dpr: 1 };
  const plan = planNight(layout.width, layout.height);
  const alphaAt = (piece: { width: number; top: number; left: number; pixels: Uint8ClampedArray }, x: number, y: number) =>
    piece.pixels[(Math.round(y - piece.top) * piece.width + Math.round(x - piece.left)) * 4 + 3];
  const lumAt = (piece: { width: number; top: number; left: number; pixels: Uint8ClampedArray }, x: number, y: number) =>
    piece.pixels[(Math.round(y - piece.top) * piece.width + Math.round(x - piece.left)) * 4];

  it('stands under a clear sky, solid at the summits and lost in the mist at its foot, the same every time', () => {
    const range = paintWolfMountain(plan, layout);
    const x = plan.head.x - 0.5 * plan.unit;
    expect(alphaAt(range, x, range.top + 1)).toBe(0);
    expect(alphaAt(range, x, plan.waterline - plan.unit)).toBeGreaterThan(230);
    expect(alphaAt(range, x, plan.waterline - 2)).toBeLessThan(120);
    expect(paintWolfMountain(plan, layout)).toEqual(range);
  });

  it('is the outline that the lake and the mist go by', () => {
    const wide = { width: 900, height: 300, margin: 0, dpr: 1 };
    const place = planNight(wide.width, wide.height);
    const range = paintWolfMountain(place, wide);
    let off = 0;
    let count = 0;
    for (let x = 4; x < wide.width - 4; x += 5) {
      let y = Math.floor(range.top) + 1;
      while (y < place.waterline - 1 && alphaAt(range, x, y) < 60) y++;
      off += Math.abs((place.waterline - y) / place.unit - skylineAt((x - place.head.x) / place.unit));
      count++;
    }
    expect(off / count).toBeLessThan(0.05);
  });

  it('is night rock, never brighter than a wash of moonlight', () => {
    const range = paintWolfMountain(plan, layout);
    for (let o = 0; o < range.pixels.length; o += 4) if (range.pixels[o + 3] > 0 && range.pixels[o] > 150) throw new Error('too bright');
    expect(lumAt(range, plan.head.x - 0.62 * plan.unit, plan.head.y - 0.4 * plan.unit)).toBeLessThan(120);
  });

  it('builds the houses where the lamps will be', () => {
    const village = paintLampVillage(plan, layout);
    for (const lamp of plan.lamps) expect(alphaAt(village, lamp.x, lamp.y)).toBeGreaterThan(200);
    expect(alphaAt(village, plan.head.x + plan.unit, plan.waterline - 30)).toBe(0);
  });
});
