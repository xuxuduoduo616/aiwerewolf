import { describe, expect, it } from 'vitest';
import { createInkField, INK_KIND } from './inkTitleField';
import {
  clawDistance,
  clawMarks,
  clawOutline,
  clawPoint,
  clawTaper,
  crystalBall,
  crystalTargets,
  pointInPolygon,
  polygonCentroid,
  rakeInkField,
  wolfHead,
  type GlyphBox,
} from './wordmarkMotifs';

const W: GlyphBox = { char: 'W', x: 100, width: 150, top: 50, cap: 100, baseline: 150 };
const O: GlyphBox = { char: 'O', x: 400, width: 110, top: 50, cap: 100, baseline: 150 };

describe('claw marks', () => {
  const marks = clawMarks(W);

  it('rakes three parallel claws down from the upper right, through the letter', () => {
    expect(marks).toHaveLength(3);
    for (const mark of marks) {
      expect(mark.dx).toBeLessThan(0);
      expect(mark.dy).toBeGreaterThan(0);
      expect(mark.dx).toBeCloseTo(marks[0].dx);
      const middle = clawPoint(mark, 0.5);
      expect(middle.x).toBeGreaterThan(W.x);
      expect(middle.x).toBeLessThan(W.x + W.width);
      expect(middle.y).toBeGreaterThan(W.top);
      expect(middle.y).toBeLessThan(W.baseline);
    }
    // The middle claw is the longest and the deepest.
    expect(marks[1].length).toBeGreaterThan(marks[0].length);
    expect(marks[1].width).toBeGreaterThan(marks[2].width);
  });

  it('keeps the claws apart', () => {
    const across = (k: number) => clawDistance(marks[1], clawPoint(marks[k], 0.5).x, clawPoint(marks[k], 0.5).y).across;
    expect(Math.abs(across(0))).toBeGreaterThan(marks[1].width * 2);
    expect(Math.sign(across(0))).toBe(-Math.sign(across(2)));
  });

  it('a strike replays the same claws, longer', () => {
    const strike = clawMarks(W, 1.45);
    expect(strike[1].length).toBeCloseTo(marks[1].length * 1.45);
    // Same centre line, only reaching further each way.
    const chordMiddle = (m: typeof strike[number]) => [m.x0 + (m.dx * m.length) / 2, m.y0 + (m.dy * m.length) / 2];
    expect(chordMiddle(strike[1])[0]).toBeCloseTo(chordMiddle(marks[1])[0], 6);
    expect(chordMiddle(strike[1])[1]).toBeCloseTo(chordMiddle(marks[1])[1], 6);
  });

  it('goes in deep and trails out thin', () => {
    expect(clawTaper(0)).toBe(0);
    expect(clawTaper(1)).toBe(0);
    expect(clawTaper(0.37)).toBeGreaterThan(0.99);
    expect(clawTaper(0.25)).toBeGreaterThan(clawTaper(0.75));
  });

  it('outlines a closed band around the curve, pointed at a cut-off end', () => {
    const mark = marks[1];
    const outline = clawOutline(mark, 1, 0, 1, 20);
    expect(outline).toHaveLength(2 * 2 * 21);
    for (let i = 0; i < outline.length; i += 2) {
      const { across } = clawDistance(mark, outline[i], outline[i + 1]);
      expect(Math.abs(across)).toBeLessThanOrEqual(mark.width / 2 + 0.5);
    }
    const sweeping = clawOutline(mark, 1, 0, 0.5, 20);
    const tipLeft = [sweeping[40], sweeping[41]];
    const tipRight = [sweeping[42], sweeping[43]];
    expect(Math.hypot(tipLeft[0] - tipRight[0], tipLeft[1] - tipRight[1])).toBeLessThan(0.01);
  });

  it('measures which side of a claw a point is on', () => {
    const mark = marks[1];
    const p = clawPoint(mark, 0.4);
    expect(Math.abs(clawDistance(mark, p.x, p.y).across)).toBeLessThan(1e-6);
    const side = clawDistance(mark, p.x + mark.nx * 6, p.y + mark.ny * 6);
    expect(side.across).toBeCloseTo(6, 0);
    expect(side.t).toBeCloseTo(0.4, 1);
    const end = clawPoint(mark, 1);
    expect(clawDistance(mark, end.x + mark.dx * 10, end.y + mark.dy * 10).beyond).toBeCloseTo(10, 0);
  });

  it('tears the ink apart across the claw and heats it, but not the mist behind glass', () => {
    const mark = marks[1];
    const p = clawPoint(mark, 0.4);
    const homes = Float32Array.from([
      p.x + mark.nx * 4, p.y + mark.ny * 4,
      p.x - mark.nx * 4, p.y - mark.ny * 4,
      p.x + mark.nx * 4, p.y + mark.ny * 4,
      W.x + 600, W.top,
    ]);
    const field = createInkField(homes, {
      spreadX: 0, spreadY: 0, settled: true,
      kinds: [INK_KIND.ink, INK_KIND.scar, INK_KIND.crystal, INK_KIND.ink],
    });
    expect(rakeInkField(field, mark, 20, 8)).toBe(2);
    const acrossVelocity = (i: number) => field.vx[i] * mark.nx + field.vy[i] * mark.ny;
    expect(acrossVelocity(0)).toBeGreaterThan(2);
    expect(acrossVelocity(1)).toBeLessThan(-2);
    expect(field.vx[0] * mark.dx + field.vy[0] * mark.dy).toBeGreaterThan(0);
    expect(field.energy[0]).toBeGreaterThan(0.8);
    expect(field.vx[2]).toBe(0);
    expect(field.energy[2]).toBe(0);
    expect(field.vx[3]).toBe(0);
  });
});

describe('crystal ball', () => {
  const ball = crystalBall(O);

  it('stands as tall as the capitals, on a stand that dips below the baseline', () => {
    expect(ball.cx).toBe(O.x + O.width / 2);
    expect(ball.cy - ball.radius).toBeCloseTo(O.top - 3, 5);
    expect(ball.cy + ball.radius).toBeLessThan(O.baseline);
    expect(ball.standTop).toBeLessThan(ball.cy + ball.radius);
    expect(ball.standBottom).toBeGreaterThan(O.baseline);
    expect(ball.inner).toBeLessThan(ball.radius - ball.ring);
  });

  it('holds a wolf with two slanted eyes inside the glass', () => {
    const { head, eyes } = wolfHead(ball);
    for (let i = 0; i < head.length; i += 2) {
      expect(Math.hypot(head[i] - ball.cx, head[i + 1] - ball.cy)).toBeLessThan(ball.radius - ball.ring / 2);
    }
    expect(eyes).toHaveLength(2);
    const [left, right] = eyes.map(polygonCentroid);
    expect(left.x).toBeLessThan(ball.cx);
    expect(right.x).toBeGreaterThan(ball.cx);
    expect(left.y).toBeCloseTo(right.y);
    expect(pointInPolygon(head, left.x, left.y)).toBe(true);
    // Two ears rise above the brow, and the head sits higher in the glass than the old low placement.
    expect(Math.min(...head.filter((_, i) => i % 2 === 1))).toBeLessThan(ball.cy - ball.inner * 0.7);
    expect(pointInPolygon(head, ball.cx - ball.inner * 0.5, ball.cy - ball.inner * 0.78)).toBe(true);
    expect(pointInPolygon(head, ball.cx, ball.cy - ball.inner * 0.78)).toBe(false);
  });

  it('gives the mist places in the head and a denser set in the eyes', () => {
    const step = 3;
    const { head, eyes } = crystalTargets(ball, step, () => 0.5);
    const { eyes: eyeShapes } = wolfHead(ball);
    expect(head.length / 2).toBeGreaterThan(60);
    expect(eyes.length / 2).toBeGreaterThan(8);
    for (let i = 0; i < head.length; i += 2) {
      expect(eyeShapes.some(eye => pointInPolygon(eye, head[i], head[i + 1]))).toBe(false);
    }
    for (let i = 0; i < eyes.length; i += 2) {
      expect(eyeShapes.some(eye => pointInPolygon(eye, eyes[i], eyes[i + 1]))).toBe(true);
    }
  });
});
