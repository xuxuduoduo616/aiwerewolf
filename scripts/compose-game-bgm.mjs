#!/usr/bin/env node
/**
 * In-match soundtrack: four periodic loops for GameBgmEngine.
 *
 * - night: the night watch. A xun alone over a low pedal, crickets, the watchman's clapper far
 *   off, a music-box lullaby that winds down while the crickets fall silent, and a struck low
 *   chord when the wolves move.
 * - night-clock: the night's second piece. A woodblock clock on every beat over an endlessly
 *   rising Shepard tone, drums, guzheng tremolo and an urgent piano line that climbs to a
 *   Neapolitan cadence. The engine alternates it with `night` in a shuffled order.
 * - day: piano. A heartbeat, an ostinato under a rising line, a held breath and a struck chord
 *   into silence, with xiao and guzheng accents.
 * - vote: drums from the first beat, an eighth-note bass, a guzheng riff on the night's motif,
 *   a held breath, the riff in piano octaves over sixteenth-note shakers, and a tom fill.
 *
 * Every sound is synthesized here and the output is deterministic. All voices and both reverbs
 * run on a circular timeline, so each body loops seamlessly. The loop lengths must match
 * GAME_BGM_TRACKS in src/services/gameBgmEngine.ts; scripts/build-bgm-media.py encodes the MP3s.
 *
 * Usage: node scripts/compose-game-bgm.mjs <out-dir>
 *   BGM_ONLY=<id>      render one track: night, night-clock, day or vote
 *   BGM_METER=1        print each stem's loudness while it plays
 *   BGM_NOTES=<dir>    also write every pitched event as JSON, for harmony checks
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const SAMPLE_RATE = 44100;
export const LOOP_PAD_SEC = 0.5;

const SR = SAMPLE_RATE;
const TAU = Math.PI * 2;
const hz = midi => 440 * 2 ** ((midi - 69) / 12);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const ease = x => {
  const u = clamp(x, 0, 1);
  return u * u * (3 - 2 * u);
};

const createRng = seed => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

// ─── Notation ───────────────────────────────────────────────────────────────

const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** 'C4' = 60, 'Bb1', 'C#5'. Numbers pass through. */
export const note = name => {
  if (typeof name === 'number') return name;
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name);
  if (!m) throw new Error(`Bad note name: ${name}`);
  return 12 * (Number(m[3]) + 1) + STEP[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
};

/** 'A4/1.5 C5/.5 r/1 A4/2' from `start` (in beats) → [{ beat, midi, beats }]. */
const line = (start, text) => {
  const out = [];
  let at = start;
  for (const token of text.trim().split(/\s+/)) {
    const [name, len] = token.split('/');
    const beats = Number(len);
    if (name !== 'r') out.push({ beat: at, midi: note(name), beats });
    at += beats;
  }
  return out;
};

/** A gentle dynamic arc over a phrase: it peaks past the middle, short pickups stay light. */
const shape = (notes, base, lift = 0.12) => {
  const first = notes[0].beat;
  const span = Math.max(1, notes.at(-1).beat - first);
  return notes.map(n => {
    const pos = (n.beat - first) / span;
    const arc = Math.sin(Math.PI * clamp(pos * 0.85 + 0.08, 0, 1));
    const weight = n.beats >= 2 ? 0.04 : n.beats <= 0.5 ? -0.05 : 0;
    return { ...n, vel: base + lift * arc + weight };
  });
};

/** Piecewise-linear curve through [time, value] points, wrapping at `period`. */
const curve = (points, period) => t => {
  const x = ((t % period) + period) % period;
  for (let i = 0; i < points.length - 1; i += 1) {
    const [t0, v0] = points[i];
    const [t1, v1] = points[i + 1];
    if (x >= t0 && x <= t1) return v0 + (v1 - v0) * ease((x - t0) / Math.max(1e-9, t1 - t0));
  }
  return points.at(-1)[1];
};

// ─── DSP ────────────────────────────────────────────────────────────────────

/** RBJ biquad. */
class Biquad {
  constructor(type, freq, q = 0.707, gainDb = 0) {
    this.x1 = this.x2 = this.y1 = this.y2 = 0;
    this.set(type, freq, q, gainDb);
  }

  set(type, freq, q = 0.707, gainDb = 0) {
    const w = TAU * clamp(freq, 5, SR * 0.45) / SR;
    const c = Math.cos(w);
    const s = Math.sin(w);
    const alpha = s / (2 * q);
    const A = 10 ** (gainDb / 40);
    let b0, b1, b2, a0, a1, a2;
    if (type === 'lp') {
      b0 = b2 = (1 - c) / 2; b1 = 1 - c; a0 = 1 + alpha; a1 = -2 * c; a2 = 1 - alpha;
    } else if (type === 'hp') {
      b0 = b2 = (1 + c) / 2; b1 = -(1 + c); a0 = 1 + alpha; a1 = -2 * c; a2 = 1 - alpha;
    } else if (type === 'bp') {
      b0 = alpha; b1 = 0; b2 = -alpha; a0 = 1 + alpha; a1 = -2 * c; a2 = 1 - alpha;
    } else if (type === 'peak') {
      b0 = 1 + alpha * A; b1 = -2 * c; b2 = 1 - alpha * A;
      a0 = 1 + alpha / A; a1 = -2 * c; a2 = 1 - alpha / A;
    } else {
      const r = 2 * Math.sqrt(A) * alpha;
      b0 = A * ((A + 1) + (A - 1) * c + r);
      b1 = -2 * A * ((A - 1) + (A + 1) * c);
      b2 = A * ((A + 1) + (A - 1) * c - r);
      a0 = (A + 1) - (A - 1) * c + r;
      a1 = 2 * ((A - 1) - (A + 1) * c);
      a2 = (A + 1) - (A - 1) * c - r;
    }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
  }

  run(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

/** ITU-R BS.1770 gated loudness. */
export const integratedLoudness = channels => {
  const hop = Math.round(SR * 0.1);
  const n = channels[0].length;
  const hops = new Float64Array(Math.floor(n / hop));
  for (const ch of channels) {
    const shelf = new Biquad('hs', 1681.97, 0.7072, 4);
    const high = new Biquad('hp', 38.135, 0.5003);
    for (let i = 0; i < hops.length * hop; i += 1) {
      const y = high.run(shelf.run(ch[i]));
      hops[Math.floor(i / hop)] += y * y / hop;
    }
  }
  const blocks = [];
  for (let i = 0; i + 4 <= hops.length; i += 1) blocks.push((hops[i] + hops[i + 1] + hops[i + 2] + hops[i + 3]) / 4);
  const lufs = p => -0.691 + 10 * Math.log10(p + 1e-20);
  const mean = list => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length);
  const audible = blocks.filter(p => lufs(p) > -70);
  const gate = lufs(mean(audible)) - 10;
  return lufs(mean(audible.filter(p => lufs(p) > gate)));
};

/**
 * Stereo circular timeline: a dry bus plus two reverb sends, "near" (a room) and "far" (the
 * village at night), so a sound can be placed at a distance as well as left or right.
 */
class Timeline {
  constructor(seconds, seed) {
    this.seconds = seconds;
    this.n = Math.round(seconds * SR);
    const bus = () => [new Float64Array(this.n), new Float64Array(this.n)];
    this.dry = bus();
    this.near = bus();
    this.far = bus();
    this.rng = createRng(seed);
    this.notes = [];
    this.hop = Math.round(SR * 0.1);
    this.meter = new Map();
  }

  noise() { return this.rng() * 2 - 1; }

  /** Snap a frequency so that a whole number of cycles fits the loop. */
  snap(freq) { return Math.max(1, Math.round(freq * this.seconds)) / this.seconds; }

  log(inst, t, dur, midi) { this.notes.push({ inst, t, dur, midi }); }

  /** Mix a mono buffer at `t` (seconds), wrapping past the loop end. Constant-power pan. */
  mix(buf, t, { gain = 1, pan = 0, dry = 1, near = 0.2, far = 0, stem = 'misc' } = {}) {
    const angle = (clamp(pan, -1, 1) + 1) * Math.PI / 4;
    const gl = Math.cos(angle) * gain;
    const gr = Math.sin(angle) * gain;
    let k = ((Math.round(t * SR) % this.n) + this.n) % this.n;
    // K-weighted energy per 100 ms block, so that stems can be balanced by measurement.
    let blocks = this.meter.get(stem);
    if (!blocks) {
      blocks = new Float64Array(Math.ceil(this.n / this.hop));
      this.meter.set(stem, blocks);
    }
    const shelf = new Biquad('hs', 1681.97, 0.7072, 4);
    const high = new Biquad('hp', 38.135, 0.5003);
    const [dl, dr] = this.dry;
    const [nl, nr] = this.near;
    const [fl, fr] = this.far;
    const level = gain * Math.max(dry, near, far);
    for (let i = 0; i < buf.length; i += 1) {
      const x = buf[i];
      const w = high.run(shelf.run(x)) * level;
      blocks[(k / this.hop) | 0] += w * w;
      const l = x * gl;
      const r = x * gr;
      dl[k] += l * dry; dr[k] += r * dry;
      nl[k] += l * near; nr[k] += r * near;
      fl[k] += l * far; fr[k] += r * far;
      k += 1;
      if (k === this.n) k = 0;
    }
  }

  /** Loudness of each stem over the blocks where it actually sounds. */
  meterReport() {
    const lufs = p => -0.691 + 10 * Math.log10(p + 1e-20);
    return [...this.meter].map(([stem, blocks]) => {
      const peak = Math.max(...blocks);
      const active = [...blocks].filter(p => p > peak * 1e-3);
      const mean = active.reduce((a, b) => a + b, 0) / Math.max(1, active.length) / this.hop;
      return { stem, lufs: lufs(mean), share: active.length / blocks.length };
    }).sort((a, b) => b.lufs - a.lufs);
  }

  // ─── Instruments ──────────────────────────────────────────────────────────

  /** Endless pedal: beating partials, each breathing at its own slow rate. `env(t)` shapes it. */
  drone({ midi, gain, partials = [1, 0.55, 0.34, 0.2, 0.12, 0.07], beatHz = 0.1, env = null, near = 0.1, far = 0.15, stem = 'bed' }) {
    const f0 = hz(note(midi));
    partials.forEach((amp, i) => {
      for (const side of [-1, 1]) {
        const f = this.snap(f0 * (i + 1) + side * beatHz * (1 + i * 0.6));
        const lfo = this.snap(0.03 + this.rng() * 0.07);
        const phase = this.rng() * TAU;
        const lfoPhase = this.rng() * TAU;
        const out = new Float64Array(this.n);
        for (let k = 0; k < this.n; k += 1) {
          const s = k / SR;
          out[k] = Math.sin(TAU * f * s + phase) * (0.68 + 0.32 * Math.sin(TAU * lfo * s + lfoPhase)) * (env ? env(s) : 1);
        }
        this.mix(out, 0, { gain: gain * amp * 0.5, pan: side * 0.12 * i, near, far, stem });
      }
    });
    this.log('drone', 0, this.seconds, note(midi));
  }

  /** Air moving through the lanes. The noise overlaps itself by a second so it loops cleanly. */
  wind({ gain, low = 190, high = 430, stem = 'air' }) {
    const turn = this.snap(0.045);
    const breath = this.snap(0.08);
    for (const pan of [-0.7, 0.7]) {
      const bp = new Biquad('bp', low, 1.4);
      const offset = pan > 0 ? 1.9 : 0;
      const out = new Float64Array(this.n + SR);
      for (let k = 0; k < out.length; k += 1) {
        const s = k / SR;
        if (k % 64 === 0) bp.set('bp', low + (high - low) * (0.5 + 0.5 * Math.sin(TAU * turn * s + offset)), 1.4);
        const edge = Math.min(1, s, this.seconds + 1 - s);
        out[k] = bp.run(this.noise()) * Math.sin(edge * Math.PI / 2) * (0.6 + 0.4 * Math.sin(TAU * breath * s + offset));
      }
      this.mix(out, 0, { gain, pan, near: 0.2, far: 0.2, stem });
    }
  }

  /** Field crickets: 3-4 syllable chirps on a 4-5 kHz carrier. `env(t)` silences them. */
  crickets({ gain, voices = 4, env = () => 1, stem = 'crickets' }) {
    for (let v = 0; v < voices; v += 1) {
      const fc = this.snap(4250 + this.rng() * 950);
      const chirps = Math.round(this.seconds / (0.5 + this.rng() * 0.35));
      const period = this.seconds / chirps;
      const syllables = 3 + Math.floor(this.rng() * 2);
      const gap = 0.026 + this.rng() * 0.01;
      const len = 0.015 + this.rng() * 0.004;
      const pan = -0.85 + 1.7 * ((v + 0.25 + this.rng() * 0.5) / voices);
      const level = 0.5 + this.rng() * 0.5;
      const out = new Float64Array(this.n);
      for (let c = 0; c < chirps; c += 1) {
        if (this.rng() < 0.18) continue;
        const a = level * (0.7 + 0.3 * this.rng());
        const t0 = c * period + (this.rng() - 0.5) * 0.04;
        for (let k = 0; k < syllables; k += 1) {
          const s0 = Math.round((t0 + k * gap) * SR);
          const m = Math.round(len * SR);
          for (let i = 0; i < m; i += 1) {
            const idx = (((s0 + i) % this.n) + this.n) % this.n;
            const time = idx / SR;
            out[idx] += Math.sin(TAU * fc * time) * Math.sin(Math.PI * i / m) ** 2 * a * env(time);
          }
        }
      }
      this.mix(out, 0, { gain, pan, dry: 0.7, near: 0.3, far: 0.25, stem });
    }
  }

  /**
   * Modelled grand piano note: stiff-string partials, hammer-position comb, velocity-dependent
   * brightness, two-stage decay, unison beating, a felt knock and a damper at `off`.
   */
  piano({ t, midi, vel, off, pan, dry = 1, near = 0.3, far = 0.08, stem = 'piano' }) {
    midi = note(midi);
    const v = clamp(vel, 0.05, 1);
    const f0 = hz(midi);
    const stiffness = clamp(0.00011 * 2 ** ((midi - 60) / 17), 0.00003, 0.0016);
    const t60 = clamp(13 * 2 ** (-(midi - 48) / 15), 1.4, 20);
    const damper = midi >= 89 ? t60 : clamp(0.07 + (84 - midi) * 0.006, 0.07, 0.42);
    const sounding = Math.max(0.12, off - t);
    const length = Math.min(sounding + damper * 7, t60 * 1.15, 14);
    const count = Math.round(length * SR);
    const releaseAt = Math.round(sounding * SR);
    const cutoff = 700 + 4600 * v ** 1.4;
    const tilt = 1.05 + 0.75 * (1 - v);
    const partials = [];
    for (let n = 1; n <= 40; n += 1) {
      const f = n * f0 * Math.sqrt(1 + stiffness * n * n);
      if (f > 7800) break;
      const strike = Math.abs(Math.sin(Math.PI * n * 0.121)) + 0.04;
      const amp = strike / n ** tilt / Math.sqrt(1 + (f / cutoff) ** 4);
      const tn = t60 / (1 + (f / 1700) ** 1.25 + 0.06 * (n - 1));
      const cents = 0.25 + this.rng() * 0.9;
      partials.push({ f, amp, tn, beat: f * cents * 0.000578, phase: this.rng() * TAU, beatPhase: this.rng() * TAU });
    }
    const norm = Math.sqrt(partials.reduce((sum, p) => sum + p.amp * p.amp, 0)) || 1;
    const k = partials.length;
    const re = new Float64Array(k); const im = new Float64Array(k);
    const cr = new Float64Array(k); const ci = new Float64Array(k);
    const br = new Float64Array(k); const bi = new Float64Array(k);
    const bcr = new Float64Array(k); const bci = new Float64Array(k);
    const fast = new Float64Array(k); const slow = new Float64Array(k);
    const df = new Float64Array(k); const ds = new Float64Array(k);
    partials.forEach((p, i) => {
      re[i] = Math.cos(p.phase); im[i] = Math.sin(p.phase);
      cr[i] = Math.cos(TAU * p.f / SR); ci[i] = Math.sin(TAU * p.f / SR);
      br[i] = Math.cos(p.beatPhase); bi[i] = Math.sin(p.beatPhase);
      bcr[i] = Math.cos(TAU * p.beat / SR); bci[i] = Math.sin(TAU * p.beat / SR);
      const a = p.amp / norm;
      fast[i] = a * 0.62; slow[i] = a * 0.38;
      df[i] = Math.exp(-6.91 / (p.tn * 0.2 * SR));
      ds[i] = Math.exp(-6.91 / (p.tn * SR));
    });
    const out = new Float64Array(count);
    const knock = new Biquad('lp', 900 + 2600 * v, 0.7);
    const rel = Math.exp(-1 / (damper * SR));
    let damp = 1;
    for (let s = 0; s < count; s += 1) {
      let x = 0;
      for (let i = 0; i < k; i += 1) {
        const nr = re[i] * cr[i] - im[i] * ci[i];
        im[i] = re[i] * ci[i] + im[i] * cr[i];
        re[i] = nr;
        const nb = br[i] * bcr[i] - bi[i] * bci[i];
        bi[i] = br[i] * bci[i] + bi[i] * bcr[i];
        br[i] = nb;
        fast[i] *= df[i];
        slow[i] *= ds[i];
        x += im[i] * (fast[i] + slow[i] * (0.78 + 0.22 * br[i]));
      }
      const age = s / SR;
      x *= clamp(age / 0.0018, 0, 1);
      x += knock.run(this.noise()) * 0.09 * v * Math.exp(-age / 0.007);
      if (s >= releaseAt) damp *= rel;
      out[s] = x * damp;
    }
    this.mix(out, t, { gain: 0.05 + 0.95 * v ** 1.75, pan: clamp(pan ?? (midi - 62) / 60, -0.55, 0.55), dry, near, far, stem });
    this.log('piano', t, off - t, midi);
  }

  /**
   * Xun (埙): a clay vessel flute, close to a pure tone with the breath around it. Notes in one
   * call are slurred on one breath. Per note: `glide` (slide time into it), `scoop` (start from
   * below), `droop` and `droopTime` (sag at the end).
   */
  xun({ notes, gain = 0.3, pan = -0.15, near = 0.3, far = 0.3, stem = 'xun' }) {
    const first = notes[0];
    const last = notes.at(-1);
    const t0 = first.t - 0.2;
    const count = Math.round((last.t + last.dur + 0.9 - t0) * SR);
    const out = new Float64Array(count);
    const breath = new Biquad('bp', hz(first.midi), 3.5);
    const hiss = new Biquad('hp', 1800, 0.7);
    const hissLp = new Biquad('lp', 5200, 0.7);
    const turbulence = new Biquad('lp', 6, 0.7);
    let phase = this.rng() * TAU;
    let pitch = first.midi - (first.scoop ?? 0.6);
    let tone = 0;
    let air = 0;
    let idx = -1;
    for (let s = 0; s < count; s += 1) {
      const time = t0 + s / SR;
      while (idx + 1 < notes.length && time >= notes[idx + 1].t) idx += 1;
      const cur = notes[Math.max(0, idx)];
      const since = time - cur.t;
      const next = notes[idx + 1];
      const slurred = next && next.t - (cur.t + cur.dur) < 0.08;
      const inNote = idx >= 0 && time < cur.t + cur.dur;
      let target = cur.midi;
      if (idx >= 0) {
        if (cur.scoop && since < 0.25) target -= cur.scoop * (1 - ease(since / 0.25));
        if (cur.droop) {
          const span = cur.droopTime ?? 0.6;
          target += cur.droop * ease((since - (cur.dur - span)) / span);
        }
      }
      pitch += (target - pitch) * (1 - Math.exp(-1 / ((idx >= 0 ? cur.glide ?? 0.05 : 0.05) * SR)));
      let level = 0;
      if (inNote) {
        const u = since / cur.dur;
        const arc = cur.dur > 1.2 ? 0.72 + 0.28 * Math.sin(Math.PI * clamp(u * 1.1, 0, 1)) : 1;
        const tail = slurred ? 1 : 1 - ease((time - (cur.t + cur.dur - 0.14)) / 0.14);
        level = (cur.vel ?? 0.8) * arc * tail;
      }
      // The breath speaks a moment before the tone and lingers after it.
      tone += (level - tone) * (1 - Math.exp(-1 / ((level > tone ? 0.06 : 0.12) * SR)));
      air += (level - air) * (1 - Math.exp(-1 / ((level > air ? 0.025 : 0.1) * SR)));
      const wobble = turbulence.run(this.noise()) * 80;
      const vibDepth = inNote && cur.dur >= 0.9 ? 0.09 * clamp((since - 0.4) / 0.7, 0, 1) : 0;
      const f = hz(pitch + vibDepth * Math.sin(TAU * 4.6 * since) + wobble * 0.02);
      phase += TAU * f / SR;
      if (phase > TAU) phase -= TAU;
      if ((s & 63) === 0) breath.set('bp', f, 3.5);
      const w = this.noise();
      const pressure = 1 + (vibDepth > 0 ? 0.05 * Math.sin(TAU * 5.1 * time) : 0) + wobble * 0.04;
      const body = Math.sin(phase) + 0.03 * Math.sin(2 * phase) + 0.06 * tone * Math.sin(3 * phase);
      out[s] = body * 0.6 * tone * pressure + breath.run(w) * 1.7 * air + hissLp.run(hiss.run(w)) * 0.05 * air;
    }
    this.mix(out, t0, { gain, pan, near, far, stem });
    for (const n of notes) this.log('xun', n.t, n.dur, n.midi);
  }

  /**
   * Xiao (箫) phrase on one breath: soft fundamental, breath noise, a tongued chiff on each
   * attack, short glides between notes and vibrato only on long notes.
   */
  xiao({ notes, gain, pan = 0, near = 0.35, far = 0.2, stem = 'xiao' }) {
    const t0 = notes[0].t - 0.05;
    const end = notes.at(-1).t + notes.at(-1).dur + 0.6;
    const count = Math.round((end - t0) * SR);
    const out = new Float64Array(count);
    const breath = new Biquad('bp', hz(notes[0].midi), 9);
    const chiff = new Biquad('bp', hz(notes[0].midi) * 2.2, 2);
    const air = new Biquad('hp', 2400, 0.7);
    let phase = 0;
    let pitch = notes[0].midi - 0.35;
    let level = 0;
    let current = -1;
    for (let s = 0; s < count; s += 1) {
      const time = t0 + s / SR;
      while (current + 1 < notes.length && time >= notes[current + 1].t) {
        current += 1;
        breath.set('bp', hz(notes[current].midi), 9);
        chiff.set('bp', hz(notes[current].midi) * 2.2, 2);
      }
      const n = notes[Math.max(0, current)];
      const since = time - n.t;
      const next = notes[current + 1];
      const joined = next && next.t - (n.t + n.dur) < 0.12;
      let target = 0;
      if (current >= 0) {
        const u = clamp(since / Math.max(0.2, n.dur), 0, 1);
        const lean = n.dur >= 1.5 ? 0.88 + 0.2 * Math.sin(Math.PI * u * 0.9) : 1;
        const tail = time > n.t + n.dur - (joined ? 0.04 : 0.16) ? (joined ? 0.62 : 0) : 1;
        target = (n.vel ?? 0.8) * lean * tail;
      }
      const tau = target > level ? 0.025 : time > n.t + n.dur ? 0.2 : 0.06;
      level += (target - level) * (1 - Math.exp(-1 / (tau * SR)));
      if (current >= 0) pitch += (n.midi - pitch) * (1 - Math.exp(-1 / (0.03 * SR)));
      const vibDepth = n.dur >= 1 ? 0.14 * clamp((since - 0.35) / 0.6, 0, 1) : 0;
      phase += TAU * hz(pitch + vibDepth * Math.sin(TAU * 4.7 * since)) / SR;
      const w = this.noise();
      const tone = Math.sin(phase) + 0.1 * Math.sin(2 * phase) + 0.035 * Math.sin(3 * phase);
      const tongue = chiff.run(w) * (since >= 0 && since < 0.06 ? 0.5 * (1 - since / 0.06) : 0);
      out[s] = (tone * 0.5 + breath.run(w) * 0.55 + air.run(w) * 0.012 + tongue) * level;
    }
    this.mix(out, t0, { gain, pan, near, far, stem });
    for (const n of notes) this.log('xiao', n.t, n.dur, n.midi);
  }

  /**
   * Plucked string (Karplus-Strong) with a pick-position comb, loop damping, re-plucks for
   * tremolo, slides with finger friction, vibrato and a body filter. `guqin`, `zheng` and
   * `pizz` below are presets.
   */
  string({
    t, midi, vel = 0.6, dur = 4, pan = 0, dry = 1, near = 0.25, far = 0.1, stem = 'string', inst = 'string',
    t60 = 4, damp = 0.3, bright = 0.5, pick = 0.13, slides = [], vib = 0, vibRate = 5, vibAt = 0.3,
    plucks = null, friction = 0, body = [], gain = 0.5,
  }) {
    midi = note(midi);
    const f = hz(midi);
    const lowest = Math.min(0, ...slides.map(sl => sl.to)) - Math.abs(vib) - 0.5;
    const size = Math.ceil(SR / (f * 2 ** (lowest / 12))) + 8;
    const delay = new Float64Array(size);
    const count = Math.round(dur * SR);
    const out = new Float64Array(count);
    const exciteLp = new Biquad('lp', 400 + 6500 * bright * (0.45 + 0.55 * vel), 0.6);
    const scrape = new Biquad('bp', 1900, 1.1);
    const bodies = body.map(([bf, q, g]) => new Biquad('peak', bf, q, g));
    const hits = (plucks ?? [{ at: 0, vel }])
      .map(p => ({ start: Math.max(0, Math.round(p.at * SR)), vel: p.vel }))
      .sort((a, b) => a.start - b.start);
    const loss = 10 ** (-3 / (f * t60));
    let next = 0;
    let burst = null;
    let pos = 0;
    let last = 0;
    let level = 0;
    let prevSlide = 0;
    for (let w = 0; w < count; w += 1) {
      const s = w / SR;
      let slide = 0;
      let base = 0;
      for (const sl of slides) {
        if (s < sl.at) break;
        slide = base + (sl.to - base) * ease((s - sl.at) / sl.time);
        base = sl.to;
      }
      const shake = vib ? vib * Math.sin(TAU * vibRate * (s - vibAt)) * clamp((s - vibAt) / 0.35, 0, 1) : 0;
      const fNow = f * 2 ** ((slide + shake) / 12);
      if (next < hits.length && w >= hits[next].start) {
        // A fresh pluck: one period of filtered noise, combed at the pick position.
        const period = Math.round(SR / fNow);
        const offset = Math.max(1, Math.round(period * pick));
        const raw = new Float64Array(period + offset);
        for (let i = 0; i < raw.length; i += 1) raw[i] = exciteLp.run(this.noise());
        burst = new Float64Array(period);
        let energy = 0;
        for (let i = 0; i < period; i += 1) {
          burst[i] = raw[i + offset] - raw[i];
          energy += burst[i] * burst[i];
        }
        const scale = hits[next].vel * 0.6 / Math.sqrt(energy / period + 1e-12);
        for (let i = 0; i < period; i += 1) burst[i] *= scale;
        pos = 0;
        next += 1;
      }
      const len = SR / fNow - damp;
      const read = (w - len + size * 64) % size;
      const i0 = Math.floor(read);
      const frac = read - i0;
      const x = delay[i0] * (1 - frac) + delay[(i0 + 1) % size] * frac;
      const filtered = x * (1 - damp) + last * damp;
      last = x;
      let y = filtered * loss;
      if (burst && pos < burst.length) {
        y += burst[pos];
        pos += 1;
      }
      delay[w % size] = y;
      let o = y;
      if (friction) {
        const speed = Math.abs(slide - prevSlide) * SR;
        level += (Math.abs(y) - level) * 0.002;
        if (speed > 0.2) o += scrape.run(this.noise()) * friction * Math.min(speed, 30) * level * 40;
      }
      prevSlide = slide;
      for (const b of bodies) o = b.run(o);
      out[w] = o * Math.min(1, (count - w) / (0.06 * SR));
    }
    this.mix(out, t, { gain, pan, dry, near, far, stem });
    this.log(inst, t, Math.min(dur, t60 * 0.6), midi + (slides.at(-1)?.to ?? 0));
  }

  /** Guqin (古琴): dark silk strings, long sustain, audible slides. */
  guqin(o) {
    const f = hz(note(o.midi));
    return this.string({
      t60: 6 * (130 / f) ** 0.3, damp: 0.45, bright: 0.32, pick: 0.17, friction: 0.004, vibRate: 4.2,
      body: [[140, 1, 3], [430, 1.4, 2], [2600, 0.9, -4]], gain: 0.6, near: 0.3, far: 0.18,
      stem: 'guqin', inst: 'guqin', ...o,
    });
  }

  /** Guzheng (古筝): bright steel-nylon strings, pressed notes and 揉弦 vibrato. */
  zheng(o) {
    const f = hz(note(o.midi));
    return this.string({
      t60: 3.6 * (260 / f) ** 0.35, damp: 0.16, bright: 0.72, pick: 0.11, friction: 0.0015, vibRate: 5.6,
      body: [[250, 1, 2], [1100, 1.4, 2], [3600, 1.2, 1]], gain: 0.5, near: 0.3, far: 0.12,
      stem: 'zheng', inst: 'zheng', ...o,
    });
  }

  /** Pizzicato double bass. */
  pizz(o) {
    return this.string({
      t60: 1.3, damp: 0.5, bright: 0.25, pick: 0.22, body: [[85, 1, 4], [230, 1.3, 2], [900, 1, -3]],
      gain: 0.75, near: 0.22, far: 0.05, stem: 'bass', inst: 'bass', dur: 2.6, ...o,
    });
  }

  /** Guqin harmonic (泛音): a glassy, nearly pure tone. */
  harmonic({ t, midi, vel = 0.5, dur = 5, pan = 0, dry = 0.9, near = 0.35, far = 0.3, stem = 'guqin' }) {
    midi = note(midi);
    const f = hz(midi);
    const t60 = clamp(3.6 * (600 / f) ** 0.25, 1.8, 5);
    const count = Math.round(Math.min(dur, t60 * 1.2) * SR);
    const out = new Float64Array(count);
    for (const [r, a, k] of [[1, 1, 1], [2.002, 0.16, 0.45], [3.005, 0.05, 0.25], [4.01, 0.018, 0.15]]) {
      if (f * r > 12000) continue;
      const step = TAU * f * r / SR;
      const d = Math.exp(-6.91 / (t60 * k * SR));
      let env = a;
      let ph = this.rng() * TAU;
      for (let s = 0; s < count; s += 1) {
        out[s] += Math.sin(ph) * env;
        ph += step;
        env *= d;
      }
    }
    const tick = new Biquad('hp', 2200, 0.7);
    const tickLen = Math.round(0.003 * SR);
    for (let s = 0; s < count; s += 1) {
      out[s] *= clamp(s / (0.002 * SR), 0, 1) * Math.min(1, (count - s) / (0.05 * SR));
      if (s < tickLen) out[s] += tick.run(this.noise()) * 0.05 * (1 - s / tickLen);
    }
    this.mix(out, t, { gain: vel * 0.32, pan, dry, near, far, stem });
    this.log('harmonic', t, t60 * 0.5, midi);
  }

  /**
   * Music-box tine: cantilever modes (1 : 6.27 : 17.55), a twin tine a little sharp for the
   * shimmer, and a pin click. `cents` detunes it, `sag` lets it fall flat as the spring runs
   * down.
   */
  musicBox({ t, midi, vel = 0.5, pan = 0.25, cents = 0, sag = 0, dry = 0.8, near = 0.35, far = 0.3, stem = 'box' }) {
    midi = note(midi);
    const f = hz(midi) * 2 ** (cents / 1200);
    const t60 = clamp(3 * (880 / f) ** 0.45, 1.2, 4.5);
    const count = Math.round(t60 * 1.1 * SR);
    const out = new Float64Array(count);
    for (const [r, a, k] of [[1, 1, 1], [1.0018, 0.45, 0.9], [2, 0.05, 0.3], [6.27, 0.16, 0.12], [17.55, 0.035, 0.05]]) {
      if (f * r > 13000) continue;
      const d = Math.exp(-6.91 / (t60 * k * SR));
      let env = a;
      let ph = this.rng() * TAU;
      for (let s = 0; s < count; s += 1) {
        const bend = sag ? 2 ** (-sag / 1200 * ease(s / count)) : 1;
        ph += TAU * f * r * bend / SR;
        out[s] += Math.sin(ph) * env;
        env *= d;
      }
    }
    const click = new Biquad('bp', 4600, 1.6);
    const clickLen = Math.round(0.002 * SR);
    for (let s = 0; s < count; s += 1) {
      out[s] *= clamp(s / (0.0008 * SR), 0, 1) * Math.min(1, (count - s) / (0.05 * SR));
      if (s < clickLen) out[s] += click.run(this.noise()) * 0.5;
    }
    this.mix(out, t, { gain: vel * 0.3, pan, dry, near, far, stem });
    this.log('box', t, t60 * 0.4, midi);
  }

  /** Hollow wood struck with a stick: the watchman's clapper (梆子), or a clock tick. */
  wood({ t, vel = 0.6, f = 1000, decay = 0.03, pan = 0, dry = 1, near = 0.15, far = 0, lp = 0, stem = 'wood' }) {
    const j = 1 + (this.rng() - 0.5) * 0.025;
    const modes = [[f * j, 1, decay], [f * 2.71 * j, 0.3, decay * 0.45], [f * 4.13 * j, 0.1, decay * 0.25]];
    const count = Math.round(decay * 8 * SR);
    const out = new Float64Array(count);
    const click = new Biquad('hp', 2500, 0.7);
    const low = lp ? new Biquad('lp', lp, 0.7) : null;
    const clickLen = Math.round(0.0012 * SR);
    for (let s = 0; s < count; s += 1) {
      const time = s / SR;
      let x = 0;
      for (const [mf, a, d] of modes) x += Math.sin(TAU * mf * time) * a * Math.exp(-time / d);
      x *= clamp(time / 0.0004, 0, 1);
      if (s < clickLen) x += click.run(this.noise()) * 0.5 * (1 - s / clickLen);
      out[s] = low ? low.run(x) : x;
    }
    this.mix(out, t, { gain: vel * 0.45, pan, dry, near, far, stem });
  }

  /** Skin drum: a big temple drum or, higher and tighter, a 堂鼓. */
  drum({ t, vel = 0.6, f = 56, decay = 0.5, pan = 0, dry = 1, near = 0.25, far = 0.3, skin = 0.45, stem = 'drum' }) {
    const lp = new Biquad('lp', 650, 0.6);
    const modes = [[1, 1, 1], [1.59, 0.42, 0.55], [2.14, 0.24, 0.4], [2.65, 0.12, 0.26]];
    const phases = new Float64Array(modes.length);
    const count = Math.round(decay * 6 * SR);
    const out = new Float64Array(count);
    for (let s = 0; s < count; s += 1) {
      const time = s / SR;
      const drop = 1 + 0.45 * Math.exp(-time * 28);
      let x = lp.run(this.noise()) * skin * Math.exp(-time / 0.025);
      for (let i = 0; i < modes.length; i += 1) {
        const [r, a, k] = modes[i];
        phases[i] += TAU * f * r * drop / SR;
        x += Math.sin(phases[i]) * a * Math.exp(-time / (decay * k));
      }
      out[s] = Math.tanh(x * 1.3) * clamp(time / 0.002, 0, 1) * Math.min(1, (count - s) / (0.05 * SR));
    }
    this.mix(out, t, { gain: vel * 0.6, pan, dry, near, far, stem });
  }

  /** Shaker or closed hat: band-passed noise with a fast decay. */
  hat({ t, vel = 0.5, f = 7000, decay = 0.045, pan = 0, dry = 1, near = 0.12, far = 0, stem = 'hat' }) {
    const count = Math.round(decay * 6 * SR);
    const out = new Float64Array(count);
    const bp = new Biquad('bp', f, 1.2);
    const hp = new Biquad('hp', f * 0.7, 0.7);
    for (let s = 0; s < count; s += 1) {
      const time = s / SR;
      const x = this.noise();
      out[s] = (bp.run(x) * 0.7 + hp.run(x) * 0.3) * Math.exp(-time / decay) * clamp(time / 0.0015, 0, 1);
    }
    this.mix(out, t, { gain: vel * 0.5, pan, dry, near, far, stem });
  }

  /** A tawny owl far off: "hooo ... hu, hu-hu-hooooo". */
  owl({ t, gain = 0.15, pan = 0.6, f = 380, stem = 'owl' }) {
    const calls = [[0, 0.6, 0, -0.7, 0], [2.2, 0.16, 0.5, 0, 0], [2.5, 0.16, 0.5, 0, 0], [2.8, 0.16, 0.6, 0, 0], [3.1, 1.0, 0, -1.1, 1]];
    const count = Math.round(4.6 * SR);
    const out = new Float64Array(count);
    const breath = new Biquad('bp', f, 5);
    for (const [start, len, rise, fall, quaver] of calls) {
      const s0 = Math.round(start * SR);
      const n = Math.round(len * SR);
      let ph = 0;
      for (let i = 0; i < n; i += 1) {
        const u = i / n;
        const time = i / SR;
        const pitch = (u < 0.15 ? -rise * (1 - u / 0.15) : 0) + fall * ease((u - 0.4) / 0.6);
        ph += TAU * f * 2 ** (pitch / 12) / SR;
        const attack = clamp(time / (len > 0.3 ? 0.06 : 0.03), 0, 1);
        const release = u > 0.6 ? 0.5 + 0.5 * Math.cos(Math.PI * (u - 0.6) / 0.4) : 1;
        const shiver = 1 - 0.35 * quaver * (0.5 + 0.5 * Math.sin(TAU * 9 * time)) * ease(u / 0.3);
        const x = Math.sin(ph) + 0.12 * Math.sin(2 * ph) + 0.04 * Math.sin(3 * ph) + breath.run(this.noise()) * 0.45;
        out[s0 + i] += x * attack * release * shiver;
      }
    }
    const lp = new Biquad('lp', 1600, 0.7);
    for (let s = 0; s < count; s += 1) out[s] = lp.run(out[s]);
    this.mix(out, t, { gain, pan, dry: 0.35, near: 0.2, far: 0.9, stem });
  }

  /**
   * Soft string section for one held note: detuned band-limited saws with their own vibrato,
   * a darkening body filter and slow bowing envelopes.
   */
  pad({ t, dur, midi, vel = 0.5, pan = 0, voices = 4, cutoff = 1500, attack = 1.0, release = 1.5, near = 0.35, far = 0.2, stem = 'pad' }) {
    midi = note(midi);
    const f0 = hz(midi);
    const count = Math.round((dur + release) * SR);
    for (let v = 0; v < voices; v += 1) {
      const spread = voices > 1 ? v / (voices - 1) - 0.5 : 0;
      const detune = spread * 12 + (this.rng() - 0.5) * 3;
      const vibRate = 4.8 + this.rng() * 0.9;
      const vibPhase = this.rng() * TAU;
      const drift = new Biquad('lp', 5, 0.7);
      const chain = [
        new Biquad('hp', f0 * 0.6, 0.7),
        new Biquad('lp', cutoff, 0.6),
        new Biquad('lp', cutoff * 1.4, 0.6),
        new Biquad('peak', 300, 1.1, 2.5),
        new Biquad('peak', 1400, 0.9, -3),
      ];
      const out = new Float64Array(count);
      let phase = this.rng();
      for (let s = 0; s < count; s += 1) {
        const time = s / SR;
        const vib = 0.07 * clamp((time - 0.3) / 0.8, 0, 1) * Math.sin(TAU * vibRate * time + vibPhase);
        const f = f0 * 2 ** ((detune / 100 + vib + drift.run(this.noise()) * 3) / 12);
        const dt = f / SR;
        phase += dt;
        if (phase >= 1) phase -= 1;
        let saw = 2 * phase - 1;
        if (phase < dt) {
          const x = phase / dt;
          saw -= x + x - x * x - 1;
        } else if (phase > 1 - dt) {
          const x = (phase - 1) / dt;
          saw -= x * x + x + x + 1;
        }
        let x = saw;
        for (const flt of chain) x = flt.run(x);
        const env = time < attack ? 0.5 - 0.5 * Math.cos(Math.PI * time / attack)
          : time < dur ? 1 : 0.5 + 0.5 * Math.cos(Math.PI * clamp((time - dur) / release, 0, 1));
        out[s] = x * env;
      }
      this.mix(out, t + this.rng() * 0.04, { gain: vel * 0.22 / Math.sqrt(voices), pan: clamp(pan + spread * 0.6, -1, 1), near, far, stem });
    }
    this.log('pad', t, dur, midi);
  }

  /** Reversed swell that ends sharply at `end`: rising filtered noise, optionally a tone. */
  swell({ end, dur = 4, gain = 0.3, from = 250, to = 3200, tone = null, pan = 0, stem = 'fx' }) {
    const count = Math.round(dur * SR);
    const out = new Float64Array(count);
    const bp = new Biquad('bp', from, 0.9);
    const k = 4.5;
    const norm = Math.exp(k) - 1;
    const tf = tone === null ? 0 : hz(note(tone));
    for (let s = 0; s < count; s += 1) {
      const u = s / count;
      const env = (Math.exp(k * u) - 1) / norm;
      if ((s & 31) === 0) bp.set('bp', from * (to / from) ** u, 0.9);
      let x = bp.run(this.noise()) * 2.5;
      if (tf) {
        const time = s / SR;
        x += (Math.sin(TAU * tf * time) + 0.5 * Math.sin(TAU * 2 * tf * time) + 0.25 * Math.sin(TAU * 3 * tf * time)) * 0.25;
      }
      out[s] = x * env * Math.min(1, (count - s) / (0.012 * SR));
    }
    this.mix(out, end - dur, { gain, pan, near: 0.3, far: 0.3, stem });
  }

  /**
   * Shepard tone: octave-spaced components that rise for ever under a fixed bell curve. One
   * cycle per loop; a tiny frequency correction makes every phase meet itself at the seam.
   */
  shepard({ gain, octaves = 6, base = 27.5, center = 200, sigma = 1.0, env = () => 1, stem = 'riser' }) {
    const T = this.seconds / octaves;
    const out = new Float64Array(this.n);
    const phases = Array.from({ length: octaves }, () => this.rng() * TAU);
    let total = 0;
    for (let s = 0; s < this.n; s += 1) total += TAU * base * 2 ** ((s / SR / T) % octaves) / SR;
    const fix = -(total % TAU) / this.n;
    const lift = Math.log2(base / center);
    for (let s = 0; s < this.n; s += 1) {
      const time = s / SR;
      let x = 0;
      for (let k = 0; k < octaves; k += 1) {
        const p = (k + time / T) % octaves;
        phases[k] += TAU * base * 2 ** p / SR + fix;
        x += Math.sin(phases[k]) * Math.exp(-0.5 * ((p + lift) / sigma) ** 2);
      }
      out[s] = x * env(time);
    }
    this.mix(out, 0, { gain, near: 0.3, far: 0.15, stem });
  }

  // ─── Space and master ─────────────────────────────────────────────────────

  /** Diffused 8-line feedback network, run twice so that the tail wraps into the loop start. */
  reverb(bus, { seconds, damp, level, preDelay = 0.02, diffusion = 0.6 }) {
    const lengths = [1433, 1801, 2137, 2473, 2879, 3253, 3643, 4001];
    const lines = lengths.map(n => new Float64Array(n));
    const gains = lengths.map(n => 10 ** (-3 * n / (seconds * SR)));
    const low = new Float64Array(8);
    const out = new Float64Array(8);
    const offset = Math.round(preDelay * SR);
    const diffusers = [[142, 107, 379, 277], [151, 113, 389, 263]].map(ds => ds.map(d => ({ buf: new Float64Array(d), i: 0 })));
    const allpass = (ap, x) => {
      const d = ap.buf[ap.i];
      const y = -diffusion * x + d;
      ap.buf[ap.i] = x + diffusion * y;
      ap.i = (ap.i + 1) % ap.buf.length;
      return y;
    };
    for (let pass = 0; pass < 2; pass += 1) {
      for (let i = 0; i < this.n; i += 1) {
        const at = pass * this.n + i;
        const src = (i - offset + this.n) % this.n;
        let inL = bus[0][src];
        let inR = bus[1][src];
        for (const ap of diffusers[0]) inL = allpass(ap, inL);
        for (const ap of diffusers[1]) inR = allpass(ap, inR);
        let sum = 0;
        for (let k = 0; k < 8; k += 1) {
          const x = lines[k][at % lengths[k]];
          low[k] = x * (1 - damp) + low[k] * damp;
          out[k] = low[k] * gains[k];
          sum += out[k];
        }
        for (let k = 0; k < 8; k += 1) lines[k][at % lengths[k]] = out[k] - sum * 0.25 + (k % 2 ? inR : inL) * 0.5;
        if (pass === 1) {
          this.dry[0][i] += (out[0] + out[2] - out[4] + out[6]) * level;
          this.dry[1][i] += (out[1] - out[3] + out[5] + out[7]) * level;
        }
      }
    }
  }

  /** Voice-safe tone shaping, then loudness. Filters are pre-rolled so the loop stays periodic. */
  master({ targetLufs, ceilingDb = -2.5, speechCutDb = -3, topHz = 5500, topDb = -4 }) {
    for (const ch of this.dry) {
      const chain = [
        new Biquad('hp', 32, 0.7),
        new Biquad('peak', 120, 0.8, -1.5),
        new Biquad('peak', 1900, 0.7, speechCutDb),
        new Biquad('hs', topHz, 0.7, topDb),
      ];
      const src = Float64Array.from(ch);
      for (let i = this.n - SR * 2; i < this.n * 2; i += 1) {
        let x = src[i % this.n];
        for (const f of chain) x = f.run(x);
        if (i >= this.n) ch[i - this.n] = x;
      }
    }
    const ceiling = 10 ** (ceilingDb / 20);
    for (let pass = 0; pass < 4; pass += 1) {
      const gain = 10 ** ((targetLufs - integratedLoudness(this.dry)) / 20);
      for (const ch of this.dry) {
        for (let i = 0; i < this.n; i += 1) {
          const x = ch[i] * gain;
          const a = Math.abs(x);
          const knee = ceiling * 0.6;
          ch[i] = a <= knee ? x : Math.sign(x) * (knee + (ceiling - knee) * Math.tanh((a - knee) / (ceiling - knee)));
        }
      }
    }
    return this.dry;
  }
}

// ─── Night: 96 s, unmetered (60 BPM grid). Night watch over the village. ────────
const composeNight = () => {
  const s = new Timeline(96, 4101);

  // The ground: a low D that never stops, the air, and crickets that go quiet when the wolves
  // move (32-60 s). A semitone above the pedal seeps in over the same stretch.
  s.drone({ midi: 'D2', gain: 0.12, partials: [1, 0.55, 0.32, 0.18, 0.1, 0.05], beatHz: 0.07 });
  s.drone({ midi: 'D1', gain: 0.06, partials: [1, 0.35], beatHz: 0.05 });
  s.drone({ midi: 'Eb2', gain: 0.08, partials: [1, 0.35, 0.12], beatHz: 0.09, env: curve([[0, 0], [30, 0], [44, 1], [58, 0], [96, 0]], 96) });
  s.wind({ gain: 0.16, low: 150, high: 380 });
  s.crickets({ gain: 0.07, voices: 4, env: curve([[0, 1], [29, 1], [32, 0], [60, 0], [68, 1], [96, 1]], 96) });

  // The night watchman's clapper, 一慢两快, far off and walking away.
  const watchman = (t0, vel, pan, lp) => [[0, 1], [1.0, 0.85], [1.33, 0.9]].forEach(([dt, v]) => s.wood({
    t: t0 + dt, vel: vel * v, f: 860, decay: 0.03, pan, dry: 0.25, near: 0.1, far: 0.9, lp, stem: 'watch',
  }));
  watchman(3.0, 0.5, -0.6, 2400);
  watchman(7.0, 0.32, -0.75, 1800);
  watchman(85.0, 0.3, 0.7, 1800);

  // First glint, and the open low string.
  s.harmonic({ t: 0.05, midi: 'D5', vel: 0.5, pan: -0.25 });
  s.guqin({ t: 0.4, midi: 'D2', vel: 0.55, dur: 8, vib: 0.12, vibAt: 0.8, pan: -0.15 });

  // Xun, alone: a question that settles, then one that does not.
  s.xun({
    notes: [
      { t: 9.0, dur: 2.0, midi: note('A3'), vel: 0.7, scoop: 1 },
      { t: 11.0, dur: 1.5, midi: note('D4'), vel: 0.78 },
      { t: 12.5, dur: 0.5, midi: note('E4'), vel: 0.72 },
      { t: 13.0, dur: 2.5, midi: note('F4'), vel: 0.86 },
      { t: 15.5, dur: 0.5, midi: note('E4'), vel: 0.74 },
      { t: 16.0, dur: 3.0, midi: note('D4'), vel: 0.7, droop: -0.35, droopTime: 0.8 },
    ],
    gain: 0.32,
    pan: -0.2,
  });
  s.guqin({ t: 16.0, midi: 'D3', vel: 0.45, dur: 6, slides: [{ at: 1.2, to: -2, time: 0.8 }], pan: 0.2 });
  s.xun({
    notes: [
      { t: 20.5, dur: 0.5, midi: note('C4'), vel: 0.66, scoop: 0.6 },
      { t: 21.0, dur: 1.0, midi: note('D4'), vel: 0.74 },
      { t: 22.0, dur: 1.0, midi: note('F4'), vel: 0.8 },
      { t: 23.0, dur: 1.5, midi: note('G4'), vel: 0.88 },
      { t: 24.5, dur: 0.5, midi: note('F4'), vel: 0.76 },
      { t: 25.0, dur: 2.5, midi: note('E4'), vel: 0.72, droop: -0.3, droopTime: 0.9 },
    ],
    gain: 0.32,
    pan: -0.2,
  });
  s.harmonic({ t: 26.0, midi: 'A4', vel: 0.35, pan: 0.3 });
  s.owl({ t: 28.5, gain: 0.06, pan: 0.65 });

  // The wolves move. A low bloom, then a music box plays a lullaby and runs down.
  s.piano({ t: 32.0, midi: 'D1', vel: 0.45, off: 40.0, pan: 0, far: 0.3 });
  s.piano({ t: 32.0, midi: 'D2', vel: 0.42, off: 40.0, pan: 0, far: 0.3 });
  const q = 0.75;
  let clock = 34.0;
  for (const n of line(0, 'A5/1 D6/1 E6/.5 F6/.5 E6/2 D6/1 C6/1 A5/1 C6/.5 D6/.5 A5/3 A5/1 D6/1 E6/.5 F6/.5 G6/1 F6/1 E6/1 D6/1 C6/1 A5/1 Bb5/3')) {
    const late = n.beat >= 18;
    const stretch = late ? 1 + (n.beat - 18) * 0.25 : 1;
    s.musicBox({ t: clock, midi: n.midi, vel: late ? 0.5 : 0.6, cents: (s.rng() - 0.5) * (late ? 24 : 10), sag: n.beat >= 21 ? 35 : 0, pan: 0.3 });
    clock += n.beats * q * stretch;
  }
  for (const [name, beat] of [['D5', 0], ['A4', 3], ['F4', 6], ['D5', 9], ['D5', 12], ['C5', 15], ['Bb4', 18]]) {
    s.musicBox({ t: 34.0 + beat * q, midi: name, vel: 0.4, pan: 0.15, cents: (s.rng() - 0.5) * 10 });
  }
  s.piano({ t: 50.8, midi: 'Eb2', vel: 0.3, off: 52.6, pan: 0 });
  s.piano({ t: 52.5, midi: 'D2', vel: 0.32, off: 56.0, pan: 0 });
  s.swell({ end: 56.0, dur: 4.2, gain: 0.18, from: 180, to: 2600, tone: 'A3' });

  // The strike.
  s.piano({ t: 56.0, midi: 'D1', vel: 0.62, off: 64.0, pan: 0, far: 0.35 });
  s.piano({ t: 56.0, midi: 'D2', vel: 0.6, off: 64.0, pan: 0, far: 0.3 });
  s.piano({ t: 56.02, midi: 'A2', vel: 0.5, off: 64.0, pan: 0.05, far: 0.3 });
  s.drum({ t: 56.0, vel: 0.55, f: 48, decay: 0.7, dry: 0.4, near: 0.2, far: 0.6 });
  s.guqin({ t: 56.05, midi: 'D2', vel: 0.6, dur: 8, slides: [{ at: 0.5, to: -2, time: 1.6 }], pan: -0.2 });

  // Xun again, higher, ending in a long slide up and a sagging fall: almost a howl.
  s.xun({
    notes: [
      { t: 58.0, dur: 1.0, midi: note('D4'), vel: 0.72, scoop: 0.8 },
      { t: 59.0, dur: 1.0, midi: note('F4'), vel: 0.78 },
      { t: 60.0, dur: 2.0, midi: note('A4'), vel: 0.9 },
      { t: 62.0, dur: 0.5, midi: note('G4'), vel: 0.78 },
      { t: 62.5, dur: 0.5, midi: note('F4'), vel: 0.74 },
      { t: 63.0, dur: 1.0, midi: note('E4'), vel: 0.76 },
      { t: 64.0, dur: 2.0, midi: note('F4'), vel: 0.8, droop: -0.25 },
    ],
    gain: 0.32,
    pan: -0.15,
  });
  s.xun({
    notes: [
      { t: 66.5, dur: 1.0, midi: note('A4'), vel: 0.8, scoop: 0.6 },
      { t: 67.5, dur: 1.0, midi: note('C5'), vel: 0.86 },
      { t: 68.5, dur: 2.5, midi: note('D5'), vel: 0.95 },
      { t: 71.0, dur: 1.8, midi: note('F5'), vel: 0.92, glide: 0.35 },
      { t: 72.8, dur: 1.2, midi: note('D5'), vel: 0.72, glide: 0.3 },
      { t: 74.0, dur: 2.2, midi: note('C5'), vel: 0.55, glide: 0.4, droop: -0.9, droopTime: 1.5 },
    ],
    gain: 0.3,
    pan: -0.15,
  });
  for (const [t, names, off] of [[64, ['Bb1', 'F2'], 68.05], [68, ['A1', 'E2'], 72.05], [72, ['D2', 'A2'], 80]]) {
    names.forEach((name, i) => s.piano({ t: t + i * 0.02, midi: name, vel: 0.3 - i * 0.02, off, pan: 0 }));
  }

  // Coda: the guqin remembers the xun's first phrase, the watchman passes again.
  s.guqin({ t: 80.0, midi: 'A2', vel: 0.5, dur: 4, pan: -0.1 });
  s.guqin({ t: 81.0, midi: 'D3', vel: 0.52, dur: 5, slides: [{ at: 1.0, to: 2, time: 0.35 }], pan: 0 });
  s.guqin({ t: 83.0, midi: 'F3', vel: 0.5, dur: 5, slides: [{ at: 0.8, to: -1, time: 0.4 }], vib: 0.12, vibAt: 1.4, pan: 0.05 });
  s.guqin({ t: 86.0, midi: 'D3', vel: 0.45, dur: 7, vib: 0.1, vibAt: 0.5, pan: -0.05 });
  s.piano({ t: 88.5, midi: 'A5', vel: 0.2, off: 92, near: 0.35, far: 0.4 });
  s.piano({ t: 90.8, midi: 'E5', vel: 0.17, off: 94, near: 0.35, far: 0.4 });
  s.harmonic({ t: 92.5, midi: 'D5', vel: 0.28, pan: 0.2 });

  s.reverb(s.near, { seconds: 1.8, damp: 0.4, level: 0.5 });
  s.reverb(s.far, { seconds: 5.5, damp: 0.55, level: 0.6, preDelay: 0.05 });
  return s;
};

// ─── Day: 75 BPM, 4/4, 15 bars (48 s). The village wakes to what the night left behind: a
// heartbeat, then a driving ostinato under a rising line, one held breath, a struck chord into
// silence, and the heartbeat coming back. The heartbeat, the ostinato and the low octaves sit
// an octave above where they were first written, so the piano rings clear over the voices. ───
const composeDay = () => {
  const beat = 60 / 75;
  const beats = 60;
  const up = 12;
  const s = new Timeline(beats * beat, 3301);
  const human = createRng(3301);
  const jitter = sec => (human() - 0.5) * 2 * sec;
  // Pedal changes, in beats. A held note sounds until the first change after it.
  const pedal = [0, 8, 12, 16, 20, 24, 28, 32, 36, 40, 42, 44, 46, 50];
  const release = b => pedal.find(p => p > b + 0.05) ?? pedal[0] + beats;
  const piano = (b, name, len, vel, { held = false, roll = 0, lead = false, shift = 0 } = {}) => {
    // The melody sits a hair ahead of the accompaniment, as it does under real hands.
    const t = b * beat + roll + (lead ? -0.008 : 0) + jitter(lead ? 0.006 : 0.01);
    const off = held ? release(b) * beat + 0.07 : (b + len) * beat + 0.03;
    s.piano({ t, midi: note(name) + shift, vel: clamp(vel + jitter(0.025), 0.05, 1), off, near: 0.32, far: 0 });
  };
  const chord = (b, names, len, vel, opts = {}) => names.forEach((name, i) => piano(b, name, len, vel - i * 0.02, { ...opts, roll: i * 0.017 }));
  const melody = notes => notes.forEach(n => piano(n.beat, n.midi, n.beats, n.vel, { lead: true }));
  const heartbeat = (b, vel) => {
    piano(b, 'D2', 0.3, vel * 0.85, { shift: up });
    piano(b + 0.33, 'D2', 0.3, vel * 0.6, { shift: up });
  };

  // Bars 1-4: heartbeat on D, a quiet line above it.
  [[0, 8, ['F3', 'A3']], [8, 4, ['F3', 'Bb3']], [12, 4, ['G3', 'Bb3']]].forEach(([b, len, upper]) => chord(b, upper, len, 0.22, { held: true }));
  for (let b = 0; b < 16; b += 2) heartbeat(b, 0.38 + b * 0.004);
  melody(shape(line(1, 'A4/1 D5/2 C5/1 A4/3 r/1 F4/1 Bb4/2 A4/1 G4/3'), 0.36, 0.08));

  // Bars 5-12: eighth-note ostinato (root, fifth, octave, fifth), held breath at beats 30-31.
  const ostinato = [
    [16, 4, ['D2', 'A2', 'D3', 'A2'], 'D1'],
    [20, 4, ['D2', 'Bb2', 'F3', 'Bb2'], 'D1'],
    [24, 4, ['G1', 'D2', 'G2', 'D2'], 'G1'],
    [28, 2, ['A1', 'E2', 'A2', 'E2'], 'A1'],
    [32, 4, ['D2', 'A2', 'D3', 'A2'], 'D1'],
    [36, 4, ['Bb1', 'F2', 'Bb2', 'F2'], 'Bb1'],
    [40, 2, ['G1', 'D2', 'G2', 'D2'], 'G1'],
    [42, 2, ['Eb2', 'Bb2', 'Eb3', 'Bb2'], 'Eb2'],
    [44, 2, ['A1', 'E2', 'G2', 'E2'], 'A1'],
  ];
  for (const [at, len, cell, low] of ostinato) {
    const late = at >= 32;
    if (late) piano(at, low, len, 0.5, { held: true, shift: up });
    for (let e = 0; e < len * 2; e += 1) {
      const b = at + e / 2;
      const grow = late ? 0.5 + (b - 32) * 0.012 : 0.3 + (b - 16) * 0.012;
      piano(b, cell[e % 4], 0.42, grow + (e % 2 === 0 ? 0.05 : -0.03), { shift: up });
    }
  }
  melody(shape(line(16, 'D5/1.5 E5/.5 F5/1 E5/1 D5/1.5 C5/.5 D5/2 Bb4/1.5 C5/.5 D5/1 G4/1'), 0.48, 0.1));
  // Held breath: an open A major chord hangs over two silent beats.
  melody([{ beat: 28, midi: note('A4'), beats: 4, vel: 0.56 }]);
  chord(28, ['C#4', 'E4'], 4, 0.4);

  // The climb, in octaves.
  const climb = shape(line(32, 'D5/1 E5/.5 F5/.5 A5/2 F5/1 D5/1 F5/1.5 G5/.5 A5/1 G5/1 Bb5/1 G5/1 E5/1 C#5/1'), 0.6, 0.14);
  melody(climb);
  melody(climb.map(n => ({ ...n, midi: n.midi - 12, vel: n.vel - 0.08 })));

  // Verdict, then silence while it rings.
  piano(46, 'D1', 4, 0.74, { held: true, shift: up });
  piano(46, 'D2', 4, 0.74, { held: true, shift: up });
  chord(46, ['D4', 'F4', 'A4', 'D5'], 4, 0.66, { held: true });

  // The room breathes in again.
  chord(50, ['D3', 'A3', 'D4', 'F4'], 10, 0.24, { held: true });
  for (const b of [54, 56, 58]) heartbeat(b, 0.3 + (b - 54) * 0.02);
  s.xiao({
    notes: shape(line(51, 'A4/2.5 G4/.5 F4/1 G4/1 A4/2'), 0.74, 0.16).map(n => ({ t: n.beat * beat, dur: n.beats * beat, midi: n.midi, vel: n.vel })),
    gain: 0.28, pan: -0.3, near: 0.5, far: 0,
  });
  s.zheng({ t: jitter(0.006), midi: 'D3', vel: 0.4, dur: 4.5, pan: 0.3, near: 0.4, far: 0 });
  s.zheng({ t: 6.5 * beat + jitter(0.006), midi: 'A3', vel: 0.38, dur: 4.5, slides: [{ at: 0.9, to: -2, time: 0.35 }], pan: 0.35, near: 0.4, far: 0 });
  s.zheng({ t: 52.5 * beat + jitter(0.006), midi: 'D4', vel: 0.36, dur: 4.5, vib: 0.16, vibAt: 0.3, pan: 0.3, near: 0.4, far: 0 });

  s.reverb(s.near, { seconds: 2.1, damp: 0.3, level: 0.46, preDelay: 0.0045, diffusion: 0 });
  return s;
};

// ─── Night clock: 90 BPM, 4/4, 24 bars (64 s). The night's second piece: woodblock on every
// beat, a rising Shepard tone, drums and guzheng tremolo under an urgent piano line. ───
const composeNightClock = () => {
  const beat = 60 / 90;
  const bar = 4 * beat;
  const s = new Timeline(24 * bar, 6301);
  const at = (b, k = 0) => (b - 1) * bar + k * beat;
  const intensity = curve([[at(1), 0.3], [at(5), 0.6], [at(13), 0.45], [at(15), 1], [at(23), 0.4], [at(25), 0.3]], s.seconds);

  s.drone({ midi: 'D2', gain: 0.1, partials: [1, 0.6, 0.35, 0.2], beatHz: 0.12 });
  s.shepard({ gain: 0.08, octaves: 6, base: 27.5, center: 190, sigma: 1.0, env: t => 0.55 + 0.45 * intensity(t) });

  // The clock never stops. In the climax it ticks in eighths.
  for (let b = 0; b < 96; b += 1) {
    const barNo = Math.floor(b / 4) + 1;
    const k = b % 4;
    s.wood({ t: b * beat + (s.rng() - 0.5) * 0.004, vel: k === 0 ? 1.0 : 0.8, f: k % 2 === 0 ? 1250 : 940, decay: 0.025, pan: k % 2 ? 0.45 : -0.45, dry: 0.9, near: 0.18, stem: 'tick' });
    if (barNo >= 15 && barNo <= 22) s.wood({ t: (b + 0.5) * beat, vel: 0.5, f: 1250, decay: 0.02, pan: -0.15, dry: 0.8, near: 0.12, stem: 'tick' });
  }

  // Drums: a big drum at each section, a 堂鼓 pattern that tightens in the climax.
  for (const b of [1, 5, 15]) s.drum({ t: at(b), vel: 0.7, f: 50, decay: 0.75, skin: 0.4, dry: 0.8, near: 0.25, far: 0.4 });
  const tom = (t, vel) => s.drum({ t, vel: vel * 1.15, f: 92, decay: 0.22, skin: 0.6, dry: 0.9, near: 0.25, far: 0.1, pan: 0.2 });
  tom(at(3), 0.32);
  tom(at(3, 2), 0.28);
  for (let b = 5; b <= 12; b += 1) {
    tom(at(b), 0.5);
    tom(at(b, 2.5), 0.36);
    tom(at(b, 3), 0.42);
  }
  for (let b = 15; b <= 22; b += 1) {
    tom(at(b), 0.62);
    tom(at(b, 1.5), 0.42);
    tom(at(b, 2), 0.52);
    tom(at(b, 3.5), 0.44);
  }
  [3, 3.25, 3.5, 3.75].forEach((k, i) => tom(at(22, k), 0.4 + i * 0.06));
  tom(at(23), 0.4);

  // Guzheng tremolo (摇指), following the harmony.
  const tremolo = (b, bars, name, v0, v1) => {
    const len = bars * bar;
    const plucks = [];
    for (let i = 0; i / 12 < len; i += 1) {
      const u = i / (len * 12);
      plucks.push({ at: Math.max(0, i / 12 + (s.rng() - 0.5) * 0.008), vel: (v0 + (v1 - v0) * u) * (i % 2 ? 0.82 : 1) });
    }
    s.zheng({ t: at(b), midi: name, vel: v0, dur: len + 1.2, plucks, pan: 0.45, gain: 0.19 });
  };
  [[5, 2, 'D4', 0.35, 0.5], [7, 2, 'D4', 0.45, 0.55], [9, 2, 'D4', 0.5, 0.6], [11, 2, 'C#4', 0.55, 0.65],
    [15, 2, 'D5', 0.55, 0.65], [17, 1, 'D5', 0.6, 0.62], [18, 1, 'C#5', 0.6, 0.64], [19, 2, 'D5', 0.6, 0.7],
    [21, 1, 'Eb5', 0.66, 0.7], [22, 1, 'C#5', 0.7, 0.76]].forEach(args => tremolo(...args));

  // Low piano octaves on each change of harmony.
  const octave = (b, low, vel, bars = 1) => {
    s.piano({ t: at(b), midi: note(low), vel, off: at(b + bars) + 0.05, pan: 0 });
    s.piano({ t: at(b) + 0.015, midi: note(low) + 12, vel: vel - 0.04, off: at(b + bars) + 0.05, pan: 0 });
  };
  octave(1, 'D1', 0.5, 2);
  s.piano({ t: at(3), midi: 'D2', vel: 0.36, off: at(5), pan: 0 });
  [[5, 'D1', 2], [7, 'Bb1', 2], [9, 'G1', 2], [11, 'A1', 2]].forEach(([b, low, bars]) => octave(b, low, 0.5, bars));
  s.piano({ t: at(13), midi: 'A1', vel: 0.32, off: at(15), pan: 0 });
  [[15, 'D1'], [16, 'Bb1'], [17, 'G1'], [18, 'A1'], [19, 'D1'], [20, 'Bb1'], [21, 'Eb1'], [22, 'A1']].forEach(([b, low]) => octave(b, low, 0.58));
  s.piano({ t: at(23), midi: 'D2', vel: 0.32, off: at(24), pan: 0 });
  s.piano({ t: at(24), midi: 'A1', vel: 0.3, off: at(25), pan: 0 });

  // The line: the night's motif, hurried, climbing by sequence.
  const motif = (b, text, base, octaveDown = false) => {
    shape(line(0, text), base, 0.1).forEach(n => {
      const t = at(b) + n.beat * beat - 0.006;
      s.piano({ t, midi: n.midi, vel: n.vel, off: t + n.beats * beat + 0.03, near: 0.34, pan: -0.25 });
      if (octaveDown) s.piano({ t: t + 0.004, midi: n.midi - 12, vel: n.vel - 0.08, off: t + n.beats * beat + 0.03, near: 0.34, pan: -0.15 });
    });
  };
  motif(6, 'A4/.5 D5/.5 E5/.5 F5/.5 E5/2', 0.45);
  motif(8, 'Bb4/.5 D5/.5 F5/.5 G5/.5 F5/2', 0.47);
  motif(10, 'Bb4/.5 D5/.5 G5/.5 A5/.5 G5/2', 0.49);
  motif(11, 'C#5/1 E5/1 A5/2 G5/1 E5/1 C#5/1 A4/1', 0.51);
  motif(15, 'A4/.5 D5/.5 E5/.5 F5/.5 E5/1 D5/1 D5/.5 F5/.5 G5/.5 A5/.5 G5/1 F5/1', 0.55, true);
  motif(17, 'G5/.5 A5/.5 Bb5/.5 A5/.5 G5/1 D5/1 E5/.5 F5/.5 E5/.5 C#5/.5 A4/2', 0.57, true);
  motif(19, 'A5/1 F5/1 E5/1 D5/1 D5/1 F5/1 Bb5/2', 0.59, true);
  motif(21, 'Bb5/1 G5/1 Eb5/2 C#5/.5 E5/.5 G5/.5 Bb5/.5 A5/2', 0.61, true);

  // The held breath before the climax.
  s.swell({ end: at(15), dur: 2 * bar, gain: 0.22, from: 200, to: 3500, tone: 'A3' });

  s.reverb(s.near, { seconds: 1.4, damp: 0.4, level: 0.42 });
  s.reverb(s.far, { seconds: 3.5, damp: 0.5, level: 0.35, preDelay: 0.03 });
  return s;
};

// ─── Vote: 120 BPM, 4/4, 28 bars (56 s). Hands go up. Drums from the first beat over a bass
// that never stops moving; the guzheng states the night's motif as a riff; a held breath with
// the drums thinned out; then the riff in piano octaves over sixteenth-note shakers, and a tom
// fill that throws it back to the top. ───
const composeVote = () => {
  const beat = 0.5;
  const bar = 4 * beat;
  const s = new Timeline(28 * bar, 7411);
  const at = (b, k = 0) => (b - 1) * bar + k * beat;
  const sixteenth = (b, i) => at(b) + i * beat / 4;
  const loose = () => (s.rng() - 0.5) * 0.006;

  const CHORDS = {
    Dm: { root: 'D2', minor: true, tones: ['D4', 'F4', 'A4'], riff: 'A4/.5 D5/.5 E5/.5 F5/.5 E5/.5 D5/.5 A4/1' },
    Bb: { root: 'Bb1', minor: false, tones: ['D4', 'F4', 'Bb4'], riff: 'Bb4/.5 D5/.5 F5/.5 G5/.5 F5/.5 D5/.5 Bb4/1' },
    Gm: { root: 'G1', minor: true, tones: ['D4', 'G4', 'Bb4'], riff: 'G4/.5 Bb4/.5 D5/.5 G5/.5 F5/.5 D5/.5 Bb4/1' },
    A: { root: 'A1', minor: false, tones: ['C#4', 'E4', 'A4'], riff: 'A4/.5 C#5/.5 E5/.5 G5/.5 F5/.5 E5/.5 C#5/1' },
    Eb: { root: 'Eb2', minor: false, tones: ['Eb4', 'G4', 'Bb4'], riff: 'G4/.5 Bb4/.5 Eb5/.5 G5/.5 F5/.5 Eb5/.5 Bb4/1' },
  };
  const plan = [
    'Dm', 'Dm', 'Dm', 'Dm',
    'Dm', 'Bb', 'Gm', 'A', 'Dm', 'Bb', 'Eb', 'A',
    'Dm', 'Dm', 'Eb', 'A',
    'Dm', 'Bb', 'Gm', 'A', 'Dm', 'Bb', 'Eb', 'A', 'Gm', 'A',
    'Bb', 'A',
  ];
  const section = b => (b <= 4 ? 'intro' : b <= 12 ? 'a' : b <= 16 ? 'break' : b <= 26 ? 'b' : 'fill');

  // Drums: a low kick, a slap on the backbeat, a shaker, toms for the fills.
  const kick = (t, vel) => s.drum({ t, vel: vel * 0.9, f: 55, decay: 0.17, skin: 0.35, dry: 1, near: 0.2, far: 0.12, stem: 'kick' });
  const slap = (t, vel, pan = 0.12) => {
    s.drum({ t, vel: vel * 0.8, f: 182, decay: 0.1, skin: 0.9, dry: 1, near: 0.25, far: 0.1, pan, stem: 'slap' });
    s.hat({ t, vel: vel * 0.9, f: 2600, decay: 0.07, pan, near: 0.3, stem: 'slap' });
  };
  const tom = (t, vel, f, pan) => s.drum({ t, vel, f, decay: 0.2, skin: 0.6, dry: 0.95, near: 0.25, far: 0.12, pan, stem: 'tom' });
  for (const b of [1, 5, 17]) s.drum({ t: at(b), vel: 0.7, f: 48, decay: 0.8, skin: 0.4, dry: 0.8, near: 0.25, far: 0.4, stem: 'kick' });
  for (let b = 1; b <= 28; b += 1) {
    const sec = section(b);
    const kicks = sec === 'break' ? [0, 6] : sec === 'fill' ? [0, 3, 8] : [0, 3, 8, 10];
    kicks.forEach((i, n) => kick(sixteenth(b, i) + loose(), n === 0 ? 0.85 : 0.68));
    const backbeat = sec === 'break' ? [12] : sec === 'intro' && b <= 2 ? [] : [4, 12];
    backbeat.forEach(i => slap(sixteenth(b, i) + loose(), 0.7));
    const step = sec === 'b' ? 1 : sec === 'break' ? 4 : 2;
    for (let i = 0; i < 16; i += step) {
      const accent = i % 4 === 2 ? 1 : i % 2 ? 0.45 : 0.68;
      s.hat({ t: sixteenth(b, i) + loose(), vel: 0.84 * accent, pan: i % 4 === 2 ? 0.55 : -0.45, stem: 'hat' });
    }
  }
  const fill = (b, from, v0, v1) => {
    for (let i = from; i < 16; i += 1) {
      const u = (i - from) / Math.max(1, 15 - from);
      tom(sixteenth(b, i) + loose(), (v0 + (v1 - v0) * u) * 0.8, 130 - 50 * u, 0.4 - 0.8 * u);
    }
  };
  fill(4, 12, 0.4, 0.55);
  fill(12, 8, 0.4, 0.6);
  fill(16, 0, 0.22, 0.7);
  fill(26, 12, 0.45, 0.6);
  fill(28, 4, 0.45, 0.75);

  // Bass in eighths: root, octave, fifth and the seventh (minor) or octave (major), plucked
  // and doubled softly on the piano. The held breath keeps only low octaves until its last bar.
  const MINOR = [0, 0, 12, 0, 7, 0, 10, 7];
  const MAJOR = [0, 0, 12, 0, 7, 0, 12, 7];
  for (let b = 1; b <= 28; b += 1) {
    const c = CHORDS[plan[b - 1]];
    const root = note(c.root);
    const sec = section(b);
    if (sec === 'break' && b < 16) continue;
    (c.minor ? MINOR : MAJOR).forEach((iv, i) => {
      const t = at(b, i / 2) + loose();
      const ramp = b === 16 ? 0.45 + 0.55 * (i / 7) : sec === 'intro' ? 0.9 : 1;
      const vel = (i === 0 ? 0.62 : i % 2 ? 0.42 : 0.5) * ramp;
      s.pizz({ t, midi: root + iv, vel, dur: 0.32, pan: -0.05, gain: 0.5 });
      s.piano({ t: t + 0.003, midi: root + iv, vel: vel * 0.45, off: t + beat * 0.45, pan: 0, near: 0.15, far: 0, stem: 'bass' });
    });
  }
  for (const [b, low, bars] of [[13, 'D1', 2], [15, 'Eb1', 1]]) {
    s.piano({ t: at(b), midi: low, vel: 0.5, off: at(b + bars) + 0.05, pan: 0, stem: 'bass' });
    s.piano({ t: at(b) + 0.012, midi: note(low) + 12, vel: 0.44, off: at(b + bars) + 0.05, pan: 0, stem: 'bass' });
  }

  // Strings: a chord each bar, short attack so that they pulse with the bar.
  for (let b = 1; b <= 28; b += 1) {
    const sec = section(b);
    if (sec === 'break') continue;
    CHORDS[plan[b - 1]].tones.forEach((name, v) => s.pad({
      t: at(b), dur: bar + 0.05, midi: name, vel: sec === 'b' ? 0.28 : 0.18, pan: [-0.6, 0, 0.6][v], voices: 3, attack: 0.08, release: 0.12,
    }));
  }
  // The held breath: D minor, then E flat against it, then the dominant.
  [[13, 2, ['D3', 'A3', 'D4', 'F4']], [15, 1, ['Eb3', 'G3', 'Bb3', 'Eb4']], [16, 1, ['C#4', 'E4', 'G4', 'A4']]].forEach(([b, bars, notes]) => notes.forEach((name, v) => s.pad({
    t: at(b), dur: bars * bar + 0.05, midi: name, vel: 0.22, pan: [-0.6, -0.2, 0.2, 0.6][v], voices: 3, attack: bars * bar * 0.5, release: 0.4,
  })));

  // The riff: guzheng alone, then in the climax doubled by piano octaves (the last four bars
  // of A'' an octave higher).
  for (let b = 5; b <= 26; b += 1) {
    const sec = section(b);
    if (sec !== 'a' && sec !== 'b') continue;
    const lift = b >= 21 && b <= 24 ? 12 : 0;
    line(0, CHORDS[plan[b - 1]].riff).forEach((n, i) => {
      const t = at(b) + n.beat * beat + loose();
      const vel = i === 0 ? 0.62 : 0.5;
      s.zheng({ t, midi: n.midi + lift, vel: sec === 'b' ? vel * 0.85 : vel, dur: n.beats * beat + 0.04, pan: 0.55, near: 0.25, far: 0.15, gain: 0.67 });
      if (sec === 'b') {
        s.piano({ t: t - 0.004, midi: n.midi + lift, vel: vel - 0.02, off: t + n.beats * beat * 0.9, pan: -0.4, near: 0.3, far: 0.08 });
        s.piano({ t: t + 0.002, midi: n.midi + lift - 12, vel: vel - 0.1, off: t + n.beats * beat * 0.9, pan: -0.25, near: 0.3, far: 0.08 });
      }
    });
  }
  // Piano stabs on the offbeats while the guzheng has the riff alone.
  for (let b = 5; b <= 12; b += 1) {
    for (const k of [1.5, 3.5]) {
      CHORDS[plan[b - 1]].tones.forEach((name, v) => s.piano({ t: at(b, k) + v * 0.006 + loose(), midi: name, vel: 0.36 - v * 0.02, off: at(b, k) + beat * 0.35, pan: -0.35, near: 0.25, far: 0.08, stem: 'stab' }));
    }
  }

  s.swell({ end: at(17), dur: 2 * bar, gain: 0.2, from: 200, to: 3500, tone: 'A3' });
  s.swell({ end: s.seconds, dur: bar, gain: 0.14, from: 300, to: 3000 });

  s.reverb(s.near, { seconds: 1.3, damp: 0.42, level: 0.4 });
  s.reverb(s.far, { seconds: 3, damp: 0.5, level: 0.4, preDelay: 0.03 });
  return s;
};

const track = (file, seconds, build, masterOpts) => ({
  file,
  seconds,
  build,
  compose: () => build().master(masterOpts),
  masterOpts,
});

export const GAME_TRACKS = {
  night: track('game-night-raw.wav', 96, composeNight, { targetLufs: -21, speechCutDb: -2.5, topHz: 5500, topDb: -4 }),
  'night-clock': track('game-night-clock-raw.wav', 64, composeNightClock, { targetLufs: -19.5, speechCutDb: -3, topHz: 5500, topDb: -4 }),
  day: track('game-day-raw.wav', 48, composeDay, { targetLufs: -21, speechCutDb: -3.5, topHz: 4200, topDb: 1.5 }),
  vote: track('game-vote-raw.wav', 56, composeVote, { targetLufs: -19.5, speechCutDb: -3, topHz: 5500, topDb: -3 }),
};

/** 16-bit stereo WAV of the loop body followed by LOOP_PAD_SEC of wrapped audio. */
const encodeWav = ([left, right]) => {
  const frames = left.length + Math.round(LOOP_PAD_SEC * SR);
  const wav = Buffer.alloc(44 + frames * 4);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + frames * 4, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(SR, 24); wav.writeUInt32LE(SR * 4, 28); wav.writeUInt16LE(4, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(frames * 4, 40);
  for (let i = 0; i < frames; i += 1) {
    const k = i % left.length;
    wav.writeInt16LE(Math.round(clamp(left[k], -1, 1) * 32767), 44 + i * 4);
    wav.writeInt16LE(Math.round(clamp(right[k], -1, 1) * 32767), 46 + i * 4);
  }
  return wav;
};

const main = () => {
  const outDir = process.argv[2];
  if (!outDir) {
    console.error('Usage: compose-game-bgm.mjs <out-dir>');
    process.exit(1);
  }
  mkdirSync(outDir, { recursive: true });
  const only = process.env.BGM_ONLY;
  for (const [key, { file, seconds, build, masterOpts }] of Object.entries(GAME_TRACKS)) {
    if (only && only !== key) continue;
    const started = Date.now();
    const timeline = build();
    if (process.env.BGM_METER) {
      for (const { stem, lufs, share } of timeline.meterReport()) {
        console.log(`  ${key.padEnd(5)} ${stem.padEnd(9)} ${lufs.toFixed(1).padStart(6)} LUFS while playing, ${(share * 100).toFixed(0).padStart(3)}% of the loop`);
      }
    }
    if (process.env.BGM_NOTES) writeFileSync(join(process.env.BGM_NOTES, `${key}-notes.json`), JSON.stringify(timeline.notes));
    const body = timeline.master(masterOpts);
    writeFileSync(join(outDir, file), encodeWav(body));
    console.log(`[synth] ${file} (${seconds}s loop, ${integratedLoudness(body).toFixed(1)} LUFS, ${((Date.now() - started) / 1000).toFixed(1)}s)`);
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
