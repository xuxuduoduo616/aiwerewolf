/**
 * Ink title field — the pure physics behind the intro page's living
 * "AI WEREWOLF" wordmark. No DOM here: the view samples a text bitmap into
 * home points, and this module moves ink particles toward those homes while a
 * pointer stirs them like ink in water. Kept pure so it can be unit-tested.
 */

/** What a particle belongs to: the letters, the claw wounds in the W, or the mist inside the crystal ball. */
export const INK_KIND = { ink: 0, scar: 1, crystal: 2 } as const;

export interface InkField {
  readonly count: number;
  /** One of INK_KIND. */
  readonly kind: Uint8Array;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly hx: Float32Array;
  readonly hy: Float32Array;
  /** Per-particle spring stiffness, varied so the ink settles organically. */
  readonly k: Float32Array;
  /** Seconds before the particle starts gathering: a left-to-right brush sweep. */
  readonly delay: Float32Array;
  readonly size: Float32Array;
  /** 0 = dense core ink, 1 = dry-brush (feibai) grain. */
  readonly tone: Uint8Array;
  readonly seed: Float32Array;
  /** 0..1 heat left by the pointer; drives the cinnabar glow. Gathering and
   *  the exit move ink fast without heating it. */
  readonly energy: Float32Array;
}

export interface FieldPointer {
  x: number;
  y: number;
  /** Pointer velocity in px per frame. */
  vx: number;
  vy: number;
  /** 0..1; a real pointer is 1, the idle breeze is weaker. */
  strength: number;
}

export interface FieldStepInput {
  /** Seconds since the field was created. */
  time: number;
  /** Frame scale: 1 = one 60 fps frame. */
  dt: number;
  pointer: FieldPointer | null;
  /** Pointer influence radius in px. */
  radius: number;
  /** 0..1 exit progress: the ink disperses outward and drifts up. */
  scatter: number;
  centerX: number;
  centerY: number;
}

export interface CreateFieldOptions {
  /** Where scattered ink starts before it gathers into the wordmark. */
  spreadX: number;
  spreadY: number;
  /** Skip the gathering intro (used after a resize). */
  settled?: boolean;
  /** Sampling grid in px; particle sizes scale with it so the ink reads solid. */
  cell?: number;
  /** Seconds the left-to-right brush sweep takes. */
  sweep?: number;
  /** Per-particle INK_KIND; all ink when omitted. */
  kinds?: ArrayLike<number>;
  random?: () => number;
}

const DAMPING = 0.86;
const MAX_DT = 2.5;
/** px per frame; keeps gathering ink drifting in rather than shooting. */
const MAX_SPEED = 11;

export const smoothstep = (edge0: number, edge1: number, value: number): number => {
  if (edge1 === edge0) return value < edge0 ? 0 : 1;
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/**
 * Turns an RGBA bitmap's alpha channel into home points on a grid of `step`
 * px. Each point is nudged by up to a quarter of a cell so the wordmark reads as
 * brushed ink rather than a dot matrix.
 */
export const sampleInkPoints = (
  rgba: ArrayLike<number>,
  width: number,
  height: number,
  step: number,
  threshold = 110,
  random: () => number = Math.random,
): Float32Array => {
  const cell = Math.max(1, Math.floor(step));
  const points: number[] = [];
  for (let y = 0; y < height; y += cell) {
    for (let x = 0; x < width; x += cell) {
      if (rgba[(y * width + x) * 4 + 3] < threshold) continue;
      points.push(x + (random() - 0.5) * cell * 0.5, y + (random() - 0.5) * cell * 0.5);
    }
  }
  return Float32Array.from(points);
};

/** Smallest grid step that keeps the particle count at or below `maxCount`. */
export const chooseSampleStep = (
  rgba: ArrayLike<number>,
  width: number,
  height: number,
  minStep: number,
  maxCount: number,
  threshold = 110,
): number => {
  let filled = 0;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] >= threshold) filled++;
  const minimum = Math.max(1, Math.floor(minStep));
  if (filled === 0 || maxCount <= 0) return minimum;
  return Math.max(minimum, Math.ceil(Math.sqrt(filled / maxCount)));
};

export const createInkField = (homes: Float32Array, options: CreateFieldOptions): InkField => {
  const random = options.random ?? Math.random;
  const count = Math.floor(homes.length / 2);
  const kind = new Uint8Array(count);
  if (options.kinds) for (let i = 0; i < count; i++) kind[i] = options.kinds[i] ?? INK_KIND.ink;
  const field: InkField = {
    count,
    kind,
    x: new Float32Array(count),
    y: new Float32Array(count),
    vx: new Float32Array(count),
    vy: new Float32Array(count),
    hx: new Float32Array(count),
    hy: new Float32Array(count),
    k: new Float32Array(count),
    delay: new Float32Array(count),
    size: new Float32Array(count),
    tone: new Uint8Array(count),
    seed: new Float32Array(count),
    energy: new Float32Array(count),
  };
  let minX = Infinity;
  let maxX = -Infinity;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < count; i++) {
    const hx = homes[i * 2];
    const hy = homes[i * 2 + 1];
    field.hx[i] = hx;
    field.hy[i] = hy;
    sumX += hx;
    sumY += hy;
    if (hx < minX) minX = hx;
    if (hx > maxX) maxX = hx;
  }
  const cx = count ? sumX / count : 0;
  const cy = count ? sumY / count : 0;
  const width = Math.max(1, maxX - minX);
  const sweep = options.sweep ?? 1.05;
  const cell = Math.max(1, options.cell ?? 2);
  for (let i = 0; i < count; i++) {
    field.k[i] = 0.034 + random() * 0.03;
    field.size[i] = (1.02 + random() * 0.56) * cell;
    field.tone[i] = random() < 0.12 ? 1 : 0;
    field.seed[i] = random() * Math.PI * 2;
    if (options.settled) {
      field.x[i] = field.hx[i];
      field.y[i] = field.hy[i];
      field.delay[i] = -1;
      continue;
    }
    // Mist starts in a loose ellipse around the wordmark, not in a box.
    const angle = random() * Math.PI * 2;
    const reach = 0.22 + random() * 0.78;
    field.x[i] = cx + Math.cos(angle) * options.spreadX * reach;
    field.y[i] = cy + Math.sin(angle) * options.spreadY * reach;
    field.delay[i] = ((field.hx[i] - minX) / width) * sweep + random() * 0.3;
  }
  return field;
};

/**
 * Hands the ink of one field on to another, so rewritten letters flow out of
 * the old ones instead of snapping: every new particle takes over the place,
 * motion, heat and gathering time of an old one of its own kind, matched by
 * where along the word it belongs.
 */
export const carryInk = (from: InkField, to: InkField): void => {
  for (const kind of Object.values(INK_KIND)) {
    const along = (field: InkField) => {
      const members: number[] = [];
      for (let i = 0; i < field.count; i++) if (field.kind[i] === kind) members.push(i);
      return members.sort((a, b) => field.hx[a] - field.hx[b] || field.hy[a] - field.hy[b]);
    };
    const old = along(from);
    const next = along(to);
    if (old.length === 0) continue;
    next.forEach((i, n) => {
      const j = old[Math.min(old.length - 1, Math.floor(((n + 0.5) / next.length) * old.length))];
      to.x[i] = from.x[j];
      to.y[i] = from.y[j];
      to.vx[i] = from.vx[j];
      to.vy[i] = from.vy[j];
      to.delay[i] = from.delay[j];
      to.energy[i] = from.energy[j];
    });
  }
};

/** How visible a particle is while the wordmark is being written. */
export const particleAppearance = (field: InkField, index: number, time: number): number => {
  const delay = field.delay[index];
  return delay < 0 ? 1 : smoothstep(delay - 0.25, delay + 0.55, time);
};

export const stepInkField = (field: InkField, input: FieldStepInput): void => {
  const dt = Math.min(MAX_DT, Math.max(0, input.dt));
  if (dt === 0) return;
  const damp = Math.pow(DAMPING, dt);
  const { pointer, time, scatter, centerX, centerY } = input;
  const radius = Math.max(1, input.radius);
  const radius2 = radius * radius;
  const hold = 1 - smoothstep(0, 0.35, scatter);

  for (let i = 0; i < field.count; i++) {
    const seed = field.seed[i];
    const gather = field.delay[i] < 0 ? 1 : smoothstep(field.delay[i], field.delay[i] + 0.6, time);
    // Homes breathe a fraction of a pixel so the ink never looks frozen.
    const homeX = field.hx[i] + Math.sin(time * 0.9 + seed) * 0.35;
    const homeY = field.hy[i] + Math.cos(time * 0.7 + seed * 1.3) * 0.35;
    const offX = homeX - field.x[i];
    const offY = homeY - field.y[i];
    const k = field.k[i] * gather * hold;
    let ax = offX * k;
    let ay = offY * k;

    // Before (and while) gathering, the mist drifts lazily.
    const drift = (1 - gather) * 0.06 + Math.min(1, Math.abs(offX) + Math.abs(offY)) * 0.012;
    ax += Math.sin(field.y[i] * 0.021 + time * 1.3 + seed) * drift;
    ay += Math.cos(field.x[i] * 0.017 + time * 1.1 + seed) * drift;

    let heat = 0;
    // The crystal ball's mist is behind glass: the pointer cannot stir it.
    if (pointer && pointer.strength > 0 && field.kind[i] !== INK_KIND.crystal) {
      const dx = field.x[i] - pointer.x;
      const dy = field.y[i] - pointer.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < radius2) {
        const d = Math.sqrt(d2) + 0.001;
        const falloff = 1 - d / radius;
        const force = falloff * falloff * 5.2 * pointer.strength;
        const nx = dx / d;
        const ny = dy / d;
        // Push away, swirl around the cursor, and get dragged along with it.
        ax += nx * force - ny * force * 0.55;
        ay += ny * force + nx * force * 0.55;
        ax += pointer.vx * falloff * 0.16 * pointer.strength;
        ay += pointer.vy * falloff * 0.16 * pointer.strength;
        heat = Math.min(1, falloff * pointer.strength * 1.5) * gather;
      }
    }

    if (scatter > 0) {
      const dx = field.x[i] - centerX;
      const dy = field.y[i] - centerY;
      const d = Math.sqrt(dx * dx + dy * dy) + 0.001;
      const push = scatter * (0.9 + (seed % 1) * 0.8);
      ax += (dx / d) * push + Math.sin(seed * 7 + time * 3) * scatter * 0.4;
      ay += (dy / d) * push * 0.6 - scatter * 0.55;
    }

    let vx = (field.vx[i] + ax * dt) * damp;
    let vy = (field.vy[i] + ay * dt) * damp;
    if (!Number.isFinite(vx) || !Number.isFinite(vy)) { vx = 0; vy = 0; }
    const speed = Math.abs(vx) + Math.abs(vy);
    const limit = scatter > 0 ? MAX_SPEED * 3 : MAX_SPEED;
    if (speed > limit) { vx *= limit / speed; vy *= limit / speed; }
    field.vx[i] = vx;
    field.vy[i] = vy;
    field.x[i] += vx * dt;
    field.y[i] += vy * dt;

    // Heat rises at once and cools like an ember, slower while still displaced.
    const displaced = Math.abs(offX) + Math.abs(offY);
    const current = field.energy[i] * hold;
    field.energy[i] = heat > current ? heat : Math.max(0, current - (0.014 * dt) / (1 + displaced * 0.04));
  }
};

/** Mean distance from home, for tests and for knowing when the ink is calm. */
export const meanDisplacement = (field: InkField): number => {
  if (field.count === 0) return 0;
  let total = 0;
  for (let i = 0; i < field.count; i++) total += Math.hypot(field.x[i] - field.hx[i], field.y[i] - field.hy[i]);
  return total / field.count;
};
