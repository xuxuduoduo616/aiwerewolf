/**
 * Lays out "AI WEREWOLF" in the title box, draws it with its two werewolf
 * motifs (claw marks through the W, a crystal ball for the O), and samples
 * the result into particle homes for the ink engine.
 */
import { chooseSampleStep, INK_KIND, sampleInkPoints } from './inkTitleField';
import {
  clawMarks,
  clawOutline,
  crystalBall,
  crystalTargets,
  type ClawMark,
  type CrystalBall,
  type GlyphBox,
} from './wordmarkMotifs';

export const WORDMARK_FONT = '"Cinzel", "Fondamento", Georgia, serif';
const WORDMARK = 'AI WEREWOLF';
const WORDMARK_LINES = ['AI', 'WEREWOLF'];
const TRACKING_EM = 0.085;
const LINE_ADVANCE_EM = 1.02;

export interface SampledWordmark {
  /** Letters and claw wounds, viewport px, with their INK_KIND. */
  homes: Float32Array;
  kinds: Uint8Array;
  size: number;
  step: number;
  /** Cap line and baseline of each written line, viewport px. */
  lines: Array<{ top: number; baseline: number }>;
  /** Soft ink-bleed halo of the wordmark, drawn under the particles. */
  glow: HTMLCanvasElement | null;
  glowPad: number;
  glowWidth: number;
  glowHeight: number;
  claw: { box: GlyphBox; marks: ClawMark[] } | null;
  crystal: { ball: CrystalBall; head: Float32Array; eyes: Float32Array } | null;
}

const traceOutline = (ctx: CanvasRenderingContext2D, outline: number[]) => {
  ctx.beginPath();
  ctx.moveTo(outline[0], outline[1]);
  for (let i = 2; i < outline.length; i += 2) ctx.lineTo(outline[i], outline[i + 1]);
  ctx.closePath();
};

const drawCrystal = (ctx: CanvasRenderingContext2D, ball: CrystalBall, cap: number) => {
  const { cx, cy, radius, ring } = ball;
  const plate = cap * 0.055;
  const bottom = ball.standBottom;
  const top = ball.standTop;
  const th = ball.standTopHalf;
  const bh = ball.standBottomHalf;
  // The stand: a waisted neck flaring onto a flat plate.
  ctx.beginPath();
  ctx.moveTo(cx - th, top);
  ctx.quadraticCurveTo(cx - th * 0.7, bottom - plate * 1.6, cx - bh * 0.82, bottom - plate);
  ctx.lineTo(cx - bh, bottom - plate);
  ctx.lineTo(cx - bh, bottom);
  ctx.lineTo(cx + bh, bottom);
  ctx.lineTo(cx + bh, bottom - plate);
  ctx.lineTo(cx + bh * 0.82, bottom - plate);
  ctx.quadraticCurveTo(cx + th * 0.7, bottom - plate * 1.6, cx + th, top);
  ctx.closePath();
  ctx.fill();
  // The ball sits in the stand's cup: clear the disc, then draw its glass rim.
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.lineWidth = ring;
  ctx.beginPath();
  ctx.arc(cx, cy, radius - ring / 2, 0, Math.PI * 2);
  ctx.stroke();
  // A curved glint of moonlight on the glass.
  ctx.lineWidth = ring * 0.7;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.7, Math.PI * 1.1, Math.PI * 1.36);
  ctx.stroke();
  ctx.lineCap = 'butt';
};

/**
 * Samples the wordmark inside `rect` into viewport-space homes. `detail` samples
 * on a finer bitmap than CSS pixels, so small letters are written in finer ink.
 */
export const sampleWordmark = (rect: DOMRect, maxCount: number, detail = 1): SampledWordmark | null => {
  const w = Math.max(1, Math.floor(rect.width * detail));
  const h = Math.max(1, Math.floor(rect.height * detail));
  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  const ctx = off.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  const lines = w / h < 3.2 ? WORDMARK_LINES : [WORDMARK];
  const lineWidth = (line: string, size: number) => {
    let width = 0;
    for (const ch of line) width += ctx.measureText(ch).width;
    return width + TRACKING_EM * size * Math.max(0, line.length - 1);
  };
  ctx.font = `700 100px ${WORDMARK_FONT}`;
  const widest = Math.max(...lines.map(line => lineWidth(line, 100)));
  const capAt100 = ctx.measureText('W').actualBoundingBoxAscent || 70;
  const heightAt100 = capAt100 + (lines.length - 1) * LINE_ADVANCE_EM * 100;
  // Leave room under the last line for the crystal ball's stand.
  const size = Math.max(12, Math.min((w * 0.97 / widest) * 100, (h * 0.86 / heightAt100) * 100));
  ctx.font = `700 ${size}px ${WORDMARK_FONT}`;
  const cap = (capAt100 / 100) * size;
  const block = cap + (lines.length - 1) * LINE_ADVANCE_EM * size;

  // Lay out every glyph once.
  const glyphs: GlyphBox[] = [];
  let baseline = (h - block) / 2 + cap;
  for (const line of lines) {
    let x = (w - lineWidth(line, size)) / 2;
    for (const ch of line) {
      const advance = ctx.measureText(ch).width;
      if (ch !== ' ') glyphs.push({ char: ch, x, width: advance, top: baseline - cap, cap, baseline });
      x += advance + TRACKING_EM * size;
    }
    baseline += LINE_ADVANCE_EM * size;
  }
  const clawBox = glyphs.find(g => g.char === 'W') ?? null;
  const crystalBox = glyphs.find(g => g.char === 'O') ?? null;
  const marks = clawBox ? clawMarks(clawBox) : [];
  const ball = crystalBox ? crystalBall(crystalBox) : null;

  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  ctx.textBaseline = 'alphabetic';
  for (const glyph of glyphs) {
    if (glyph === crystalBox && ball) { drawCrystal(ctx, ball, cap); continue; }
    ctx.fillText(glyph.char, glyph.x, glyph.baseline);
    if (glyph !== clawBox) continue;
    // Rake the claw marks through this letter only.
    ctx.save();
    ctx.beginPath();
    ctx.rect(glyph.x - 1, glyph.top - cap * 0.4, glyph.width + 2, cap * 1.8);
    ctx.clip();
    ctx.globalCompositeOperation = 'destination-out';
    for (const mark of marks) { traceOutline(ctx, clawOutline(mark)); ctx.fill(); }
    ctx.restore();
  }

  // The halo is a shadow only: the bitmap is drawn far off-canvas.
  const glowPad = Math.ceil(size * 0.5);
  const glow = document.createElement('canvas');
  glow.width = w + glowPad * 2;
  glow.height = h + glowPad * 2;
  const glowCtx = glow.getContext('2d');
  if (glowCtx) {
    glowCtx.shadowColor = 'rgba(236, 229, 214, 0.9)';
    glowCtx.shadowOffsetX = 20000;
    glowCtx.shadowBlur = size * 0.32;
    glowCtx.drawImage(off, glowPad - 20000, glowPad);
    glowCtx.shadowBlur = size * 0.08;
    glowCtx.drawImage(off, glowPad - 20000, glowPad);
  }

  const data = ctx.getImageData(0, 0, w, h).data;
  const step = chooseSampleStep(data, w, h, 2, maxCount);
  const ink = sampleInkPoints(data, w, h, step);

  // The wounds: a thin glowing core inside each cut, only where the W was.
  let scar: Float32Array = new Float32Array(0);
  if (clawBox) {
    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillText(clawBox.char, clawBox.x, clawBox.baseline);
    ctx.globalCompositeOperation = 'source-in';
    for (const mark of marks) { traceOutline(ctx, clawOutline(mark, 0.42)); ctx.fill(); }
    ctx.globalCompositeOperation = 'source-over';
    scar = sampleInkPoints(ctx.getImageData(0, 0, w, h).data, w, h, Math.max(1, Math.round(step * 0.8)), 60);
  }

  const homes = new Float32Array(ink.length + scar.length);
  homes.set(ink, 0);
  homes.set(scar, ink.length);
  const kinds = new Uint8Array(homes.length / 2);
  kinds.fill(INK_KIND.scar, ink.length / 2);
  for (let i = 0; i < homes.length; i += 2) {
    homes[i] = homes[i] / detail + rect.left;
    homes[i + 1] = homes[i + 1] / detail + rect.top;
  }

  const toViewport = (box: GlyphBox): GlyphBox => ({
    char: box.char,
    x: box.x / detail + rect.left,
    width: box.width / detail,
    top: box.top / detail + rect.top,
    cap: box.cap / detail,
    baseline: box.baseline / detail + rect.top,
  });
  const clawView = clawBox ? toViewport(clawBox) : null;
  const crystalView = crystalBox ? crystalBall(toViewport(crystalBox)) : null;
  return {
    homes,
    kinds,
    size: size / detail,
    step: step / detail,
    lines: lines.map((_, n) => {
      const foot = ((h - block) / 2 + cap + n * LINE_ADVANCE_EM * size) / detail + rect.top;
      return { top: foot - cap / detail, baseline: foot };
    }),
    glow: glowCtx ? glow : null,
    glowPad: glowPad / detail,
    glowWidth: glow.width / detail,
    glowHeight: glow.height / detail,
    claw: clawView ? { box: clawView, marks: clawMarks(clawView) } : null,
    crystal: crystalView ? { ball: crystalView, ...crystalTargets(crystalView, step / detail) } : null,
  };
};
