#!/usr/bin/env node
/**
 * Grades the moonlit ink-wash scenes into their Village Day versions.
 *
 * Each painting keeps its brushwork: shadows lift into warm ink, midtones and
 * mist into morning paper, and a little of the source colour stays for sashes,
 * lanterns, and plum blossom. Only the result is served; no CSS filter runs on
 * the page.
 *
 * Reads public/assets/scenes/<scene>-bg.webp and writes
 * public/assets/scenes/day/<scene>-bg.webp at the same pixel size. The
 * game-night scene has no day version: night phases stay dark in both modes.
 *
 * Usage (sharp is already installed as a transitive dependency):
 *   node scripts/build-day-scenes.mjs
 *   node scripts/build-day-scenes.mjs --out <dir> --width 960   (quick preview)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const SCENES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'assets', 'scenes');
const SCENES = ['sign-in', 'lobby', 'match-setup', 'game-day', 'shop', 'profile', 'village'];

const INK = [43, 37, 31];
const PAPER = [244, 236, 221];
const SUN = [249, 222, 168];
/** Luma where ink ends and where bare paper begins, after the gamma lift. */
const BLACK_POINT = 0.1;
const WHITE_POINT = 0.66;
const GAMMA = 0.45;
/** How far the night sky lifts toward paper. 1 would erase every wash. */
const SKY_LIFT = 0.78;
/** Ignore light above this, so the sky beside the sun lifts as well. */
const LIGHT_CAP = 0.64;
const SOURCE_CHROMA = 0.5;

const option = name => {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
};

const tone = Float32Array.from({ length: 256 }, (_, value) => {
  const t = Math.min(1, Math.max(0, ((value / 255) ** GAMMA - BLACK_POINT) / (WHITE_POINT - BLACK_POINT)));
  return t * t * (3 - 2 * t);
});

/** Eases into paper instead of clipping, so pale mist and far hills survive. */
const shoulder = level => (level < 0.6 ? level : 0.6 + 0.4 * Math.tanh((level - 0.6) / 0.4));

/**
 * Brightest tone around each pixel, as a small blurred map. A flat night sky is
 * its own brightest tone, so dividing by this turns it into paper, while pines
 * and rooftops next to mist keep their ink.
 */
const surroundingLight = async (levels, width, height) => {
  const w = 96;
  const h = Math.round(height * w / width);
  const small = await sharp(Buffer.from(levels.map(level => Math.round(level * 255))), { raw: { width, height, channels: 1 } })
    .resize(w, h, { fit: 'fill' }).extractChannel(0).raw().toBuffer();
  const reach = 4;
  const peak = Buffer.alloc(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let value = 0;
      for (let dy = -reach; dy <= reach; dy += 1) {
        for (let dx = -reach; dx <= reach; dx += 1) {
          const row = Math.min(h - 1, Math.max(0, y + dy));
          value = Math.max(value, small[row * w + Math.min(w - 1, Math.max(0, x + dx))]);
        }
      }
      peak[y * w + x] = value;
    }
  }
  return sharp(peak, { raw: { width: w, height: h, channels: 1 } })
    .blur(7).resize(width, height, { fit: 'fill', kernel: 'cubic' }).extractChannel(0).raw().toBuffer();
};

const grade = async (pixels, width, height) => {
  const count = width * height;
  const lumas = new Float32Array(count);
  const levels = new Float32Array(count);
  const cast = [0, 0, 0];
  for (let i = 0; i < count; i += 1) {
    const luma = 0.2126 * pixels[i * 3] + 0.7152 * pixels[i * 3 + 1] + 0.0722 * pixels[i * 3 + 2];
    lumas[i] = luma;
    levels[i] = tone[Math.round(luma)];
    for (let channel = 0; channel < 3; channel += 1) cast[channel] += (pixels[i * 3 + channel] - luma) / count;
  }
  const light = await surroundingLight(levels, width, height);
  for (let i = 0; i < count; i += 1) {
    const level = shoulder(levels[i] / (1 - SKY_LIFT + SKY_LIFT * Math.min(LIGHT_CAP, Math.max(0.14, light[i] / 255))));
    const sun = Math.min(1, Math.max(0, (lumas[i] - 168) / 60)) * 0.6;
    for (let channel = 0; channel < 3; channel += 1) {
      const paper = PAPER[channel] + (SUN[channel] - PAPER[channel]) * sun;
      const value = INK[channel] + (paper - INK[channel]) * level
        + (pixels[i * 3 + channel] - lumas[i] - cast[channel] * 0.8) * SOURCE_CHROMA;
      pixels[i * 3 + channel] = Math.min(255, Math.max(0, Math.round(value)));
    }
  }
  return pixels;
};

const outDir = path.resolve(option('--out') ?? path.join(SCENES_DIR, 'day'));
const width = Number(option('--width')) || undefined;
await fs.mkdir(outDir, { recursive: true });

for (const scene of SCENES) {
  const { data, info } = await sharp(path.join(SCENES_DIR, `${scene}-bg.webp`))
    .resize(width ? { width } : undefined)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const output = path.join(outDir, `${scene}-bg.webp`);
  const { size } = await sharp(await grade(data, info.width, info.height), { raw: { width: info.width, height: info.height, channels: 3 } })
    .webp({ quality: 86, effort: 6, smartSubsample: true })
    .toFile(output);
  console.log(`${path.relative(process.cwd(), output)} ${info.width}x${info.height} ${Math.round(size / 1024)} KB`);
}
