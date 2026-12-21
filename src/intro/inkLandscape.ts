/**
 * Pixel generators for the intro page's night landscape: an ink-painted
 * crescent moon, a cloud wisp, and layered ink-wash mountain ranges. Everything is rendered at device
 * resolution from seeded noise, so it stays sharp on any screen and looks the
 * same on every visit. Pure functions: they run in a Web Worker (see
 * inkLandscape.worker.ts) and in unit tests.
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

const smoothstep = (edge0: number, edge1: number, value: number): number => {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

// ─── Moon ───────────────────────────────────────────────────────────────────

/** Share of the moon canvas taken by the crescent's full disc; the rest is room for its glow. */
export const MOON_DISC_FRACTION = 1 / 1.8;

/**
 * A hook-thin crescent in the manner of an ink painting: warm rice-paper
 * white, a crisp outer limb, an inner edge that bleeds softly like ink on
 * xuan paper, and the unlit disc left as empty sky.
 * RGBA, size × size, the disc centered.
 */
export const paintCrescent = (size: number, seed = 5): Uint8ClampedArray => {
  const S = Math.max(8, Math.round(size));
  const pixels = new Uint8ClampedArray(S * S * 4);
  const noise = createValueNoise(seed);
  const R = (S * MOON_DISC_FRACTION) / 2 * 0.98;
  const c = S / 2;
  // The dark disc sits up and to the left: a waxing ")" tilted like a hook.
  const dirX = -0.78;
  const dirY = -0.63;
  const offset = 0.44 * R;
  const ox = c + dirX * offset;
  const oy = c + dirY * offset;
  const innerR = R * 1.005;
  const outerSoft = 0.9;
  const innerSoft = R * 0.09;

  for (let j = 0; j < S; j++) {
    for (let i = 0; i < S; i++) {
      const px = i + 0.5;
      const py = j + 0.5;
      const dx = px - c;
      const dy = py - c;
      const r = Math.hypot(dx, dy);
      const inDisc = Math.min(1, Math.max(0, (R - r) / outerSoft + 0.5));
      if (inDisc <= 0) continue;
      const fromInner = Math.hypot(px - ox, py - oy) - innerR;
      // Ink bleeds unevenly along the inner edge.
      const bleed = innerSoft * (0.7 + 0.6 * noise.fbm2(px / (R * 0.18), py / (R * 0.18), 3));
      const lit = smoothstep(-bleed * 0.6, bleed, fromInner) * inDisc;
      // Brightest across the thick of the crescent, softer toward the horns.
      const facing = r > 0 ? -(dx * dirX + dy * dirY) / r : 0;
      const body = 0.78 + 0.22 * smoothstep(-0.2, 0.9, facing);
      const paper = 0.94 + 0.08 * noise.fbm2(px / (R * 0.07) + 9, py / (R * 0.07), 3);
      const alpha = Math.min(1, lit * body * paper);
      if (alpha <= 0) continue;
      const o = (j * S + i) * 4;
      pixels[o] = 247;
      pixels[o + 1] = 240;
      pixels[o + 2] = 224;
      pixels[o + 3] = alpha * 255;
    }
  }
  return pixels;
};

/**
 * A thin wisp of night cloud laid in with a dry brush. Moonlight catches it
 * most where it crosses the moon (the canvas center) and it fades to nothing
 * toward both tapered ends.
 */
export const paintCloudWisp = (width: number, height: number, seed = 17): Uint8ClampedArray => {
  const W = Math.max(8, Math.round(width));
  const H = Math.max(4, Math.round(height));
  const pixels = new Uint8ClampedArray(W * H * 4);
  const noise = createValueNoise(seed);
  for (let i = 0; i < W; i++) {
    const u = i / W;
    const taper = Math.pow(Math.sin(Math.PI * u), 1.4);
    const near = Math.exp(-(((u - 0.5) / 0.2) ** 2));
    const center = 0.5 + 0.08 * Math.sin(u * 2.6 + 0.4) + (noise.noise2(u * 3, 2.5) - 0.5) * 0.1;
    const thick = (0.1 + 0.1 * noise.noise2(u * 4 + 7, 9.1)) * (0.45 + 0.55 * taper);
    for (let j = 0; j < H; j++) {
      const t = (j / H - center) / thick;
      if (Math.abs(t) > 2.6) continue;
      const core = Math.exp(-t * t * 1.4);
      // Long horizontal streaks with dry-brush gaps.
      const streak = smoothstep(0.3, 0.72, noise.fbm2(i / (W * 0.16), j / (H * 0.06), 4));
      const alpha = core * streak * taper * (0.07 + 0.3 * near);
      if (alpha <= 0.004) continue;
      const o = (j * W + i) * 4;
      pixels[o] = 116 + (206 - 116) * near;
      pixels[o + 1] = 124 + (208 - 124) * near;
      pixels[o + 2] = 138 + (214 - 138) * near;
      pixels[o + 3] = alpha * 255;
    }
  }
  return pixels;
};

// ─── Mountains ──────────────────────────────────────────────────────────────

export interface RidgeLayerSpec {
  seed: number;
  /** Ridge foot as a fraction of viewport height. */
  baseline: number;
  /** Composition: [center u, half-width u, rise as a fraction of height]. */
  peaks: ReadonlyArray<readonly [number, number, number]>;
  /** Jagged fractal detail, fraction of viewport height. */
  roughness: number;
  /** CSS px per base noise wavelength of the ridgeline detail. */
  detailScale: number;
  color: readonly [number, number, number];
  /** Strength of the dark (or moonlit) contour stroke along the ridge. */
  edgeAlpha: number;
  /** Contour width in CSS px. */
  edgeWidth: number;
  bodyAlpha: number;
  /** How far below the ridge the ink fades into mist, fraction of height; 0 = solid. */
  fade: number;
  /** Brush-texture (cun) strength. */
  texture: number;
  /** Moss dots (dian tai) per 100 CSS px of ridge. */
  dots: number;
  /** How much moonlight (from the upper right) catches slopes that face it. */
  rim: number;
}

export interface RidgeLayout {
  width: number;
  height: number;
  /** Extra CSS px rendered on each side so parallax never shows an edge. */
  margin: number;
  dpr: number;
}

export interface RidgePiece {
  /** Device pixels. */
  width: number;
  height: number;
  /** CSS px offsets of the canvas inside the viewport. */
  top: number;
  left: number;
  pixels: Uint8ClampedArray;
}

/** Back to front. Colors sit just above the night sky: far ranges catch more moonlit haze. */
export const INTRO_RANGES: Readonly<Record<'far' | 'mid' | 'near' | 'front', RidgeLayerSpec>> = {
  far: {
    seed: 11, baseline: 0.71,
    peaks: [[0.8, 0.13, 0.15], [0.64, 0.06, 0.07], [0.18, 0.16, 0.085], [0.38, 0.06, 0.05]],
    roughness: 0.06, detailScale: 260, color: [66, 73, 84], rim: 0.55,
    edgeAlpha: 0.55, edgeWidth: 2.2, bodyAlpha: 0.5, fade: 0.15, texture: 0.6, dots: 0,
  },
  mid: {
    seed: 23, baseline: 0.79,
    peaks: [[0.27, 0.13, 0.11], [0.04, 0.07, 0.05], [0.55, 0.09, 0.045], [0.96, 0.12, 0.075]],
    roughness: 0.048, detailScale: 220, color: [38, 43, 51], rim: 0.45,
    edgeAlpha: 0.85, edgeWidth: 2.6, bodyAlpha: 0.82, fade: 0.13, texture: 0.7, dots: 0,
  },
  near: {
    seed: 37, baseline: 0.88,
    peaks: [[0.68, 0.15, 0.08], [0.9, 0.08, 0.045], [0.12, 0.1, 0.04]],
    roughness: 0.034, detailScale: 180, color: [20, 22, 27], rim: 0.35,
    edgeAlpha: 0.95, edgeWidth: 3, bodyAlpha: 0.94, fade: 0.11, texture: 0.65, dots: 0,
  },
  front: {
    seed: 41, baseline: 0.97,
    peaks: [[0.09, 0.12, 0.045], [0.4, 0.2, 0.016], [0.87, 0.13, 0.04]],
    roughness: 0.02, detailScale: 140, color: [9, 10, 12], rim: 0.25,
    edgeAlpha: 1, edgeWidth: 3.5, bodyAlpha: 1, fade: 0, texture: 0.4, dots: 0,
  },
};

/** Ridgeline y (CSS px from the viewport top) for every device-pixel column. */
export const ridgeHeights = (spec: RidgeLayerSpec, layout: RidgeLayout): Float32Array => {
  const { width, height, margin, dpr } = layout;
  const noise = createValueNoise(spec.seed);
  const columns = Math.max(1, Math.ceil((width + margin * 2) * dpr));
  const out = new Float32Array(columns);
  // Portrait screens see the middle of a wider landscape, with gentler relief,
  // so mountains keep their proportions instead of turning into spires.
  const virtual = Math.max(1, width, height * 1.25);
  const crop = (virtual - width) / 2;
  const relief = Math.min(1, virtual / Math.max(1, height) / 1.6);
  for (let c = 0; c < columns; c++) {
    const x = c / dpr - margin;
    const u = (x + crop) / virtual;
    let envelope = 0;
    for (const [center, half, rise] of spec.peaks) {
      const t = (u - center) / half;
      envelope += rise * Math.exp(-Math.pow(Math.abs(t), 1.35) * 2.3);
    }
    let detail = 0;
    let amp = 0.5;
    let norm = 0;
    let freq = 1 / spec.detailScale;
    for (let o = 0; o < 8; o++) {
      const n = noise.noise2((x + crop) * freq + o * 31.7, o * 7.3 + 0.5);
      const ridged = 1 - Math.abs(2 * n - 1);
      detail += amp * ridged * ridged;
      norm += amp;
      amp *= 0.56;
      freq *= 2.07;
    }
    detail /= norm;
    const drift = (noise.noise2((x + crop) / 700, 3.3) - 0.5) * 0.02;
    const jagged = 0.6 + 0.4 * Math.min(1, envelope / 0.08);
    out[c] = height * (spec.baseline - (envelope + drift + spec.roughness * detail * jagged) * relief);
  }
  return out;
};

export const paintRidgeLayer = (spec: RidgeLayerSpec, layout: RidgeLayout): RidgePiece => {
  const { height: H, margin, dpr } = layout;
  const ridge = ridgeHeights(spec, layout);
  let minY = Infinity;
  let maxY = -Infinity;
  for (let c = 0; c < ridge.length; c++) {
    if (ridge[c] < minY) minY = ridge[c];
    if (ridge[c] > maxY) maxY = ridge[c];
  }
  const fadeCss = spec.fade * H;
  const top = Math.max(0, Math.floor(minY - spec.edgeWidth * 2));
  const bottom = spec.fade > 0 ? Math.min(H, Math.ceil(maxY + fadeCss * 1.4 + spec.edgeWidth * 8)) : H;
  const devTop = Math.floor(top * dpr);
  const devW = ridge.length;
  const devH = Math.max(1, Math.ceil(bottom * dpr) - devTop);
  const pixels = new Uint8ClampedArray(devW * devH * 4);
  const noise = createValueNoise(spec.seed * 7 + 1);
  const [cr, cg, cb] = spec.color;
  const RIM = [176, 184, 196];
  const span = Math.max(1, Math.round(3 * dpr));

  for (let c = 0; c < devW; c++) {
    const y0 = ridge[c] * dpr - devTop;
    const xc = c / dpr;
    // Slopes falling away to the right face the moon and catch a thin rim of light.
    const slope = (ridge[Math.min(devW - 1, c + span)] - ridge[Math.max(0, c - span)]) / ((2 * span) / dpr);
    const lit = spec.rim * smoothstep(0.05, 0.9, slope);
    // Mist eats into each range unevenly.
    const reach = fadeCss * (0.55 + 0.9 * noise.noise2(xc / 170, 5.5));
    for (let r = Math.max(0, Math.floor(y0)); r < devH; r++) {
      const below = r + 0.5 - y0;
      const coverage = below >= 0.5 ? 1 : below + 0.5;
      if (coverage <= 0) continue;
      const d = below / dpr;
      const edge = Math.exp(-d / spec.edgeWidth);
      const body = spec.fade > 0 ? 1 - smoothstep(0, reach, d) : 1;
      if (body <= 0 && edge < 0.004) break;
      const yc = (r + devTop) / dpr;
      const cun = noise.fbm2(xc * 0.03, yc * 0.008, 3);
      const grain = noise.noise2(xc * 0.55 + 91, yc * 0.55);
      const texture = 1 + spec.texture * ((cun - 0.5) * 1.7 + (grain - 0.5) * 0.4);
      let stroke = edge;
      if (d < spec.edgeWidth * 2) stroke *= 0.5 + 0.5 * smoothstep(0.2, 0.6, noise.noise2(xc * 0.8 + 13, yc * 0.1));
      let alpha = (spec.edgeAlpha * stroke + spec.bodyAlpha * body * (1 - stroke * 0.4)) * texture;
      alpha = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
      const glow = lit * Math.exp(-d / (spec.edgeWidth * 0.9));
      const o = (r * devW + c) * 4;
      pixels[o] = cr + (RIM[0] - cr) * glow;
      pixels[o + 1] = cg + (RIM[1] - cg) * glow;
      pixels[o + 2] = cb + (RIM[2] - cb) * glow;
      pixels[o + 3] = alpha * coverage * 255 + 0.5;
    }
  }

  if (spec.dots > 0) {
    const rand = mulberry32(spec.seed * 13 + 5);
    const count = Math.round((spec.dots * devW) / dpr / 100);
    const dot = [cr * 0.5, cg * 0.5, cb * 0.5];
    for (let n = 0; n < count; n++) {
      const xc = rand() * (devW / dpr);
      const lift = rand();
      const size = rand();
      if (noise.noise2(xc / 70, 1.7) < 0.48) continue; // moss dots come in clusters
      const column = Math.min(devW - 1, Math.floor(xc * dpr));
      const cx = xc * dpr;
      const cy = ridge[column] * dpr - devTop + (lift * spec.edgeWidth * 1.6 - 0.6) * dpr;
      const rx = (0.8 + size * size * 1.9) * dpr * 1.3;
      const ry = rx / 1.3;
      for (let y = Math.max(0, Math.floor(cy - ry - 1)); y <= Math.min(devH - 1, Math.ceil(cy + ry + 1)); y++) {
        for (let x = Math.max(0, Math.floor(cx - rx - 1)); x <= Math.min(devW - 1, Math.ceil(cx + rx + 1)); x++) {
          const q = Math.hypot((x + 0.5 - cx) / rx, (y + 0.5 - cy) / ry);
          const a = Math.min(1, Math.max(0, (1 - q) * rx + 0.5)) * 0.9;
          if (a <= 0) continue;
          const o = (y * devW + x) * 4;
          const under = pixels[o + 3] / 255;
          const out = a + under * (1 - a);
          for (let ch = 0; ch < 3; ch++) pixels[o + ch] = (dot[ch] * a + pixels[o + ch] * under * (1 - a)) / out;
          pixels[o + 3] = out * 255;
        }
      }
    }
  }

  return { width: devW, height: devH, top, left: -margin, pixels };
};

// ─── Worker protocol ────────────────────────────────────────────────────────

export type LandscapeRequest =
  | { id: number; kind: 'moon'; size: number }
  | { id: number; kind: 'cloud'; width: number; height: number }
  | { id: number; kind: 'range'; range: keyof typeof INTRO_RANGES; layout: RidgeLayout };

export interface LandscapeResult {
  id: number;
  width: number;
  height: number;
  top: number;
  left: number;
  buffer: ArrayBuffer;
}

export const renderLandscapePiece = (request: LandscapeRequest): LandscapeResult => {
  if (request.kind === 'moon') {
    const size = Math.max(8, Math.round(request.size));
    return { id: request.id, width: size, height: size, top: 0, left: 0, buffer: paintCrescent(size).buffer as ArrayBuffer };
  }
  if (request.kind === 'cloud') {
    const width = Math.max(8, Math.round(request.width));
    const height = Math.max(4, Math.round(request.height));
    return { id: request.id, width, height, top: 0, left: 0, buffer: paintCloudWisp(width, height).buffer as ArrayBuffer };
  }
  const piece = paintRidgeLayer(INTRO_RANGES[request.range], request.layout);
  return {
    id: request.id, width: piece.width, height: piece.height, top: piece.top, left: piece.left,
    buffer: piece.pixels.buffer as ArrayBuffer,
  };
};
