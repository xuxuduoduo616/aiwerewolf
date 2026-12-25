/**
 * Canvas renderer for the intro page's living wordmark. Samples "AI WEREWOLF"
 * into ink particles (see introWordmark.ts and inkTitleField.ts), lets the
 * pointer stir them, lets a soft breeze pass through when nobody is moving,
 * drifts fog through the letters, trails moonlit mist behind the cursor, and
 * disperses the ink when the visitor enters.
 *
 * It also keeps the one frame loop of the page: the lamps, mist and water of
 * the landscape (nightScene.ts) are drawn from here, so everything answers the
 * same pointer in the same frame.
 *
 * Two werewolf motifs live in the letters (see wordmarkMotifs.ts):
 *  - brushing past the clawed W tears it open again: three claws rake
 *    through, the ink is flung apart, sparks fly;
 *  - looking into the crystal-ball O makes its swirling mist gather into a
 *    wolf's head with burning eyes, as a seer would see a werewolf.
 *
 * Purely decorative: the page keeps a real <h1> for assistive technology and
 * shows it instead whenever this engine cannot run.
 */
import {
  carryInk,
  createInkField,
  INK_KIND,
  particleAppearance,
  smoothstep,
  stepInkField,
  type FieldPointer,
  type InkField,
} from './inkTitleField';
import { webFontsDeclared } from '../webFonts';
import { paintMistBank } from './inkLandscape';
import { strokeOutline } from './inkNoise';
import { sampleWordmark, WORDMARK_FONT } from './introWordmark';
import { mistCurl, type NightScene } from './nightScene';
import {
  clawMarks,
  clawOutline,
  clawPoint,
  polygonCentroid,
  rakeInkField,
  wolfHead,
  type ClawMark,
  type CrystalBall,
  type GlyphBox,
} from './wordmarkMotifs';

export const INTRO_EXIT_MS = 760;

/** The letters are written in a stand-in face if theirs takes longer than this. */
const FONT_PATIENCE_MS = 1400;
const BREATH_SECONDS = 5.6;
const BREEZE_START_S = 6;
const BREEZE_CYCLE_S = 17;
const BREEZE_SWEEP_S = 7;
const IDLE_MS = 4200;
const MAX_PUFFS = 90;
/** The brush line of moonlight behind the pointer, before it dissolves into mist. */
const MAX_TRAIL = 46;
const TRAIL_LIFE_S = 0.95;
/** Now and then moonlight passes over the letters. */
const GLINT_START_S = 2.5;
const GLINT_CYCLE_S = 9.5;
const GLINT_SWEEP_S = 2.4;
/** Letter ink, from the moonlit top of a stroke down into the mist. */
const LETTER_INKS = ['248, 243, 232', '232, 227, 216', '202, 201, 198', '162, 168, 177'] as const;
const LETTER_ALPHA = [0.98, 0.95, 0.88, 0.74] as const;
const MAX_SPARKS = 160;
/** Claw strike timing: each claw sweeps in, the next follows, then all fade. */
const SLASH_SWEEP_MS = 120;
const SLASH_STAGGER_MS = 46;
const SLASH_FADE_MS = 640;
const CLAW_COOLDOWN_MS = 900;
const SHAKE_MS = 220;
/** Every so often the wolf's eyes glint in the ball, to invite a look. */
const TEASE_CYCLE_S = 9;
const TEASE_START_S = 5;

/** What a crystal particle becomes when the wolf shows. */
const ROLE_HEAD = 0;
const ROLE_EYE = 1;
const ROLE_RIM = 2;

interface Puff {
  x: number; y: number; vx: number; vy: number;
  r0: number; age: number; life: number; alpha: number; crimson: boolean;
  turn: number; spin: number; curl: number;
}

/** One point of the brush line the pointer leaves. A lifted brush starts a new line. */
interface TrailPoint { x: number; y: number; w: number; age: number; first: boolean }

interface Spark { x: number; y: number; vx: number; vy: number; age: number; life: number }

interface Wisp {
  x: number; y: number; w: number; h: number;
  vx: number; drift: number; alpha: number; phase: number; front: boolean;
}

interface Layout {
  left: number; right: number; top: number; bottom: number;
  cx: number; cy: number; radius: number; lineScale: number;
  glow: HTMLCanvasElement | null; glowPad: number; glowWidth: number; glowHeight: number;
  /** Per particle: which of LETTER_INKS it is written in. */
  inks: Uint8Array;
}

interface Claw {
  box: GlyphBox;
  marks: ClawMark[];
  /** The marks a strike replays, reaching past the letter. */
  strike: ClawMark[];
  hit: { left: number; top: number; right: number; bottom: number };
  reach: number;
  readyAt: number;
}

interface Slash { start: number; raked: boolean[] }

interface Crystal {
  ball: CrystalBall;
  /** Index of the first crystal particle in the field. */
  start: number;
  count: number;
  rho: Float32Array;
  angle0: Float32Array;
  omega: Float32Array;
  stagger: Float32Array;
  tx: Float32Array;
  ty: Float32Array;
  role: Uint8Array;
  /** Per-frame: how far each particle has gone over to the wolf, 0..1. */
  shown: Float32Array;
  /** Per-frame: mist brightness band, 0..1. */
  band: Float32Array;
  eyes: Array<{ x: number; y: number }>;
  reveal: number;
  holdUntil: number;
}

export interface IntroInkOptions {
  canvas: HTMLCanvasElement;
  /** The element whose box the wordmark fills. */
  slot: HTMLElement;
  /** Receives --intro-px / --intro-py parallax values in -1..1. */
  root: HTMLElement;
  /** performance.now() when the visitor chose to enter, or null. */
  getExitStart: () => number | null;
  /** The living part of the landscape, if there is one. */
  night?: NightScene | null;
  onFirstStir?: () => void;
  onReady: () => void;
}

const makeSprite = (rgb: string): HTMLCanvasElement => {
  const sprite = document.createElement('canvas');
  sprite.width = 128;
  sprite.height = 128;
  const g = sprite.getContext('2d');
  if (g) {
    const gradient = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gradient.addColorStop(0, `rgba(${rgb}, 1)`);
    gradient.addColorStop(0.35, `rgba(${rgb}, 0.55)`);
    gradient.addColorStop(0.7, `rgba(${rgb}, 0.14)`);
    gradient.addColorStop(1, `rgba(${rgb}, 0)`);
    g.fillStyle = gradient;
    g.fillRect(0, 0, 128, 128);
  }
  return sprite;
};

/** A long wisp of the same cloud-sea mist that lies in the valley. */
const makeFogTexture = (): HTMLCanvasElement => {
  const fog = document.createElement('canvas');
  fog.width = 400;
  fog.height = 96;
  fog.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(paintMistBank(400, 96, 29)), 400, 96), 0, 0);
  return fog;
};

/** Resolves true when the wordmark's own face is ready, false when there is none to be had. */
const loadWordmarkFont = (): Promise<boolean> => {
  const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
  if (!fonts?.load) return Promise.resolve(false);
  return webFontsDeclared()
    .then(() => fonts.load(`700 100px ${WORDMARK_FONT}`))
    .then(faces => faces.length > 0, () => false);
};

const tracePolygon = (path: Path2D, outline: number[]) => {
  path.moveTo(outline[0], outline[1]);
  for (let i = 2; i < outline.length; i += 2) path.lineTo(outline[i], outline[i + 1]);
  path.closePath();
};

/** Letters are written wet at the top and dry toward the foot, where they stand in mist. */
const letterInks = (homes: Float32Array, lines: ReadonlyArray<{ top: number; baseline: number }>): Uint8Array => {
  const inks = new Uint8Array(homes.length / 2);
  for (let i = 0; i < inks.length; i++) {
    const x = homes[i * 2];
    const y = homes[i * 2 + 1];
    const line = lines.find(l => y <= l.baseline + (l.baseline - l.top) * 0.2) ?? lines[lines.length - 1];
    const down = (y - line.top) / Math.max(1, line.baseline - line.top);
    const pooled = 0.5 * Math.sin(x * 0.031 + y * 0.047) + 0.5 * Math.sin(x * 0.083 - y * 0.029 + 2);
    const dry = down * 0.86 + pooled * 0.15 + (Math.random() - 0.5) * 0.3;
    inks[i] = dry < 0.2 ? 0 : dry < 0.52 ? 1 : dry < 0.84 ? 2 : 3;
  }
  return inks;
};

const easeOutCubic = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);

/** Builds the crystal's particles: mist orbiting inside the ball, each with a place in the wolf. */
const buildCrystal = (
  ball: CrystalBall,
  head: Float32Array,
  eyes: Float32Array,
  start: number,
): Crystal => {
  const headCount = head.length / 2;
  const eyeCount = eyes.length / 2;
  const rimCount = Math.round((headCount + eyeCount) * 0.3) + 10;
  const count = headCount + eyeCount + rimCount;
  const crystal: Crystal = {
    ball, start, count,
    rho: new Float32Array(count),
    angle0: new Float32Array(count),
    omega: new Float32Array(count),
    stagger: new Float32Array(count),
    tx: new Float32Array(count),
    ty: new Float32Array(count),
    role: new Uint8Array(count),
    shown: new Float32Array(count),
    band: new Float32Array(count),
    eyes: wolfHead(ball).eyes.map(polygonCentroid),
    reveal: 0,
    holdUntil: -Infinity,
  };
  for (let j = 0; j < count; j++) {
    const rho = Math.sqrt(Math.random()) * 0.94;
    crystal.rho[j] = rho;
    crystal.angle0[j] = Math.random() * Math.PI * 2;
    // A slow vortex: the middle turns faster than the edge.
    crystal.omega[j] = 0.22 + 0.55 * (1 - rho) + Math.random() * 0.08;
    crystal.stagger[j] = Math.random();
    if (j < headCount) {
      crystal.role[j] = ROLE_HEAD;
      crystal.tx[j] = head[j * 2];
      crystal.ty[j] = head[j * 2 + 1];
    } else if (j < headCount + eyeCount) {
      const e = j - headCount;
      crystal.role[j] = ROLE_EYE;
      crystal.tx[j] = eyes[e * 2];
      crystal.ty[j] = eyes[e * 2 + 1];
    } else {
      const angle = Math.random() * Math.PI * 2;
      const r = ball.inner * (0.84 + Math.random() * 0.12);
      crystal.role[j] = ROLE_RIM;
      crystal.tx[j] = ball.cx + Math.cos(angle) * r;
      crystal.ty[j] = ball.cy + Math.sin(angle) * r;
    }
  }
  return crystal;
};

const crystalMist = (crystal: Crystal, j: number, t: number) => {
  const angle = crystal.angle0[j] + t * crystal.omega[j];
  const r = crystal.rho[j] * crystal.ball.inner;
  return { angle, x: crystal.ball.cx + Math.cos(angle) * r, y: crystal.ball.cy + Math.sin(angle) * r * 0.94 };
};

/** Starts the engine; returns a disposer, or null when 2D canvas is unavailable. */
export const startIntroInk = (options: IntroInkOptions): (() => void) | null => {
  const { canvas, slot, root, getExitStart, night, onFirstStir, onReady } = options;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const curls = [3, 19, 41, 67].map(seed => mistCurl(seed));
  const cinnabar = makeSprite('190, 58, 44');
  const moonlight = makeSprite('236, 229, 214');
  const ember = makeSprite('255, 92, 60');
  const seer = makeSprite('150, 168, 222');
  const fog = makeFogTexture();

  let disposed = false;
  let raf = 0;
  let resizeTimer = 0;
  let dpr = 1;
  let width = 0;
  let height = 0;
  let field: InkField | null = null;
  let layout: Layout | null = null;
  let claw: Claw | null = null;
  let crystal: Crystal | null = null;
  let start = 0;
  let last = 0;
  let stirred = false;
  let exitBurst = false;
  let shownReveal = '';
  const puffs: Puff[] = [];
  const trail: TrailPoint[] = [];
  const sparks: Spark[] = [];
  const slashes: Slash[] = [];
  const wisps: Wisp[] = [];
  const shake = { start: -Infinity, magnitude: 0 };
  const pointer = {
    x: 0, y: 0, vx: 0, vy: 0, lastMove: -Infinity, active: false, trail: 0,
  };
  const light = { x: 0, y: 0, alpha: 0 };
  const parallax = { x: 0, y: 0, shownX: 0, shownY: 0, writtenX: '', writtenY: '' };

  const fit = () => {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  };

  const build = (settled: boolean, keepFog = false) => {
    fit();
    const rect = slot.getBoundingClientRect();
    // Small letters (phones) and sharp screens on strong machines get finer ink.
    const phone = width < 700;
    const fine = !phone && dpr > 1.4 && (navigator.hardwareConcurrency ?? 4) >= 8;
    const sampled = sampleWordmark(rect, phone ? 5600 : fine ? 20000 : 12000, phone || fine ? 2 : 1);
    if (!sampled) return false;

    const baseCount = sampled.homes.length / 2;
    crystal = sampled.crystal
      ? buildCrystal(sampled.crystal.ball, sampled.crystal.head, sampled.crystal.eyes, baseCount)
      : null;
    const total = baseCount + (crystal?.count ?? 0);
    const homes = new Float32Array(total * 2);
    homes.set(sampled.homes);
    const kinds = new Uint8Array(total);
    kinds.set(sampled.kinds);
    if (crystal) {
      for (let j = 0; j < crystal.count; j++) {
        const m = crystalMist(crystal, j, 0);
        homes[(baseCount + j) * 2] = m.x;
        homes[(baseCount + j) * 2 + 1] = m.y;
        kinds[baseCount + j] = INK_KIND.crystal;
      }
    }
    field = createInkField(homes, {
      spreadX: width * 0.42,
      spreadY: height * 0.3,
      settled,
      sweep: 1.1,
      cell: sampled.step,
      kinds,
    });

    claw = null;
    if (sampled.claw) {
      const { box, marks } = sampled.claw;
      const margin = box.cap * 0.12;
      claw = {
        box,
        marks,
        strike: clawMarks(box, 1.45),
        hit: {
          left: box.x - margin, right: box.x + box.width + margin,
          top: box.top - margin, bottom: box.baseline + margin,
        },
        reach: box.cap * 0.2,
        readyAt: 0,
      };
      canvas.dataset.claw = [claw.hit.left, claw.hit.top, claw.hit.right - claw.hit.left, claw.hit.bottom - claw.hit.top]
        .map(Math.round).join(',');
    }
    if (crystal) {
      const { cx, cy, radius } = crystal.ball;
      canvas.dataset.crystal = [cx, cy, radius].map(Math.round).join(',');
    }

    layout = {
      left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
      cx: rect.left + rect.width / 2,
      cy: rect.top + rect.height / 2,
      radius: Math.min(170, Math.max(70, sampled.size * 0.85)),
      lineScale: Math.max(0.8, sampled.step / 2),
      glow: sampled.glow,
      glowPad: sampled.glowPad,
      glowWidth: sampled.glowWidth,
      glowHeight: sampled.glowHeight,
      inks: letterInks(homes, sampled.lines),
    };

    if (keepFog) return true;
    // Banks of fog drifting through the letters, some behind and some in front.
    wisps.length = 0;
    for (let i = 0; i < 7; i++) {
      const front = i % 3 === 2;
      const w = Math.max(280, rect.width * (0.36 + Math.random() * 0.26));
      const drift = (0.1 + Math.random() * 0.2) * (i % 2 ? 1 : -1);
      wisps.push({
        x: rect.left + Math.random() * rect.width,
        y: rect.top + rect.height * (0.3 + Math.random() * 0.85),
        w,
        h: w * (0.16 + Math.random() * 0.06),
        vx: drift,
        drift,
        alpha: front ? 0.1 + Math.random() * 0.08 : 0.2 + Math.random() * 0.16,
        phase: Math.random() * Math.PI * 2,
        front,
      });
    }
    return true;
  };

  const spawnPuff = (x: number, y: number, vx: number, vy: number, scale: number, crimson: boolean) => {
    if (puffs.length >= MAX_PUFFS) puffs.shift();
    puffs.push({
      x, y,
      vx: vx * 0.12 + (Math.random() - 0.5) * 0.4,
      vy: vy * 0.12 + (Math.random() - 0.5) * 0.4 - 0.08,
      r0: (16 + Math.random() * 18) * scale,
      age: 0,
      life: 1.8 + Math.random() * 1.4,
      alpha: crimson ? 0.07 : 0.13 + Math.random() * 0.09,
      crimson,
      turn: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 1.1,
      curl: Math.floor(Math.random() * curls.length),
    });
  };

  const insideWordmark = (x: number, y: number) => Boolean(layout
    && x > layout.left && x < layout.right && y > layout.top && y < layout.bottom);
  const insideClaw = (x: number, y: number) => Boolean(claw
    && x > claw.hit.left && x < claw.hit.right && y > claw.hit.top && y < claw.hit.bottom);
  const insideCrystal = (x: number, y: number) => Boolean(crystal
    && Math.hypot(x - crystal.ball.cx, y - crystal.ball.cy) < crystal.ball.radius * 1.2);

  const strike = (now: number) => {
    if (!claw || !layout || now < claw.readyAt || getExitStart() !== null) return;
    claw.readyAt = now + CLAW_COOLDOWN_MS;
    slashes.push({ start: now, raked: claw.strike.map(() => false) });
    shake.start = now;
    shake.magnitude = Math.max(2, claw.box.cap * 0.035);
    night?.strike(now);
  };

  const onPointerMove = (event: PointerEvent) => {
    const { clientX: x, clientY: y } = event;
    const now = performance.now();
    if (pointer.active) {
      const dx = x - pointer.x;
      const dy = y - pointer.y;
      const clamp = (v: number) => Math.max(-40, Math.min(40, v));
      pointer.vx = clamp(pointer.vx * 0.5 + dx * 0.5);
      pointer.vy = clamp(pointer.vy * 0.5 + dy * 0.5);
      const travelled = Math.hypot(dx, dy);
      pointer.trail += travelled;
      // The brush: a slow hand presses, a fast one flies.
      const before = trail[trail.length - 1];
      if (!before || Math.hypot(x - before.x, y - before.y) > 4) {
        const pressure = Math.max(0.9, 8.5 - travelled * 0.2);
        if (trail.length >= MAX_TRAIL) trail.shift();
        trail.push({ x, y, w: before && before.age < 0.12 ? before.w + (pressure - before.w) * 0.24 : 0.6, age: 0, first: !before || before.age > 0.3 });
      }
      night?.stir(x, y, travelled, now);
      // Mist is laid along the path, a few puffs per event at most.
      const puffCount = Math.min(6, Math.floor(pointer.trail / 14));
      for (let n = 1; n <= puffCount; n++) {
        const px = pointer.x + (dx * n) / puffCount;
        const py = pointer.y + (dy * n) / puffCount;
        spawnPuff(px, py, pointer.vx, pointer.vy, 1, insideWordmark(px, py) && Math.random() < 0.18);
      }
      pointer.trail = puffCount === 6 ? 0 : pointer.trail - puffCount * 14;
      // Brushing past the clawed W tears it open again.
      if (insideClaw(x, y) && Math.abs(pointer.vx) + Math.abs(pointer.vy) > 3) strike(now);
    } else {
      light.x = x;
      light.y = y;
    }
    pointer.x = x;
    pointer.y = y;
    pointer.active = true;
    pointer.lastMove = now;
    parallax.x = (x / Math.max(width, 1) - 0.5) * 2;
    parallax.y = (y / Math.max(height, 1) - 0.5) * 2;
    if (!stirred && getExitStart() === null) {
      stirred = true;
      onFirstStir?.();
    }
  };
  const onPointerDown = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') {
      pointer.active = false; // start a fresh stroke, no jump from the last touch
      onPointerMove(event);
    }
    const now = performance.now();
    if (insideClaw(event.clientX, event.clientY)) strike(now);
    // A tap on the ball holds the vision a moment for fingers that lift at once.
    if (crystal && insideCrystal(event.clientX, event.clientY)) crystal.holdUntil = now + 2800;
    if (event.pointerType !== 'mouse') night?.tap(event.clientX, event.clientY, now);
  };
  const onPointerEnd = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') pointer.active = false;
  };
  const onLeaveWindow = (event: MouseEvent) => {
    if (!event.relatedTarget) pointer.active = false;
  };
  const onResize = () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      if (!disposed) build(true);
    }, 160);
  };

  const breeze = (t: number): FieldPointer | null => {
    if (!layout || t < BREEZE_START_S) return null;
    const phase = ((t - BREEZE_START_S) % BREEZE_CYCLE_S) / BREEZE_SWEEP_S;
    if (phase > 1) return null;
    const eased = phase * phase * (3 - 2 * phase);
    const span = layout.right - layout.left + layout.radius * 2;
    const halfHeight = (layout.bottom - layout.top) / 2;
    return {
      x: layout.left - layout.radius + span * eased,
      y: layout.cy + Math.sin(phase * Math.PI * 2.2) * halfHeight * 0.6,
      vx: span / (BREEZE_SWEEP_S * 60) * 1.5,
      vy: 0,
      strength: 0.2 * Math.sin(phase * Math.PI),
    };
  };

  /** Advances the claw strikes: each claw rakes the ink as it sweeps in. */
  const updateSlashes = (now: number) => {
    if (!claw || !field) return;
    const ink = field;
    const { strike: marks, reach } = claw;
    for (let s = slashes.length - 1; s >= 0; s--) {
      const slash = slashes[s];
      marks.forEach((mark, k) => {
        if (slash.raked[k] || now < slash.start + k * SLASH_STAGGER_MS) return;
        slash.raked[k] = true;
        rakeInkField(ink, mark, reach, 8.5);
        for (let n = 0; n < 9; n++) {
          if (sparks.length >= MAX_SPARKS) sparks.shift();
          const p = clawPoint(mark, 0.15 + Math.random() * 0.8);
          const speed = 3 + Math.random() * 8;
          sparks.push({
            x: p.x, y: p.y,
            vx: mark.dx * speed + mark.nx * (Math.random() - 0.5) * 3.5,
            vy: mark.dy * speed + mark.ny * (Math.random() - 0.5) * 3.5 - Math.random() * 1.5,
            age: 0, life: 0.3 + Math.random() * 0.45,
          });
        }
        for (let n = 0; n < 3; n++) {
          const p = clawPoint(mark, 0.2 + n * 0.3);
          spawnPuff(p.x, p.y, mark.dx * 14, mark.dy * 14, 0.9, true);
        }
      });
      if (now - slash.start > SLASH_STAGGER_MS * marks.length + SLASH_SWEEP_MS + SLASH_FADE_MS) slashes.splice(s, 1);
    }
  };

  /** Turns the mist in the ball, and moves it toward the wolf as the vision comes. */
  const updateCrystal = (now: number, t: number, dt: number) => {
    if (!crystal || !field) return;
    const gazing = pointer.active && insideCrystal(pointer.x, pointer.y) && getExitStart() === null;
    const want = gazing || now < crystal.holdUntil ? 1 : 0;
    crystal.reveal += (want - crystal.reveal) * Math.min(1, (want ? 0.045 : 0.03) * dt);
    if (crystal.reveal < 0.001) crystal.reveal = 0;
    for (let j = 0; j < crystal.count; j++) {
      const i = crystal.start + j;
      const m = crystalMist(crystal, j, t);
      const shown = smoothstep(crystal.stagger[j] * 0.45, crystal.stagger[j] * 0.45 + 0.55, crystal.reveal);
      crystal.shown[j] = shown;
      crystal.band[j] = 0.5 + 0.5 * Math.sin(m.angle * 2 - crystal.rho[j] * 7 + t * 0.9);
      field.hx[i] = m.x + (crystal.tx[j] - m.x) * shown;
      field.hy[i] = m.y + (crystal.ty[j] - m.y) * shown;
    }
    const state = crystal.reveal > 0.9 ? 'wolf' : 'mist';
    if (state !== shownReveal) {
      shownReveal = state;
      canvas.dataset.reveal = state;
    }
  };

  const updateWisps = (dt: number) => {
    if (!layout) return;
    for (const wisp of wisps) {
      // The pointer pushes fog it passes through; it eases back to its own drift.
      if (pointer.active && Math.abs(pointer.x - wisp.x) < wisp.w / 2 && Math.abs(pointer.y - wisp.y) < wisp.h) {
        wisp.vx = Math.max(-3, Math.min(3, wisp.vx + pointer.vx * 0.012 * dt));
      }
      wisp.vx += (wisp.drift - wisp.vx) * Math.min(1, 0.012 * dt);
      wisp.x += wisp.vx * dt;
      const margin = wisp.w * 0.6;
      if (wisp.x > layout.right + margin) wisp.x = layout.left - margin;
      if (wisp.x < layout.left - margin) wisp.x = layout.right + margin;
    }
  };

  const updateSparks = (dt: number) => {
    for (let i = sparks.length - 1; i >= 0; i--) {
      const spark = sparks[i];
      spark.age += dt / 60;
      if (spark.age >= spark.life) { sparks.splice(i, 1); continue; }
      const drag = Math.pow(0.93, dt);
      spark.vx *= drag;
      spark.vy = spark.vy * drag + 0.14 * dt;
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
    }
  };

  const drawWisps = (front: boolean, t: number, fade: number) => {
    const appear = smoothstep(0.8, 3.4, t) * fade;
    if (appear <= 0) return;
    for (const wisp of wisps) {
      if (wisp.front !== front) continue;
      ctx.globalAlpha = wisp.alpha * appear * (0.75 + 0.25 * Math.sin(t * 0.35 + wisp.phase));
      ctx.drawImage(fog, wisp.x - wisp.w / 2, wisp.y - wisp.h / 2, wisp.w, wisp.h);
    }
    ctx.globalAlpha = 1;
  };

  const drawSlashes = (now: number) => {
    if (!claw || slashes.length === 0) return;
    const glow = new Path2D();
    const body = new Path2D();
    const core = new Path2D();
    let alpha = 0;
    let coreAlpha = 0;
    for (const slash of slashes) {
      claw.strike.forEach((mark, k) => {
        const tau = (now - slash.start - k * SLASH_STAGGER_MS) / SLASH_SWEEP_MS;
        if (tau <= 0) return;
        const head = easeOutCubic(tau);
        const tail = smoothstep(0.5, 4.5, tau) * 0.92 * head;
        const a = 1 - smoothstep(1, 1 + SLASH_FADE_MS / SLASH_SWEEP_MS, tau);
        if (a <= 0 || head - tail < 0.02) return;
        tracePolygon(glow, clawOutline(mark, 3.4, tail, head));
        tracePolygon(body, clawOutline(mark, 1.5, tail, head));
        tracePolygon(core, clawOutline(mark, 0.55, tail, head));
        alpha = Math.max(alpha, a);
        coreAlpha = Math.max(coreAlpha, a * (1 - smoothstep(0.8, 2.8, tau)));
      });
    }
    if (alpha <= 0) return;
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = `rgba(170, 30, 24, ${0.24 * alpha})`;
    ctx.fill(glow);
    ctx.fillStyle = `rgba(232, 86, 60, ${0.62 * alpha})`;
    ctx.fill(body);
    ctx.fillStyle = `rgba(255, 246, 232, ${0.95 * coreAlpha})`;
    ctx.fill(core);
    ctx.globalCompositeOperation = 'source-over';
  };

  const drawSparks = () => {
    if (sparks.length === 0) return;
    const fresh = new Path2D();
    const old = new Path2D();
    for (const spark of sparks) {
      const path = spark.age / spark.life < 0.45 ? fresh : old;
      path.moveTo(spark.x - spark.vx * 1.6, spark.y - spark.vy * 1.6);
      path.lineTo(spark.x, spark.y);
    }
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255, 220, 186, 0.9)';
    ctx.stroke(fresh);
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = 'rgba(222, 74, 52, 0.75)';
    ctx.stroke(old);
    ctx.lineCap = 'butt';
    ctx.globalCompositeOperation = 'source-over';
  };

  /** The ball's inner light: cold moon-blue mist, burning red when the wolf shows. */
  const drawCrystalLight = (t: number, fade: number) => {
    if (!crystal) return;
    const { cx, cy, radius } = crystal.ball;
    const reveal = crystal.reveal;
    ctx.globalCompositeOperation = 'lighter';
    const r = radius * 1.9;
    ctx.globalAlpha = (0.13 + 0.04 * Math.sin(t * 1.3)) * (1 - reveal * 0.6) * fade;
    ctx.drawImage(seer, cx - r, cy - r, r * 2, r * 2);
    if (reveal > 0.01) {
      const rr = radius * (1.6 + reveal * 0.8);
      ctx.globalAlpha = 0.3 * reveal * fade;
      ctx.drawImage(cinnabar, cx - rr, cy - rr, rr * 2, rr * 2);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  };

  const drawCrystalEyes = (fade: number, tease: number) => {
    if (!crystal) return;
    const glare = Math.max(Math.pow(crystal.reveal, 1.5), tease) * fade;
    if (glare <= 0.01) return;
    const { radius } = crystal.ball;
    ctx.globalCompositeOperation = 'lighter';
    for (const eye of crystal.eyes) {
      const g = radius * 0.5;
      ctx.globalAlpha = 0.6 * glare;
      ctx.drawImage(cinnabar, eye.x - g, eye.y - g, g * 2, g * 2);
      const c = radius * 0.2;
      ctx.globalAlpha = glare;
      ctx.drawImage(ember, eye.x - c, eye.y - c, c * 2, c * 2);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  };

  /** The brush line itself: moonlit ink that thins, wavers and lets go. */
  const drawTrail = (dt: number, fade: number) => {
    for (let i = trail.length - 1; i >= 0; i--) {
      const p = trail[i];
      p.age += dt / 60;
      p.x += Math.sin(p.y * 0.03 + p.age * 4) * 0.16 * dt;
      p.y += (Math.cos(p.x * 0.026 + p.age * 3) * 0.14 - 0.08) * dt;
    }
    while (trail.length > 0 && trail[0].age > TRAIL_LIFE_S) trail.shift();
    if (trail.length < 3 || fade <= 0) return;
    ctx.globalCompositeOperation = 'lighter';
    const last = trail.length - 1;
    for (let i = 1; i <= last; i++) {
      const b = trail[i];
      if (b.first) continue;
      const a = trail[i - 1];
      const life = 1 - b.age / TRAIL_LIFE_S;
      const tip = Math.min(1, (last - i) / 5);
      const outline = strokeOutline([
        [a.x, a.y, a.w * (0.3 + 0.7 * tip) * (1 + a.age * 1.5)],
        [b.x, b.y, b.w * (0.3 + 0.7 * Math.min(1, (last - i) / 5)) * (1 + b.age * 1.5)],
      ]);
      const path = new Path2D();
      tracePolygon(path, outline);
      ctx.fillStyle = `rgba(222, 226, 230, ${0.3 * life * life * fade})`;
      ctx.fill(path);
    }
    ctx.globalCompositeOperation = 'source-over';
  };

  const render = (now: number, t: number, scatter: number, dt: number) => {
    let ox = 0;
    let oy = 0;
    const jolt = 1 - (now - shake.start) / SHAKE_MS;
    if (jolt > 0 && jolt <= 1) {
      ox = (Math.random() * 2 - 1) * shake.magnitude * jolt * jolt;
      oy = (Math.random() * 2 - 1) * shake.magnitude * jolt * jolt;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.setTransform(dpr, 0, 0, dpr, ox * dpr, oy * dpr);

    // Moonlight that follows the cursor.
    light.alpha += ((pointer.active ? 1 : 0) - light.alpha) * Math.min(1, 0.06 * dt);
    light.x += (pointer.x - light.x) * Math.min(1, 0.12 * dt);
    light.y += (pointer.y - light.y) * Math.min(1, 0.12 * dt);
    ctx.globalCompositeOperation = 'lighter';
    if (light.alpha > 0.01) {
      ctx.globalAlpha = 0.05 * light.alpha * (1 - scatter);
      ctx.drawImage(moonlight, light.x - 320, light.y - 320, 640, 640);
    }

    // Mist and cinnabar bleeding into water behind the cursor.
    for (let i = puffs.length - 1; i >= 0; i--) {
      const puff = puffs[i];
      puff.age += dt / 60;
      if (puff.age >= puff.life) { puffs.splice(i, 1); continue; }
      const p = puff.age / puff.life;
      const r = puff.r0 * (1 + p * 3.2);
      const drag = Math.pow(0.97, dt);
      puff.vx *= drag;
      puff.vy *= drag;
      puff.x += puff.vx * dt;
      puff.y += puff.vy * dt;
      ctx.globalAlpha = puff.alpha * smoothstep(0, 0.12, p) * Math.pow(1 - p, 1.6);
      if (puff.crimson) {
        ctx.drawImage(cinnabar, puff.x - r, puff.y - r, r * 2, r * 2);
        continue;
      }
      // A curl of mist, turning as it opens.
      const angle = puff.turn + puff.spin * p * 1.6;
      const cos = Math.cos(angle) * dpr;
      const sin = Math.sin(angle) * dpr;
      ctx.setTransform(cos, sin, -sin, cos, (puff.x + ox) * dpr, (puff.y + oy) * dpr);
      ctx.drawImage(curls[puff.curl], -r, -r, r * 2, r * 2);
      ctx.setTransform(dpr, 0, 0, dpr, ox * dpr, oy * dpr);
    }
    ctx.globalAlpha = 1;
    drawTrail(dt, 1 - scatter);
    if (!field || !layout) { ctx.globalCompositeOperation = 'source-over'; return; }
    ctx.globalCompositeOperation = 'lighter';

    const fade = 1 - smoothstep(0.1, 0.95, scatter);
    drawWisps(false, t, fade);
    ctx.globalCompositeOperation = 'source-over';
    if (fade <= 0) {
      drawSparks();
      return;
    }

    const breath = 0.84 + 0.16 * (0.5 + 0.5 * Math.sin((t / BREATH_SECONDS) * Math.PI * 2));
    const written = smoothstep(0.8, 2.6, t);
    // A glint of eyes in the ball now and then, with a blink, while nobody looks in.
    const cycle = (t - TEASE_START_S) % TEASE_CYCLE_S;
    const blink = cycle > 7.45 && cycle < 7.6 ? 0.15 : 1;
    // Never while the mist is up or the visitor is leaving: one thing at a time.
    const tease = t > TEASE_START_S && crystal && crystal.reveal < 0.05 && (night?.veil() ?? 0) < 0.05 && getExitStart() === null
      ? 0.55 * smoothstep(6.6, 7, cycle) * (1 - smoothstep(7.9, 8.5, cycle)) * blink
      : 0;

    // Ink bleeding into the paper around the strokes, once they are written.
    if (layout.glow) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.2 * breath * fade * written;
      ctx.drawImage(layout.glow, layout.left - layout.glowPad, layout.top - layout.glowPad, layout.glowWidth, layout.glowHeight);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }
    drawCrystalLight(t, fade * written);

    // Embers smouldering along the claw wounds.
    const smoulder = 0.75 + 0.25 * Math.sin(t * 1.7);
    if (claw && written > 0) {
      const wounds = new Path2D();
      for (const mark of claw.marks) tracePolygon(wounds, clawOutline(mark, 0.9));
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = `rgba(168, 36, 26, ${0.2 * smoulder * fade * written})`;
      ctx.fill(wounds);
      ctx.globalCompositeOperation = 'source-over';
    }

    // The wordmark itself, batched by look.
    const s = layout.lineScale;
    const letters = LETTER_INKS.map(() => new Path2D());
    const glint = new Path2D();
    const sweep = ((t - GLINT_START_S) % GLINT_CYCLE_S) / GLINT_SWEEP_S;
    const span = layout.right - layout.left;
    const glintX = t > GLINT_START_S && sweep < 1 && scatter === 0 ? layout.left + span * (sweep * 1.3 - 0.15) : -Infinity;
    const glintHalf = span * 0.045;
    const grain = new Path2D();
    const drift = new Path2D();
    const warm = new Path2D();
    const hot = new Path2D();
    const deep = new Path2D();
    const scar = new Path2D();
    const mistDim = new Path2D();
    const mistBright = new Path2D();
    const wolf = new Path2D();
    const eyes = new Path2D();
    for (let i = 0; i < field.count; i++) {
      const shown = particleAppearance(field, i, t);
      if (shown < 0.04) continue;
      const x = field.x[i];
      const y = field.y[i];
      const e = field.energy[i];
      const vx = field.vx[i];
      const vy = field.vy[i];
      const speed = Math.hypot(vx, vy);
      const kind = field.kind[i];
      // Streaks only for stirred ink and the exit; gathering ink stays as motes.
      if (kind !== INK_KIND.crystal && (e > 0.16 || (scatter > 0 && speed > 1.1))) {
        const len = Math.min(28, Math.max(1.2, speed * 1.8));
        const ux = speed > 0.01 ? vx / speed : 1;
        const uy = speed > 0.01 ? vy / speed : 0;
        const path = e > 0.5 ? (field.seed[i] % 1 < 0.42 ? deep : hot) : e > 0.16 ? warm : drift;
        path.moveTo(x - ux * len, y - uy * len);
        path.lineTo(x, y);
        continue;
      }
      const size = field.size[i];
      if (kind === INK_KIND.crystal && crystal) {
        const j = i - crystal.start;
        const vision = crystal.shown[j];
        const role = crystal.role[j];
        let path = crystal.band[j] > 0.7 ? mistBright : mistDim;
        if (vision > 0.55) path = role === ROLE_HEAD ? wolf : role === ROLE_EYE ? eyes : mistDim;
        const d = size * (vision > 0.55 ? 0.72 : 0.62);
        path.rect(x - d / 2, y - d / 2, d, d);
        continue;
      }
      if (kind === INK_KIND.scar) { scar.rect(x - size / 2, y - size / 2, size, size); continue; }
      const letter = shown < 0.6 || field.tone[i] === 1 ? grain
        : Math.abs(x + (y - layout.cy) * 0.5 - glintX) < glintHalf ? glint : letters[layout.inks[i]];
      letter.rect(x - size / 2, y - size / 2, size, size);
    }
    ctx.fillStyle = `rgba(196, 194, 188, ${0.5 * breath * fade})`;
    ctx.fill(grain);
    letters.forEach((path, n) => {
      ctx.fillStyle = `rgba(${LETTER_INKS[n]}, ${LETTER_ALPHA[n] * breath * fade})`;
      ctx.fill(path);
    });
    ctx.fillStyle = `rgba(255, 253, 246, ${fade})`;
    ctx.fill(glint);
    ctx.fillStyle = `rgba(206, 56, 42, ${(0.62 + 0.3 * smoulder) * fade})`;
    ctx.fill(scar);
    ctx.fillStyle = `rgba(140, 156, 204, ${0.34 * fade})`;
    ctx.fill(mistDim);
    ctx.fillStyle = `rgba(214, 224, 250, ${0.85 * fade})`;
    ctx.fill(mistBright);
    ctx.fillStyle = `rgba(204, 198, 190, ${0.94 * fade})`;
    ctx.fill(wolf);
    ctx.fillStyle = `rgba(255, 70, 48, ${fade})`;
    ctx.fill(eyes);
    ctx.lineWidth = 1.2 * s;
    ctx.strokeStyle = `rgba(226, 220, 207, ${0.55 * fade})`;
    ctx.stroke(drift);
    ctx.lineWidth = 1.5 * s;
    ctx.strokeStyle = `rgba(232, 186, 156, ${0.8 * fade})`;
    ctx.stroke(warm);
    ctx.lineWidth = 1.7 * s;
    ctx.strokeStyle = `rgba(132, 30, 27, ${0.92 * fade})`;
    ctx.stroke(deep);
    ctx.strokeStyle = `rgba(218, 78, 58, ${0.9 * fade})`;
    ctx.stroke(hot);

    drawCrystalEyes(fade * written, tease);
    drawSlashes(now);
    drawSparks();
    ctx.globalCompositeOperation = 'lighter';
    drawWisps(true, t, fade);
    ctx.globalCompositeOperation = 'source-over';
  };

  const frame = (now: number) => {
    if (disposed) return;
    raf = window.requestAnimationFrame(frame);
    const dt = Math.min(2.5, (now - last) / (1000 / 60));
    last = now;
    const t = (now - start) / 1000;
    const exitStart = getExitStart();

    parallax.shownX += (parallax.x - parallax.shownX) * Math.min(1, 0.05 * dt);
    parallax.shownY += (parallax.y - parallax.shownY) * Math.min(1, 0.05 * dt);
    const px = parallax.shownX.toFixed(3);
    const py = parallax.shownY.toFixed(3);
    if (px !== parallax.writtenX || py !== parallax.writtenY) {
      parallax.writtenX = px;
      parallax.writtenY = py;
      root.style.setProperty('--intro-px', px);
      root.style.setProperty('--intro-py', py);
    }
    night?.frame({ now, dt, pointer, px: parallax.shownX, py: parallax.shownY, vision: crystal?.reveal ?? 0, exitStart });
    if (!field || !layout) {
      render(now, t, 0, dt);
      return;
    }

    const scatter = exitStart === null ? 0 : Math.min(1, (now - exitStart) / INTRO_EXIT_MS);
    if (exitStart !== null && !exitBurst) {
      exitBurst = true;
      for (let i = 0; i < 26; i++) {
        const angle = (i / 26) * Math.PI * 2;
        spawnPuff(
          layout.cx + Math.cos(angle) * (layout.right - layout.left) * 0.3,
          layout.cy + Math.sin(angle) * 30,
          Math.cos(angle) * 14, Math.sin(angle) * 6, 1.8, i % 5 === 0,
        );
      }
    }

    pointer.vx *= Math.pow(0.85, dt);
    pointer.vy *= Math.pow(0.85, dt);
    const sinceMove = now - pointer.lastMove;
    updateCrystal(now, t, dt);
    updateSlashes(now);
    updateSparks(dt);
    updateWisps(dt);

    let input: FieldPointer | null = null;
    if (pointer.active && sinceMove < IDLE_MS) {
      input = {
        x: pointer.x, y: pointer.y, vx: pointer.vx, vy: pointer.vy,
        // A resting cursor lets the ink half close back over it; gazing into
        // the ball calms the hand.
        strength: (0.35 + 0.65 * (1 - smoothstep(600, 1800, sinceMove))) * (1 - 0.8 * (crystal?.reveal ?? 0)),
      };
    } else if (scatter === 0) {
      input = breeze(t);
    }

    stepInkField(field, {
      time: t, dt, pointer: input, radius: layout.radius, scatter,
      centerX: layout.cx, centerY: layout.cy,
    });
    render(now, t, scatter, dt);
  };

  /** The real letterforms came late: the ink flows from the stand-in letters into them. */
  const rewrite = () => {
    if (disposed || getExitStart() !== null || !field) return;
    const old = field;
    if (build(true, true) && field) carryInk(old, field);
  };

  let fontArrived = false;
  const font = loadWordmarkFont().then(real => { fontArrived = true; return real; });
  void Promise.race([font, new Promise(resolve => window.setTimeout(resolve, FONT_PATIENCE_MS))]).then(() => {
    if (disposed) return;
    if (!build(false)) return;
    start = performance.now();
    onReady();
    if (!fontArrived) void font.then(real => { if (real) rewrite(); });
  });
  // The night does not wait for the font: the landscape is alive from the start.
  fit();
  last = performance.now();
  raf = window.requestAnimationFrame(frame);

  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerdown', onPointerDown, { passive: true });
  window.addEventListener('pointerup', onPointerEnd, { passive: true });
  window.addEventListener('pointercancel', onPointerEnd, { passive: true });
  document.addEventListener('mouseout', onLeaveWindow);
  window.addEventListener('resize', onResize, { passive: true });

  return () => {
    disposed = true;
    window.cancelAnimationFrame(raf);
    window.clearTimeout(resizeTimer);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerdown', onPointerDown);
    window.removeEventListener('pointerup', onPointerEnd);
    window.removeEventListener('pointercancel', onPointerEnd);
    document.removeEventListener('mouseout', onLeaveWindow);
    window.removeEventListener('resize', onResize);
  };
};
