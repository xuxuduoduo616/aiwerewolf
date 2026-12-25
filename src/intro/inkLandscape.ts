/**
 * Pixel generators for the intro page's night landscape: an ink-painted
 * crescent moon, cloud, banks of mist and a lake; the mountains and the
 * village have their own files. Everything is rendered at device
 * resolution from seeded noise, so it stays sharp on any screen and looks the
 * same on every visit. Pure functions: they run in a Web Worker (see
 * inkLandscape.worker.ts) and in unit tests.
 */

import { createValueNoise, mulberry32, smoothstep } from './inkNoise';
import { paintLampVillage } from './lampVillage';
import { planNight, SEA_LEVEL, SEA_TOP, skylineAt, type NightPlan } from './nightPlan';
import { paintFarRange, paintWolfMountain } from './wolfMountain';

export { createValueNoise, mulberry32, type ValueNoise } from './inkNoise';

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

/**
 * The bank of cloud the moon goes behind: long torn streaks, thickest over the
 * moon at the canvas center, frayed all round so it never shows its sheet.
 */
export const paintMoonShade = (width: number, height: number, seed: number): Uint8ClampedArray => {
  const W = Math.max(8, Math.round(width));
  const H = Math.max(4, Math.round(height));
  const pixels = new Uint8ClampedArray(W * H * 4);
  const noise = createValueNoise(seed);
  for (let j = 0; j < H; j++) {
    const v = ((j + 0.5) / H) * 2 - 1;
    for (let i = 0; i < W; i++) {
      const u = ((i + 0.5) / W) * 2 - 1;
      const warp = noise.fbm2(u * 2.2 + 9, v * 1.6 + 3, 3) - 0.5;
      // The bank leans a little, and its outline wanders with the noise.
      const y = v + u * 0.16 + warp * 0.5;
      const r = Math.hypot(u * (1 + warp * 0.7), y * 1.45);
      const body = 1 - smoothstep(0.12, 0.86, r);
      const edge = (1 - smoothstep(0.8, 1, Math.abs(u))) * (1 - smoothstep(0.72, 1, Math.abs(v)));
      const streak = noise.fbm2(u * 2.6 + warp * 2 + 40, y * 7 + 12, 4);
      const alpha = body * edge * smoothstep(0.24 - 0.12 * body, 0.68, streak);
      if (alpha <= 0.004) continue;
      const near = Math.exp(-(u * u + v * v) / 0.12);
      const lit = 0.1 + 0.34 * near + 0.3 * smoothstep(0.45, 0.75, streak) * near;
      const o = (j * W + i) * 4;
      pixels[o] = 24 + 95 * lit;
      pixels[o + 1] = 32 + 106 * lit;
      pixels[o + 2] = 44 + 121 * lit;
      pixels[o + 3] = Math.min(1, alpha * 1.25) * 255 + 0.5;
    }
  }
  return pixels;
};

// ─── Mountains ──────────────────────────────────────────────────────────────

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

/**
 * A bank of cloud-sea mist: billows with moonlight on their backs and ink in
 * their folds, thinning out above and below. Soft, so it is painted small and
 * drawn large.
 */
export const paintMistBank = (width: number, height: number, seed: number): Uint8ClampedArray => {
  const W = Math.max(8, Math.round(width));
  const H = Math.max(4, Math.round(height));
  const noise = createValueNoise(seed);
  const density = new Float32Array(W * H);
  const cell = 1 / H;
  for (let j = 0; j < H; j++) {
    const y = j * cell;
    for (let i = 0; i < W; i++) {
      const x = i * cell;
      const wx = noise.fbm2(x * 0.8 + 4, y * 2.2, 2) - 0.5;
      const wy = noise.fbm2(x * 0.8 + 31, y * 2.2 + 7, 2) - 0.5;
      // Billows: inverted ridges give rounded tops, stretched along the valley.
      let billow = 0;
      let amp = 0.5;
      let freq = 0.72;
      for (let o = 0; o < 4; o++) {
        billow += amp * (1 - Math.abs(2 * noise.noise2((x + wx * 0.5) * freq + o * 13, (y + wy * 0.34) * freq * 3.4 + o * 5) - 1));
        amp *= 0.46;
        freq *= 2.2;
      }
      const swell = 0.4 + 0.52 * (noise.fbm2(x * 0.5 + 60, 2.2, 2) - 0.5);
      const band = smoothstep(swell - 0.4, swell + 0.2, y) * (1 - smoothstep(0.58, 1, y));
      density[j * W + i] = band * smoothstep(0.16, 0.92, billow + band * 0.2);
    }
  }
  const pixels = new Uint8ClampedArray(W * H * 4);
  const lift = Math.max(1, Math.round(H * 0.07));
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const d = density[j * W + i];
      // Both ends of the sheet dissolve, so it can drift without showing an edge.
      const ends = smoothstep(0, 0.12, i / W) * (1 - smoothstep(0.88, 1, i / W));
      if (d * ends <= 0.004) continue;
      const above = density[Math.max(0, j - lift) * W + i];
      const lit = Math.min(1, Math.max(0, 0.36 + (d - above) * 1.15));
      const o = (j * W + i) * 4;
      pixels[o] = 40 + 118 * lit;
      pixels[o + 1] = 49 + 119 * lit;
      pixels[o + 2] = 61 + 119 * lit;
      pixels[o + 3] = d * ends * (0.52 + 0.4 * lit) * 255 + 0.5;
    }
  }
  return pixels;
};

/**
 * The sea of mist that climbs the mountain when the moon goes in: a slow
 * surface with torn wisps on it, and under it nothing but pale depth. The
 * sheet stands on the waterline and is SEA_TOP wolf units high.
 */
export const paintMistSea = (width: number, height: number, seed: number): Uint8ClampedArray => {
  const W = Math.max(8, Math.round(width));
  const H = Math.max(4, Math.round(height));
  const noise = createValueNoise(seed);
  const pixels = new Uint8ClampedArray(W * H * 4);
  const unit = SEA_TOP / H;
  for (let i = 0; i < W; i++) {
    const x = i * unit;
    const ends = smoothstep(0, 0.05, i / W) * (1 - smoothstep(0.95, 1, i / W));
    const surface = SEA_LEVEL + (noise.fbm2(x * 0.7 + 3, 1.5, 2) - 0.5) * 0.24;
    for (let j = 0; j < H; j++) {
      const up = (H - j - 0.5) * unit;
      const wx = noise.fbm2(x * 0.9 + 4, up * 2.4, 2) - 0.5;
      const wy = noise.fbm2(x * 0.9 + 31, up * 2.4 + 7, 2) - 0.5;
      const billow = noise.fbm2(x * 1.15 + wx * 1.1, up * 3.6 + wy * 1.5 + 20, 4);
      const under = surface - up + (billow - 0.5) * 0.5;
      const alpha = smoothstep(-0.12, 0.3, under) * smoothstep(SEA_TOP, SEA_TOP - 0.2, up) * ends;
      if (alpha <= 0.004) continue;
      // The last light lies along the surface and on the backs of the billows.
      const high = 0.25 + 0.75 * smoothstep(0.15, 0.85, up);
      const lit = 0.14 + (0.44 * smoothstep(0.34, 0.78, billow) + 0.2 * Math.exp(-(((under - 0.2) / 0.2) ** 2))) * high;
      const o = (j * W + i) * 4;
      pixels[o] = 34 + 62 * lit;
      pixels[o + 1] = 42 + 65 * lit;
      pixels[o + 2] = 54 + 68 * lit;
      pixels[o + 3] = alpha * 0.95 * 255 + 0.5;
    }
  }
  return pixels;
};

/**
 * The lake at the wolf's feet: haze lying on the far water, the mountain and
 * the roofs mirrored in it dark and broken, long flat strokes of the brush.
 */
export const paintLake = (plan: NightPlan, layout: RidgeLayout): RidgePiece => {
  const { margin, dpr } = layout;
  const noise = createValueNoise(47);
  const W = Math.max(1, Math.ceil((layout.width + margin * 2) * dpr));
  const top = Math.floor(plan.waterline * dpr);
  const H = Math.max(1, Math.ceil((layout.height + 16) * dpr) - top);
  const pixels = new Uint8ClampedArray(W * H * 4);
  const deep = Math.max(1, layout.height - plan.waterline);
  const roofs = new Float32Array(W);
  for (const house of plan.houses) {
    const reach = house.width * 0.62;
    const rise = plan.waterline - house.ground + (house.kind === 'tower' ? house.width * 2.4 : house.wall + house.roof);
    for (let c = Math.max(0, Math.floor((house.x - reach + margin) * dpr)); c < Math.min(W, (house.x + reach + margin) * dpr); c++) {
      const off = Math.abs(c / dpr - margin - house.x) / reach;
      roofs[c] = Math.max(roofs[c], rise * (1 - 0.34 * off * off));
    }
  }
  for (let r = 0; r < H; r++) {
    const down = (r + 0.5) / dpr;
    const far = Math.min(1, down / deep);
    for (let c = 0; c < W; c++) {
      const x = c / dpr - margin;
      const ripple = noise.noise2(x * 0.006 + 3, down * 0.42) - 0.5;
      const fine = noise.noise2(x * 0.021, down * 1.35 + 40) - 0.5;
      const sway = (ripple * 26 + fine * 9) * (0.25 + far);
      // The mirror is foreshortened: water shows less than half the height above it.
      const height = down * 2.3 + fine * 7 + ripple * 9;
      const crest = skylineAt((x + sway - plan.head.x) / plan.unit) * plan.unit;
      const roof = roofs[Math.min(W - 1, Math.max(0, Math.round((x + sway + margin) * dpr)))];
      const mountain = smoothstep(-16, 16, crest - height);
      const village = smoothstep(-6, 6, roof - height);
      const haze = Math.exp(-down / (deep * 0.34));
      const streak = smoothstep(0.52, 0.8, noise.fbm2(x * 0.0065 + 9, down * 0.55, 3));
      let tone = 0.17 + 0.62 * haze + 0.24 * streak * (1 - far * 0.45) + fine * 0.08;
      tone *= 1 - 0.46 * mountain * (1 - haze * 0.6);
      tone *= 1 - 0.55 * village;
      const o = (r * W + c) * 4;
      pixels[o] = 7 + 62 * tone;
      pixels[o + 1] = 10 + 71 * tone;
      pixels[o + 2] = 14 + 82 * tone;
      pixels[o + 3] = 255;
    }
  }
  return { width: W, height: H, top: top / dpr, left: -margin, pixels };
};

/** One curl of mist for the pointer's trail: strands of ink let go in water. */
export const paintMistCurl = (size: number, seed: number): Uint8ClampedArray => {
  const S = Math.max(8, Math.round(size));
  const pixels = new Uint8ClampedArray(S * S * 4);
  const noise = createValueNoise(seed);
  for (let j = 0; j < S; j++) {
    for (let i = 0; i < S; i++) {
      const x = ((i + 0.5) / S) * 2 - 1;
      const y = ((j + 0.5) / S) * 2 - 1;
      const r = Math.hypot(x, y);
      if (r >= 1) continue;
      const wx = (noise.fbm2(x * 1.5 + 7, y * 1.5, 2) - 0.5) * 1.5;
      const wy = (noise.fbm2(x * 1.5 + 27, y * 1.5 + 5, 2) - 0.5) * 1.5;
      const strand = 1 - Math.abs(2 * noise.fbm2((x + wx) * 2.1 + 50, (y + wy) * 2.1, 3) - 1);
      const soft = (1 - r * r) * (1 - r * r);
      const o = (j * S + i) * 4;
      pixels[o] = 206;
      pixels[o + 1] = 212;
      pixels[o + 2] = 220;
      pixels[o + 3] = soft * (0.24 + 0.76 * smoothstep(0.62, 0.98, strand)) * 255 + 0.5;
    }
  }
  return pixels;
};

// ─── Worker protocol ────────────────────────────────────────────────────────

export type LandscapeRequest =
  | { id: number; kind: 'moon'; size: number }
  | { id: number; kind: 'cloud'; width: number; height: number }
  | { id: number; kind: 'mist' | 'sea' | 'shade'; width: number; height: number; seed: number }
  | { id: number; kind: 'far' | 'wolf' | 'village' | 'lake'; layout: RidgeLayout };

export interface LandscapeResult {
  id: number;
  width: number;
  height: number;
  top: number;
  left: number;
  buffer: ArrayBuffer;
}

type PieceRequest = Extract<LandscapeRequest, { layout: RidgeLayout }>;

const MISTS = { mist: paintMistBank, sea: paintMistSea, shade: paintMoonShade } as const;

const paintPiece = (request: PieceRequest): RidgePiece => {
  const { layout } = request;
  const plan = planNight(layout.width, layout.height);
  if (request.kind === 'far') return paintFarRange(plan, layout);
  if (request.kind === 'wolf') return paintWolfMountain(plan, layout);
  return request.kind === 'village' ? paintLampVillage(plan, layout) : paintLake(plan, layout);
};

export const renderLandscapePiece = (request: LandscapeRequest): LandscapeResult => {
  const { id } = request;
  if (request.kind === 'moon') {
    const size = Math.max(8, Math.round(request.size));
    return { id, width: size, height: size, top: 0, left: 0, buffer: paintCrescent(size).buffer as ArrayBuffer };
  }
  if (request.kind === 'cloud' || request.kind === 'mist' || request.kind === 'sea' || request.kind === 'shade') {
    const width = Math.max(8, Math.round(request.width));
    const height = Math.max(4, Math.round(request.height));
    const pixels = request.kind === 'cloud' ? paintCloudWisp(width, height) : MISTS[request.kind](width, height, request.seed);
    return { id, width, height, top: 0, left: 0, buffer: pixels.buffer as ArrayBuffer };
  }
  const piece = paintPiece(request as PieceRequest);
  return { id, width: piece.width, height: piece.height, top: piece.top, left: piece.left, buffer: piece.pixels.buffer as ArrayBuffer };
};
