/**
 * Everything in the intro's landscape that is alive: the lamps in the windows
 * and their light on the lake, the mountain's breath,
 * the empty boat, rings on the water. What happens when is decided by
 * nightWatch.ts, where things are by nightPlan.ts; this file only draws.
 *
 * The ink engine drives it from its own frame loop. Without motion, `still()`
 * paints the lamplit village once.
 */
import { clamp, mix, smoothstep } from './inkNoise';
import { paintMistCurl } from './inkLandscape';
import { planNight, type Lamp, type NightPlan } from './nightPlan';
import { createNightWatch, stepNightWatch, strikeLamp, type NightWatch } from './nightWatch';

/** Parallax of the layers the live marks sit on, px at full deflection. Matches intro.css. */
export const PARALLAX = { mountain: [14, 4], village: [24, 7] } as const;

export interface NightFrame {
  now: number;
  /** 1 = one 60 fps frame. */
  dt: number;
  pointer: { x: number; y: number; active: boolean; lastMove: number };
  /** Smoothed pointer deflection, -1..1. */
  px: number;
  py: number;
  /** 0..1: the wolf in the crystal ball. */
  vision: number;
  exitStart: number | null;
}

export interface NightScene {
  /** The landscape has been painted for the current window: recomposes to match it, and finds the moon. */
  place(): void;
  /** The landscape is up: the night begins. */
  begin(now: number): void;
  frame(frame: NightFrame): void;
  /** The claws in the W came down. */
  strike(now: number): void;
  /** The pointer moved: rings on the lake, a draught through the lamps. */
  stir(x: number, y: number, speed: number, now: number): void;
  /** The visitor is at the door. */
  welcome(near: boolean): void;
  /** A finger came down: on the moon, it holds the mist up a moment. */
  tap(x: number, y: number, now: number): void;
  /** How far the moon has gone in and the mist has risen, 0..1. */
  veil(): number;
  /** One lamplit picture, for when nothing may move. */
  still(): void;
}

interface Ring { x: number; y: number; age: number; size: number }
interface Smoke { x: number; y: number; age: number; turn: number }

const AMBER = '255, 186, 104';
const CINNABAR = '214, 62, 42';
const MAX_RINGS = 12;
const BREATH_S = 5.6;
/** How long a tap on the moon counts as gazing at it, ms. */
const TAP_HOLD_MS = 2800;

const glowSprite = (rgb: string): HTMLCanvasElement => {
  const sprite = document.createElement('canvas');
  sprite.width = 96;
  sprite.height = 96;
  const g = sprite.getContext('2d');
  if (g) {
    const gradient = g.createRadialGradient(48, 48, 0, 48, 48, 48);
    gradient.addColorStop(0, `rgba(${rgb}, 0.9)`);
    gradient.addColorStop(0.16, `rgba(${rgb}, 0.42)`);
    gradient.addColorStop(0.45, `rgba(${rgb}, 0.12)`);
    gradient.addColorStop(1, `rgba(${rgb}, 0)`);
    g.fillStyle = gradient;
    g.fillRect(0, 0, 96, 96);
  }
  return sprite;
};

/** A curl of mist as a canvas, ready to be drawn at any size and angle. */
export const mistCurl = (seed: number, size = 128): HTMLCanvasElement => {
  const sprite = document.createElement('canvas');
  sprite.width = size;
  sprite.height = size;
  sprite.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(paintMistCurl(size, seed)), size, size), 0, 0);
  return sprite;
};

export const createNightScene = (canvas: HTMLCanvasElement, root: HTMLElement, moonElement: HTMLElement): NightScene | null => {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const amber = glowSprite(AMBER);
  const cinnabar = glowSprite(CINNABAR);
  const curl = mistCurl(5);

  let plan: NightPlan = planNight(window.innerWidth, window.innerHeight);
  let watch: NightWatch = createNightWatch(plan.lamps.length);
  let top = 0;
  let dpr = 1;
  let start = -1;
  let draught = 0;
  let flare = 0;
  let nearDoor = false;
  let moon = { x: 0, y: 0, r: 0 };
  /** 0..1: how far the moon has gone behind cloud. */
  let dim = 0;
  let gazeUntil = 0;
  let written = '';
  let lastRing = { x: 0, y: 0, at: 0 };
  /** How far parallax has moved the village and the lake, px. */
  let shift = { x: 0, y: 0 };
  const rings: Ring[] = [];
  const smokes: Smoke[] = [];

  const place = () => {
    plan = planNight(window.innerWidth, window.innerHeight);
    if (watch.lamps.length !== plan.lamps.length) watch = createNightWatch(plan.lamps.length);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    top = Math.max(0, Math.floor(plan.head.y - plan.unit * 0.7));
    const height = plan.height - top;
    canvas.width = Math.round(plan.width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.top = `${top}px`;
    canvas.style.width = `${plan.width}px`;
    canvas.style.height = `${height}px`;
    const box = moonElement.getBoundingClientRect();
    moon = { x: box.left + box.width / 2, y: box.top + box.height / 2, r: box.width / 2 };
  };

  const onMoon = (x: number, y: number) => Math.hypot(x - moon.x, y - moon.y) < moon.r * 1.35;

  const flicker = (i: number, t: number) =>
    0.9 + 0.06 * Math.sin(t * 7.3 + i * 2.1) + 0.04 * Math.sin(t * 13.7 + i * 5.3) - draught * (0.35 + 0.3 * Math.sin(t * 31 + i * 1.7));

  const drawLamp = (lamp: Lamp, i: number, t: number) => {
    const level = clamp(watch.lamps[i].level * flicker(i, t), 0, 1.2);
    if (level <= 0.02) return;
    const red = i === watch.wolfLamp ? watch.suspicion : 0;
    const strength = [1, 0.86, 0.7][lamp.depth] * level * (1 + flare * 0.3);
    const { x, y, width: w, height: h } = lamp;

    // The paper of the window, lit from behind, and its lattice.
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = Math.min(1, strength * 1.05);
    ctx.fillStyle = `rgb(${mix(255, 236, red)}, ${mix(198, 62, red)}, ${mix(122, 44, red)})`;
    ctx.fillRect(x - w / 2, y - h / 2, w, h);
    ctx.fillStyle = 'rgba(28, 16, 8, 0.62)';
    const bar = Math.max(0.6, w * 0.075);
    for (const k of [-0.17, 0.17]) ctx.fillRect(x + k * w - bar / 2, y - h / 2, bar, h);
    ctx.fillRect(x - w / 2, y - bar / 2, w, bar);

    // Its glow in the mist, and on the ground before the wall.
    ctx.globalCompositeOperation = 'lighter';
    const halo = (red > 0.5 ? 4.6 : 3.5) * h * (1 + flare * 0.35);
    if (red < 1) {
      ctx.globalAlpha = 0.5 * strength * (1 - red);
      ctx.drawImage(amber, x - halo, y - halo, halo * 2, halo * 2);
    }
    if (red > 0) {
      ctx.globalAlpha = 0.8 * strength * red;
      ctx.drawImage(cinnabar, x - halo, y - halo, halo * 2, halo * 2);
    }
    ctx.globalAlpha = 0.16 * strength;
    ctx.drawImage(red > 0.5 ? cinnabar : amber, x - w * 1.7, y + h * 0.5, w * 3.4, h * 1.1);
  };

  /** Light standing in the lake: a column of flat strokes, broken by the ripple. */
  const drawColumn = (x: number, from: number, length: number, width: number, alpha: number, rgb: string, t: number, seed: number) => {
    const steps = Math.max(6, Math.round(length / 3.6));
    ctx.fillStyle = `rgb(${rgb})`;
    for (let s = 0; s < steps; s++) {
      const q = (s + 0.5) / steps;
      const sway = Math.sin(t * 1.25 + s * 0.9 + seed) * (0.6 + q * 3.4) + Math.sin(t * 2.3 + s * 2.3 + seed * 3) * q * 2;
      const wide = width * (0.55 + q * 0.85) * (0.62 + 0.38 * Math.sin(t * 1.7 + s * 1.9 + seed * 2));
      ctx.globalAlpha = Math.max(0, alpha * Math.pow(1 - q, 1.25) * (0.66 + 0.34 * Math.sin(t * 2.1 + s * 3.1 + seed)));
      ctx.fillRect(x + sway - wide / 2, from + q * length, wide, Math.max(0.9, (length / steps) * 0.5));
    }
  };

  const drawLake = (t: number, dt: number) => {
    const deep = plan.height - plan.waterline;
    ctx.globalCompositeOperation = 'lighter';
    plan.lamps.forEach((lamp, i) => {
      const level = watch.lamps[i].level * flicker(i, t);
      if (level <= 0.02 || lamp.depth === 2) return;
      const red = i === watch.wolfLamp ? watch.suspicion : 0;
      const drop = (plan.waterline - lamp.y) * 0.32;
      drawColumn(lamp.x, plan.waterline + 3 + drop, deep * (lamp.depth === 0 ? 0.66 : 0.46), lamp.width * 1.2,
        (lamp.depth === 0 ? 0.62 : 0.4) * level * (1 + flare * 0.3), red > 0.5 ? CINNABAR : AMBER, t, i * 1.7);
    });
    // The moon's path, right under it.
    const moonX = clamp(moon.x, plan.unit * 0.2, plan.width - plan.unit * 0.1);
    drawColumn(moonX, plan.waterline + 6, deep * 0.86, plan.unit * 0.12, 0.42 * (1 - 0.8 * dim), '226, 224, 214', t, 11);

    // Rings where the pointer touched the water.
    ctx.strokeStyle = 'rgb(206, 214, 224)';
    for (let i = rings.length - 1; i >= 0; i--) {
      const ring = rings[i];
      ring.age += dt / 60;
      const p = ring.age / 2.2;
      if (p >= 1) { rings.splice(i, 1); continue; }
      ctx.lineWidth = 1.1 * (1 - p) + 0.3;
      for (const lag of [0, 0.22]) {
        const q = p - lag;
        if (q <= 0) continue;
        const r = ring.size * (0.15 + 1.5 * Math.sqrt(q));
        ctx.globalAlpha = 0.34 * (1 - p) * (lag ? 0.5 : 1);
        ctx.beginPath();
        ctx.ellipse(ring.x, ring.y, r, r * 0.2, 0, 0.35, Math.PI * 1.1);
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(ring.x, ring.y, r, r * 0.2, 0, Math.PI * 1.25, Math.PI * 1.95);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  };

  /** 野渡无人舟自横: a small covered boat with nobody in it, and its lantern. */
  const drawBoat = (t: number) => {
    const { x, y, size: s } = plan.boat;
    const bob = Math.sin(t * 0.8) * 1.1;
    ctx.save();
    ctx.translate(x + Math.sin(t * 0.23) * 5, y + bob);
    ctx.rotate(Math.sin(t * 0.62 + 1) * 0.016);
    // Its shadow in the water.
    ctx.fillStyle = 'rgba(3, 4, 6, 0.5)';
    ctx.beginPath();
    ctx.ellipse(0, s * 0.16, s * 0.92, s * 0.1, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgb(8, 9, 12)';
    ctx.beginPath();
    ctx.moveTo(-s, -s * 0.13);
    ctx.quadraticCurveTo(-s * 0.55, s * 0.15, 0, s * 0.15);
    ctx.quadraticCurveTo(s * 0.6, s * 0.15, s * 1.08, -s * 0.2);
    ctx.quadraticCurveTo(s * 0.5, s * 0.02, 0, s * 0.02);
    ctx.quadraticCurveTo(-s * 0.5, s * 0.02, -s, -s * 0.13);
    ctx.fill();
    // Moonlight along the gunwale.
    ctx.strokeStyle = 'rgba(150, 162, 176, 0.5)';
    ctx.lineWidth = Math.max(0.7, s * 0.016);
    ctx.beginPath();
    ctx.moveTo(-s, -s * 0.13);
    ctx.quadraticCurveTo(-s * 0.5, s * 0.02, 0, s * 0.02);
    ctx.quadraticCurveTo(s * 0.5, s * 0.02, s * 1.08, -s * 0.2);
    ctx.stroke();
    // The woven awning: a low barrel of matting over its hoops.
    const mat = ctx.createLinearGradient(0, -s * 0.3, 0, s * 0.03);
    mat.addColorStop(0, 'rgb(58, 66, 76)');
    mat.addColorStop(0.4, 'rgb(27, 32, 39)');
    mat.addColorStop(1, 'rgb(10, 12, 15)');
    ctx.fillStyle = mat;
    ctx.beginPath();
    ctx.moveTo(-s * 0.52, s * 0.03);
    ctx.bezierCurveTo(-s * 0.5, -s * 0.3, -s * 0.36, -s * 0.31, -s * 0.08, -s * 0.31);
    ctx.bezierCurveTo(s * 0.2, -s * 0.31, s * 0.34, -s * 0.3, s * 0.36, s * 0.03);
    ctx.fill();
    ctx.strokeStyle = 'rgba(5, 6, 8, 0.7)';
    ctx.beginPath();
    for (const hoop of [-0.3, -0.08, 0.14]) {
      ctx.moveTo(s * hoop, -s * 0.3);
      ctx.lineTo(s * hoop, s * 0.02);
    }
    ctx.stroke();
    // The lantern on its pole.
    ctx.strokeStyle = 'rgb(8, 9, 12)';
    ctx.lineWidth = Math.max(0.8, s * 0.026);
    ctx.beginPath();
    ctx.moveTo(s * 0.74, -s * 0.06);
    ctx.quadraticCurveTo(s * 0.76, -s * 0.5, s * 0.92, -s * 0.52);
    ctx.stroke();
    const glow = 0.92 + 0.08 * Math.sin(t * 5.1);
    ctx.fillStyle = `rgba(255, 196, 118, ${glow})`;
    ctx.beginPath();
    ctx.ellipse(s * 0.92, -s * 0.41, s * 0.058, s * 0.082, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.6 * glow;
    ctx.drawImage(amber, s * 0.92 - s * 0.5, -s * 0.41 - s * 0.5, s, s);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.restore();
    ctx.globalCompositeOperation = 'lighter';
    drawColumn(x + s * 0.92, y + s * 0.24, (plan.height - y) * 0.55, s * 0.12, 0.34 * glow, AMBER, t, 23);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  };

  /** Asleep, the mountain breathes: mist swells from its foot and thins over the village. It holds its breath under the rising sea. */
  const drawBreath = (t: number) => {
    const { nose, unit } = plan;
    ctx.globalCompositeOperation = 'lighter';
    for (let n = 0; n < 2; n++) {
      const p = ((t / BREATH_S + n * 0.5) % 1);
      const size = unit * (0.3 + p * 1.15);
      ctx.save();
      ctx.translate(nose.x - unit * (0.1 + p * 0.95), nose.y - unit * (0.04 + p * 0.1));
      ctx.scale(1, 0.4);
      ctx.rotate(n * 2.4 - p * 0.9);
      ctx.globalAlpha = 0.17 * (1 - dim) * Math.pow(Math.sin(Math.PI * Math.pow(p, 0.7)), 1.3);
      ctx.drawImage(curl, -size, -size, size * 2, size * 2);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  };

  const drawSmoke = (dt: number) => {
    for (let i = smokes.length - 1; i >= 0; i--) {
      const smoke = smokes[i];
      smoke.age += dt / 60;
      const p = smoke.age / 2.4;
      if (p >= 1) { smokes.splice(i, 1); continue; }
      const size = 5 + p * 17;
      ctx.save();
      ctx.translate(smoke.x + Math.sin(p * 5 + smoke.turn) * 4, smoke.y - p * 46);
      ctx.rotate(smoke.turn + p * 1.4);
      ctx.globalAlpha = 0.42 * smoothstep(0, 0.12, p) * (1 - p) * (1 - p);
      ctx.drawImage(curl, -size, -size, size * 2, size * 2);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  };

  const paint = (t: number, dt: number, px: number, py: number) => {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, plan.width, plan.height - top);
    ctx.setTransform(dpr, 0, 0, dpr, 0, -top * dpr);
    if (start >= 0) drawBreath(t);
    ctx.translate(-px * PARALLAX.village[0], -py * PARALLAX.village[1]);
    drawLake(t, dt);
    plan.lamps.forEach((lamp, i) => drawLamp(lamp, i, t));
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    drawSmoke(dt);
    drawBoat(t);
  };

  place();

  return {
    place,
    begin: now => { if (start < 0) start = now; },
    strike: now => {
      if (start < 0) return;
      draught = 1;
      strikeLamp(watch, (now - start) / 1000);
    },
    stir: (x, y, speed, now) => {
      if (start < 0) return;
      if (y > plan.waterline + 4 && now - lastRing.at > 90 && Math.hypot(x - lastRing.x, y - lastRing.y) > 26) {
        lastRing = { x, y, at: now };
        if (rings.length >= MAX_RINGS) rings.shift();
        rings.push({ x: x + shift.x, y: y + shift.y, age: 0, size: 10 + Math.min(26, speed) * 0.9 + (y - plan.waterline) * 0.16 });
      } else if (speed > 7 && y > plan.waterline - 110 && y < plan.waterline) {
        draught = Math.max(draught, Math.min(0.55, speed * 0.022));
      }
    },
    welcome: near => { nearDoor = near; },
    tap: (x, y, now) => { if (onMoon(x, y)) gazeUntil = now + TAP_HOLD_MS; },
    veil: () => watch.veil,
    still: () => {
      place();
      start = -1;
      written = '';
      watch = createNightWatch(plan.lamps.length);
      for (const lamp of watch.lamps) lamp.level = 1;
      dim = 0;
      root.style.setProperty('--intro-dim', '0');
      root.style.setProperty('--intro-rise', '0');
      paint(1.2, 0, 0, 0);
    },
    frame: ({ now, dt, pointer, px, py, vision, exitStart }) => {
      if (start < 0) return;
      const time = (now - start) / 1000;
      shift = { x: px * PARALLAX.village[0], y: py * PARALLAX.village[1] };
      const gaze = exitStart === null && ((pointer.active && onMoon(pointer.x, pointer.y)) || now < gazeUntil);
      stepNightWatch(watch, {
        time, dt: dt / 60, gaze, vision, welcome: nearDoor,
        still: Math.max(0, (now - Math.max(pointer.lastMove, start)) / 1000),
        leaving: exitStart === null ? null : (now - exitStart) / 1000,
      });
      draught *= Math.pow(0.94, dt);
      flare += ((nearDoor ? 1 : 0) - flare) * Math.min(1, 0.07 * dt);
      // The moon goes in first, then the mist climbs; clearing, the mist sinks first.
      dim = smoothstep(0, 0.6, watch.veil);
      watch.lamps.forEach((lamp, i) => {
        if (lamp.snuffed) smokes.push({ x: plan.lamps[i].x, y: plan.lamps[i].y, age: 0, turn: i * 1.9 });
      });
      paint(time, dt, px, py);

      const vars = `${dim.toFixed(3)} ${smoothstep(0.08, 1, watch.veil).toFixed(3)}`;
      if (vars !== written) {
        written = vars;
        const [moonDim, rise] = vars.split(' ');
        root.style.setProperty('--intro-dim', moonDim);
        root.style.setProperty('--intro-rise', rise);
      }
      const state = watch.veil > 0.5 ? 'veiled' : 'clear';
      if (canvas.dataset.night !== state) canvas.dataset.night = state;
    },
  };
};
