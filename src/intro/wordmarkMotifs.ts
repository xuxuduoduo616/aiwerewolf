/**
 * Geometry for the two werewolf motifs hidden in the intro wordmark:
 *
 *  - the first W of WEREWOLF carries three claw marks, raked through the
 *    letter, that tear open again when the pointer brushes past;
 *  - the O is a seer's crystal ball on a small stand, and when someone looks
 *    into it the mist inside gathers into a wolf's head with burning eyes.
 *
 * Pure: the engine draws and samples these shapes on canvas.
 */
import { INK_KIND, smoothstep, type InkField } from './inkTitleField';

/** One glyph of the laid-out wordmark, in px. */
export interface GlyphBox {
  char: string;
  /** Left edge and width of the glyph's advance. */
  x: number;
  width: number;
  /** Top of the capitals, cap height, and baseline. */
  top: number;
  cap: number;
  baseline: number;
}

export interface ClawMark {
  x0: number;
  y0: number;
  /** Unit direction of the rake, and the normal on its sagging side. */
  dx: number;
  dy: number;
  nx: number;
  ny: number;
  length: number;
  /** Sag at the middle of the curve, px along the normal. */
  bow: number;
  /** Width at the deepest point, px. */
  width: number;
}

/** Claws come down from the upper right at this angle, through both diagonals of a W. */
const CLAW_ANGLE = (42 * Math.PI) / 180;

/**
 * Three parallel claw marks centred on a glyph. `scale` lengthens them (the
 * strike that replays them reaches past the letter).
 */
export const clawMarks = (box: GlyphBox, scale = 1): ClawMark[] => {
  const cx = box.x + box.width / 2;
  const cy = box.top + box.cap * 0.5;
  const dx = -Math.cos(CLAW_ANGLE);
  const dy = Math.sin(CLAW_ANGLE);
  const nx = -dy;
  const ny = dx;
  const gap = box.cap * 0.31;
  return [-1, 0, 1].map(k => {
    // The middle claw is the longest and reaches furthest, like a real paw.
    const length = box.cap * (k === 0 ? 1.34 : 1.12) * scale;
    const lead = (k === 0 ? 0.05 : -0.02) * box.cap;
    const mx = cx + nx * k * gap + dx * lead;
    const my = cy + ny * k * gap + dy * lead;
    return {
      x0: mx - (dx * length) / 2,
      y0: my - (dy * length) / 2,
      dx, dy, nx, ny, length,
      bow: length * 0.05,
      width: Math.max(3, box.cap * (k === 0 ? 0.11 : 0.095)) * Math.sqrt(scale),
    };
  });
};

/** A claw goes in deep and trails out thin: widest a little before the middle. */
export const clawTaper = (t: number): number =>
  t <= 0 || t >= 1 ? 0 : Math.pow(Math.sin(Math.PI * Math.pow(t, 0.7)), 0.85);

export const clawPoint = (mark: ClawMark, t: number): { x: number; y: number; w: number } => {
  const sag = mark.bow * 4 * t * (1 - t);
  return {
    x: mark.x0 + mark.dx * mark.length * t + mark.nx * sag,
    y: mark.y0 + mark.dy * mark.length * t + mark.ny * sag,
    w: mark.width * clawTaper(t),
  };
};

/**
 * Outline (flat x,y pairs) of the part of a mark between t0 and t1, its width
 * scaled. A cut-off end is drawn pointed, so a mark being swept in has a tip.
 */
export const clawOutline = (mark: ClawMark, widthScale = 1, t0 = 0, t1 = 1, segments = 28): number[] => {
  const left: number[] = [];
  const right: number[] = [];
  for (let s = 0; s <= segments; s++) {
    const t = t0 + ((t1 - t0) * s) / segments;
    const p = clawPoint(mark, t);
    let w = p.w * widthScale;
    if (t1 < 1) w *= 1 - smoothstep(t1 - 0.14, t1, t);
    if (t0 > 0) w *= smoothstep(t0, t0 + 0.14, t);
    const hx = (mark.nx * w) / 2;
    const hy = (mark.ny * w) / 2;
    left.push(p.x + hx, p.y + hy);
    right.push(p.x - hx, p.y - hy);
  }
  for (let i = right.length - 2; i >= 0; i -= 2) left.push(right[i], right[i + 1]);
  return left;
};

/**
 * Where a point sits relative to a mark: `t` along it (clamped), the signed
 * distance across it (positive on the sagging side), and the overshoot past
 * either end. Treats the gentle bow as exact at the nearest chord position.
 */
export const clawDistance = (mark: ClawMark, x: number, y: number): { t: number; across: number; beyond: number } => {
  const s = ((x - mark.x0) * mark.dx + (y - mark.y0) * mark.dy) / mark.length;
  const t = Math.min(1, Math.max(0, s));
  const p = clawPoint(mark, t);
  return {
    t,
    across: (x - p.x) * mark.nx + (y - p.y) * mark.ny,
    beyond: (s - t) * mark.length,
  };
};

/**
 * A claw tearing through the ink: particles within `reach` of the mark are
 * flung apart across it and dragged along with the swipe, and heat up. The
 * mist inside the crystal ball is behind glass and is not touched.
 * Returns how many particles were hit.
 */
export const rakeInkField = (field: InkField, mark: ClawMark, reach: number, power: number): number => {
  const ex = mark.x0 + mark.dx * mark.length;
  const ey = mark.y0 + mark.dy * mark.length;
  const pad = reach + mark.bow + mark.width;
  const minX = Math.min(mark.x0, ex) - pad;
  const maxX = Math.max(mark.x0, ex) + pad;
  const minY = Math.min(mark.y0, ey) - pad;
  const maxY = Math.max(mark.y0, ey) + pad;
  let hits = 0;
  for (let i = 0; i < field.count; i++) {
    const x = field.x[i];
    const y = field.y[i];
    if (x < minX || x > maxX || y < minY || y > maxY || field.kind[i] === INK_KIND.crystal) continue;
    const { t, across, beyond } = clawDistance(mark, x, y);
    const d = Math.hypot(across, beyond);
    if (d >= reach) continue;
    // Deepest where the claw is widest.
    const f = Math.pow(1 - d / reach, 1.4) * power * (0.45 + 0.55 * clawTaper(t));
    const side = across >= 0 ? 1 : -1;
    field.vx[i] += mark.nx * side * f + mark.dx * f * 0.6;
    field.vy[i] += mark.ny * side * f + mark.dy * f * 0.6;
    field.energy[i] = Math.max(field.energy[i], 1 - (d / reach) * 0.5);
    hits++;
  }
  return hits;
};

// ─── Crystal ball ───────────────────────────────────────────────────────────

export interface CrystalBall {
  cx: number;
  cy: number;
  radius: number;
  /** Thickness of the glass rim. */
  ring: number;
  /** Radius of the misty interior. */
  inner: number;
  standTop: number;
  standBottom: number;
  standTopHalf: number;
  standBottomHalf: number;
}

/** A ball as tall as the capitals, resting on a stand that dips just below the baseline. */
export const crystalBall = (box: GlyphBox): CrystalBall => {
  const cap = box.cap;
  const radius = cap * 0.49;
  const cy = box.top - cap * 0.03 + radius;
  const ring = Math.max(1.5, cap * 0.07);
  return {
    cx: box.x + box.width / 2,
    cy,
    radius,
    ring,
    inner: radius - ring * 1.5,
    standTop: cy + radius * 0.7,
    standBottom: box.baseline + cap * 0.1,
    standTopHalf: radius * 0.36,
    standBottomHalf: radius * 0.68,
  };
};

/**
 * A wolf's head, face on, in units of the ball's inner radius (y down):
 * tall ears, a ruff of fur at the cheeks, a long muzzle.
 */
const WOLF_HEAD: readonly number[] = [
  -0.52, -0.8, -0.3, -0.44, -0.12, -0.4, 0, -0.45, 0.12, -0.4, 0.3, -0.44,
  0.52, -0.8, 0.57, -0.36, 0.62, -0.12, 0.76, 0.05, 0.58, 0.12, 0.66, 0.27,
  0.42, 0.3, 0.27, 0.5, 0.16, 0.7, 0.06, 0.8, 0, 0.82, -0.06, 0.8,
  -0.16, 0.7, -0.27, 0.5, -0.42, 0.3, -0.66, 0.27, -0.58, 0.12, -0.76, 0.05,
  -0.62, -0.12, -0.57, -0.36,
];
/** Slanted eyes, outer corners raised; the right one, mirrored for the left. */
const WOLF_EYE: readonly number[] = [0.08, 0.03, 0.2, -0.07, 0.38, -0.14, 0.32, -0.02, 0.2, 0.05];
const WOLF_NOSE: readonly number[] = [-0.09, 0.6, 0.09, 0.6, 0, 0.7];
const WOLF_SCALE = 1.12;
/** Shift the head up inside the glass so the muzzle stays visible while the pointer stirs the ink. */
const WOLF_RISE = -0.1;

const place = (shape: readonly number[], ball: CrystalBall, mirror = false): number[] => {
  const s = ball.inner * WOLF_SCALE;
  const out: number[] = [];
  for (let i = 0; i < shape.length; i += 2) {
    out.push(ball.cx + (mirror ? -shape[i] : shape[i]) * s, ball.cy + WOLF_RISE * ball.inner + shape[i + 1] * s);
  }
  return out;
};

export const wolfHead = (ball: CrystalBall): { head: number[]; eyes: number[][]; nose: number[] } => ({
  head: place(WOLF_HEAD, ball),
  eyes: [place(WOLF_EYE, ball, true), place(WOLF_EYE, ball)],
  nose: place(WOLF_NOSE, ball),
});

export const pointInPolygon = (poly: readonly number[], x: number, y: number): boolean => {
  let inside = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i];
    const yi = poly[i + 1];
    const xj = poly[j];
    const yj = poly[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

export const polygonCentroid = (poly: readonly number[]): { x: number; y: number } => {
  let x = 0;
  let y = 0;
  const n = poly.length / 2;
  for (let i = 0; i < poly.length; i += 2) { x += poly[i]; y += poly[i + 1]; }
  return { x: x / n, y: y / n };
};

/**
 * Where the crystal's mist goes when it shows the wolf: points filling the
 * head (eyes and nose left open), and a denser set filling the eyes.
 */
export const crystalTargets = (
  ball: CrystalBall,
  step: number,
  random: () => number = Math.random,
): { head: Float32Array; eyes: Float32Array } => {
  const { head, eyes, nose } = wolfHead(ball);
  const span = ball.inner;
  const jitter = (cell: number) => (random() - 0.5) * cell * 0.6;
  const headPoints: number[] = [];
  const cell = Math.max(1, step);
  for (let y = ball.cy - span; y <= ball.cy + span; y += cell) {
    for (let x = ball.cx - span; x <= ball.cx + span; x += cell) {
      if (!pointInPolygon(head, x, y)) continue;
      if (eyes.some(eye => pointInPolygon(eye, x, y)) || pointInPolygon(nose, x, y)) continue;
      headPoints.push(x + jitter(cell), y + jitter(cell));
    }
  }
  const eyePoints: number[] = [];
  const fine = Math.max(0.75, cell * 0.55);
  for (const eye of eyes) {
    let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
    for (let i = 0; i < eye.length; i += 2) {
      minX = Math.min(minX, eye[i]); maxX = Math.max(maxX, eye[i]);
      minY = Math.min(minY, eye[i + 1]); maxY = Math.max(maxY, eye[i + 1]);
    }
    for (let y = minY; y <= maxY; y += fine) {
      for (let x = minX; x <= maxX; x += fine) {
        if (pointInPolygon(eye, x, y)) eyePoints.push(x, y);
      }
    }
  }
  return { head: Float32Array.from(headPoints), eyes: Float32Array.from(eyePoints) };
};
