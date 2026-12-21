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

/** Canvas fonts can't read CSS variables: keep in step with --font-display. */
export const WORDMARK_FONT = '"Cormorant Garamond", Georgia, serif';
const WORDMARK_LINES = ['AI', 'WEREWOLF'];
const TRACKING_EM = 0.085;
const LINE_ADVANCE_EM = 1.02;

export interface SampledWordmark {
  /** Letters and claw wounds, viewport px, with their INK_KIND. */
  homes: Float32Array;
  kinds: Uint8Array;
  size: number;
  step: number;
  /** Soft ink-bleed halo of the wordmark, drawn under the particles. */
  glow: HTMLCanvasElement | null;
  glowPad: number;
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

/** Samples the wordmark inside `rect` into viewport-space homes. */
export const sampleWordmark = (rect: DOMRect, maxCount: number): SampledWordmark | null => {
  const w = Math.max(1, Math.floor(rect.width));
  const h = Math.max(1, Math.floor(rect.height));
  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  const ctx = off.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  const lines = WORDMARK_LINES;
  const lineScale = (line: string) => (line === 'AI' ? 1.22 : 1);
  const lineWidth = (line: string, size: number) => {
    let width = 0;
    ctx.font = `700 ${size}px ${WORDMARK_FONT}`;
    for (const ch of line) width += ctx.measureText(ch).width;
    return width + TRACKING_EM * size * Math.max(0, line.length - 1);
  };
  ctx.font = `700 100px ${WORDMARK_FONT}`;
  const widest = Math.max(...lines.map(line => lineWidth(line, 100 * lineScale(line))));
  const capAt100 = ctx.measureText('W').actualBoundingBoxAscent || 70;
  const heightAt100 = lines.reduce((sum, line, index) => {
    const scale = lineScale(line);
    return sum + capAt100 * scale + (index === 0 ? 0 : LINE_ADVANCE_EM * 100 * scale);
  }, 0);
  // Leave room under the last line for the crystal ball's stand.
  const size = Math.max(12, Math.min((w * 0.94 / widest) * 100, (h * 0.78 / heightAt100) * 100));
  const cap = (capAt100 / 100) * size;
  const block = lines.reduce((sum, line, index) => {
    const scale = lineScale(line);
    return sum + cap * scale + (index === 0 ? 0 : LINE_ADVANCE_EM * size * scale);
  }, 0);

  // Lay out every glyph once. “AI” sits a little larger above “WEREWOLF”.
  const glyphs: GlyphBox[] = [];
  let baseline = (h - block) / 2;
  for (const line of lines) {
    const lineSize = size * lineScale(line);
    const lineCap = cap * lineScale(line);
    baseline += lineCap;
    ctx.font = `700 ${lineSize}px ${WORDMARK_FONT}`;
    let x = (w - lineWidth(line, lineSize)) / 2;
    for (const ch of line) {
      const advance = ctx.measureText(ch).width;
      if (ch !== ' ') glyphs.push({ char: ch, x, width: advance, top: baseline - lineCap, cap: lineCap, baseline });
      x += advance + TRACKING_EM * lineSize;
    }
    baseline += LINE_ADVANCE_EM * lineSize - lineCap;
  }
  ctx.font = `700 ${size}px ${WORDMARK_FONT}`;
  const clawBox = glyphs.find(g => g.char === 'W') ?? null;
  const crystalBox = glyphs.find(g => g.char === 'O') ?? null;
  const marks = clawBox ? clawMarks(clawBox) : [];
  const ball = crystalBox ? crystalBall(crystalBox) : null;

  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  ctx.textBaseline = 'alphabetic';
  const fontFor = (glyph: GlyphBox) => `700 ${size * (glyph.cap / cap)}px ${WORDMARK_FONT}`;
  for (const glyph of glyphs) {
    ctx.font = fontFor(glyph);
    if (glyph === crystalBox && ball) { drawCrystal(ctx, ball, glyph.cap); continue; }
    ctx.fillText(glyph.char, glyph.x, glyph.baseline);
    if (glyph !== clawBox) continue;
    // Rake the claw marks through this letter only.
    ctx.save();
    ctx.beginPath();
    ctx.rect(glyph.x - 1, glyph.top - glyph.cap * 0.4, glyph.width + 2, glyph.cap * 1.8);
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
    ctx.font = fontFor(clawBox);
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
    homes[i] += rect.left;
    homes[i + 1] += rect.top;
  }

  const toViewport = (box: GlyphBox): GlyphBox => ({
    ...box, x: box.x + rect.left, top: box.top + rect.top, baseline: box.baseline + rect.top,
  });
  const clawView = clawBox ? toViewport(clawBox) : null;
  const crystalView = crystalBox ? crystalBall(toViewport(crystalBox)) : null;
  return {
    homes,
    kinds,
    size,
    step,
    glow: glowCtx ? glow : null,
    glowPad,
    claw: clawView ? { box: clawView, marks: clawMarks(clawView) } : null,
    crystal: crystalView ? { ball: crystalView, ...crystalTargets(crystalView, step) } : null,
  };
};
