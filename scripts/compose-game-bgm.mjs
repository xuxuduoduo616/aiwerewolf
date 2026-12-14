#!/usr/bin/env node
/**
 * Procedural composer for the in-match soundtrack (Night / Day / Vote).
 *
 * Every timbre is synthesized here: no General MIDI bank, no samples, no
 * dependencies. The output is deterministic, so a rebuild gives the same audio.
 *
 * Shared world: a D pedal darkened by its Phrygian second (Eb) and its tritone
 * (Ab). No phrase resolves and no major triad is ever stated.
 *
 * Looping: all voices, LFOs and reverb are rendered on a circular timeline, so
 * the body is periodic by construction. Each WAV holds the body plus LOOP_PAD_SEC
 * of wrapped audio. The player loops any window that is exactly one body long
 * (`GAME_BGM_LOOP` in src/services/gameBgmEngine.ts), which hides the padding
 * that MP3 encoders add at both ends.
 *
 * Usage: node scripts/compose-game-bgm.mjs <out-dir>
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

// MIDI note names used by the scores.
const D1 = 26, D2 = 38, Eb2 = 39, Ab2 = 44, A2 = 45, Bb2 = 46;
const C3 = 48, Db3 = 49, D3 = 50, Eb3 = 51, E3 = 52, G3 = 55, Ab3 = 56, A3 = 57, Bb3 = 58, B3 = 59;
const C4 = 60, D4 = 62, Eb4 = 63, A5 = 81, Bb5 = 82, Eb5 = 75, D5 = 74;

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

/** Raised-cosine swell: 0 → 1 at `peak` (0..1 of the duration) → 0. */
const swell = (u, peak = 0.5) => {
  const x = u < peak ? u / peak : (1 - u) / (1 - peak);
  return 0.5 - 0.5 * Math.cos(Math.PI * clamp(x, 0, 1));
};

/** Stereo circular timeline with a dry bus and a reverb send. */
class Timeline {
  constructor(seconds, seed) {
    this.seconds = seconds;
    this.n = Math.round(seconds * SR);
    this.dry = [new Float64Array(this.n), new Float64Array(this.n)];
    this.wet = [new Float64Array(this.n), new Float64Array(this.n)];
    this.rng = createRng(seed);
  }

  noise() { return this.rng() * 2 - 1; }

  /** Snap a frequency so that a whole number of cycles fits the loop. */
  snap(freq) { return Math.max(1, Math.round(freq * this.seconds)) / this.seconds; }

  /** Render `gen(timeSec, u)` at `t`, wrapping past the loop end. */
  voice({ t, dur, gain = 1, pan = 0, panTo = pan, send = 0.3 }, gen) {
    const count = Math.round(dur * SR);
    const start = Math.round(t * SR);
    for (let i = 0; i < count; i += 1) {
      const u = i / count;
      const x = gen(i / SR, u) * gain;
      const angle = (clamp(pan + (panTo - pan) * u, -1, 1) + 1) * Math.PI / 4;
      const l = x * Math.cos(angle);
      const r = x * Math.sin(angle);
      const k = (start + i) % this.n;
      this.dry[0][k] += l * (1 - send * 0.5);
      this.dry[1][k] += r * (1 - send * 0.5);
      this.wet[0][k] += l * send;
      this.wet[1][k] += r * send;
    }
  }

  /** Endless pedal: beating partials, each breathing at its own slow rate. */
  drone({ midi, gain, partials = [1, 0.55, 0.34, 0.2, 0.12, 0.07], beatHz = 0.11, envelope = () => 1 }) {
    const f0 = hz(midi);
    partials.forEach((amp, i) => {
      for (const side of [-1, 1]) {
        const f = this.snap(f0 * (i + 1) + side * beatHz * (1 + i * 0.6));
        const lfo = this.snap(0.03 + this.rng() * 0.07);
        const phase = this.rng() * TAU;
        const lfoPhase = this.rng() * TAU;
        this.voice({ t: 0, dur: this.seconds, gain: gain * amp * 0.5, pan: side * 0.12 * i, send: 0.12 }, (s, u) => (
          Math.sin(TAU * f * s + phase) * (0.68 + 0.32 * Math.sin(TAU * lfo * s + lfoPhase)) * envelope(u)
        ));
      }
    });
  }

  /** Shadowy bowed section. `tremolo` is the depth, `glide` bends the pitch in semitones. */
  strings({ midi, t, dur, gain, pan = 0, send = 0.6, cutoff = 850, tremolo = 0.8, peak = 0.55, glide = 0, players = 5 }) {
    for (let p = 0; p < players; p += 1) {
      const f = hz(midi + (this.rng() - 0.5) * 0.22);
      const lp = new Biquad('lp', cutoff * (0.85 + this.rng() * 0.3), 0.8);
      const lp2 = new Biquad('lp', cutoff * 1.6, 0.6);
      const hp = new Biquad('hp', f * 0.8, 0.7);
      let rate = 9 + this.rng() * 4;
      let bow = this.rng();
      let phase = this.rng();
      this.voice({ t: t + this.rng() * 0.06, dur, gain: gain / players, pan: pan + (p / (players - 1 || 1) - 0.5) * 0.7, send }, (s, u) => {
        const dt = f * 2 ** (glide * u / 12) / SR;
        phase += dt;
        if (phase >= 1) phase -= 1;
        // Band-limited (polyBLEP) saw.
        let saw = 2 * phase - 1;
        if (phase < dt) { const x = phase / dt; saw -= x + x - x * x - 1; }
        else if (phase > 1 - dt) { const x = (phase - 1) / dt; saw -= x * x + x + x + 1; }
        bow += rate / SR;
        if (bow >= 1) { bow -= 1; rate = 9 + this.rng() * 4; }
        const trem = 1 - tremolo * (0.5 + 0.5 * Math.cos(TAU * bow));
        return lp2.run(lp.run(hp.run(saw + this.noise() * 0.1))) * trem * swell(u, peak);
      });
    }
  }

  /** Glassy bowed harmonic: thin, cold and a semitone away from its neighbour. */
  glass({ midi, t, dur, gain, pan = 0, send = 0.85 }) {
    const f = hz(midi);
    const wobble = 0.13 + this.rng() * 0.15;
    const phase = this.rng() * TAU;
    this.voice({ t, dur, gain, pan, send }, (s, u) => (
      Math.sin(TAU * f * s + 0.9 * Math.sin(TAU * wobble * s + phase)) * swell(u, 0.6)
      * (0.75 + 0.25 * Math.sin(TAU * 5.3 * s + phase))
    ));
  }

  /** Breathy low xiao: more air than tone, sagging flat at the end of the breath. */
  xiao({ midi, t, dur, gain, pan = 0, from = 0, send = 0.7 }) {
    const f = hz(midi);
    const tone = new Biquad('bp', f, 14);
    const air = new Biquad('bp', f * 2.6, 1.1);
    let phase = 0;
    this.voice({ t, dur, gain, pan, send }, (s, u) => {
      const scoop = from * Math.exp(-s * 5);
      const sag = u > 0.7 ? -0.55 * ((u - 0.7) / 0.3) ** 2 : 0;
      const vibrato = 0.12 * clamp((s - 1.2) / 1.5, 0, 1) * Math.sin(TAU * 4.1 * s);
      phase += TAU * f * 2 ** ((scoop + sag + vibrato) / 12) / SR;
      const n = this.noise();
      const body = Math.sin(phase) * 0.34 + Math.sin(2 * phase) * 0.05;
      return (body + tone.run(n) * 1.3 + air.run(n) * 0.16) * swell(u, 0.32);
    });
  }

  /** Low silk string (guqin register): dark Karplus-Strong with an optional left-hand slide. */
  pluck({ midi, t, gain, dur = 6, pan = 0, slide = 0, slideAt = 0.5, dark = 0.5, send = 0.45 }) {
    const f = hz(midi);
    const size = Math.ceil(SR / f * 2) + 8;
    const line = new Float64Array(size);
    const soft = new Biquad('lp', 900, 0.6);
    const burst = Math.round(SR / f);
    const loss = 10 ** (-3 / (f * dur * 0.9));
    let last = 0;
    let w = 0;
    this.voice({ t, dur, gain, pan, send }, (s, u) => {
      const bend = slide * 0.5 * (1 - Math.cos(Math.PI * clamp((s - slideAt) / 0.5, 0, 1)));
      const len = SR / (f * 2 ** (bend / 12)) - dark;
      const at = (w - len + size * 2) % size;
      const i0 = Math.floor(at);
      const frac = at - i0;
      const x = line[i0] * (1 - frac) + line[(i0 + 1) % size] * frac;
      const filtered = x * (1 - dark) + last * dark;
      last = x;
      const excite = w < burst ? soft.run(this.noise()) * 2.2 : 0;
      const y = filtered * loss + excite;
      line[w % size] = y;
      w += 1;
      return y * (1 - u) ** 0.6;
    });
  }

  /** Chest-level thump. Light saturation keeps it audible on laptop speakers. */
  thump({ t, gain, f0 = 92, f1 = 43, decay = 0.17, pan = 0, send = 0.12, skin = 0.12 }) {
    const lp = new Biquad('lp', 420, 0.7);
    let phase = 0;
    this.voice({ t, dur: decay * 6, gain, pan, send }, (s, u) => {
      phase += TAU * (f1 + (f0 - f1) * Math.exp(-s * 26)) / SR;
      const attack = clamp(s / 0.004, 0, 1);
      const tone = Math.tanh(Math.sin(phase) * Math.exp(-s / decay) * 2.1) * 0.72;
      return (tone + lp.run(this.noise()) * skin * Math.exp(-s / 0.03)) * attack * (1 - u);
    });
  }

  heartbeat(t, gain, gap = 0.27) {
    this.thump({ t, gain });
    this.thump({ t: t + gap, gain: gain * 0.62, f0: 78, f1: 39, decay: 0.13 });
  }

  /** Large slack drum heard from the back of a hall. */
  drum({ t, gain, f = 54, pan = 0, send = 0.42 }) {
    const lp = new Biquad('lp', 620, 0.6);
    const modes = [[1, 1, 0.5], [1.59, 0.42, 0.28], [2.14, 0.24, 0.2], [2.65, 0.12, 0.13]];
    this.voice({ t, dur: 2.4, gain, pan, send }, (s, u) => {
      const drop = 1 + 0.55 * Math.exp(-s * 30);
      let x = lp.run(this.noise()) * 0.5 * Math.exp(-s / 0.035);
      for (const [ratio, amp, decay] of modes) {
        x += Math.sin(TAU * f * ratio * s * drop) * amp * Math.exp(-s / decay);
      }
      return Math.tanh(x) * clamp(s / 0.003, 0, 1) * (1 - u);
    });
  }

  /** Low bronze: inharmonic partials. `reverse` turns the decay into an inhale. */
  gong({ t, gain, f = 61, dur = 9, pan = 0, reverse = false, send = 0.6 }) {
    const modes = [1, 1.48, 2.03, 2.71, 3.42, 4.17, 5.31].map((ratio, i) => ({
      f: f * ratio * (1 + (this.rng() - 0.5) * 0.012),
      amp: 0.5 / (1 + i * 0.75),
      decay: dur * 0.34 / (1 + i * 0.42),
      phase: this.rng() * TAU,
    }));
    this.voice({ t, dur, gain, pan, send }, (s, u) => {
      const age = reverse ? dur - s : s;
      let x = 0;
      for (const m of modes) x += Math.sin(TAU * m.f * s + m.phase) * m.amp * Math.exp(-age / m.decay);
      return x * (reverse ? clamp((dur - s) / 0.03, 0, 1) * clamp(s / 0.5, 0, 1) : clamp(s / 0.012, 0, 1) * (1 - u));
    });
  }

  /** Sleeve against a wall: a short brush of filtered air that moves across the room. */
  rustle({ t, gain, dur = 0.9, pan = -0.6, panTo = 0.4, freq = 950 }) {
    const bp = new Biquad('bp', freq, 0.9);
    const lp = new Biquad('lp', 2200, 0.7);
    const flutter = 6 + this.rng() * 5;
    this.voice({ t, dur, gain, pan, panTo, send: 0.5 }, (s, u) => (
      lp.run(bp.run(this.noise())) * swell(u, 0.35) * (0.6 + 0.4 * Math.sin(TAU * flutter * s))
    ));
  }

  /** Cold air leaking through the hall. */
  wind({ gain, low = 190, high = 430 }) {
    const turn = this.snap(0.045);
    const breath = this.snap(0.08);
    for (const pan of [-0.7, 0.7]) {
      const bp = new Biquad('bp', low, 1.4);
      const offset = pan > 0 ? 1.9 : 0;
      let i = 0;
      // Overlap the ends by one second so the noise itself also loops cleanly.
      this.voice({ t: 0, dur: this.seconds + 1, gain, pan, send: 0.3 }, s => {
        if (i % 64 === 0) bp.set('bp', low + (high - low) * (0.5 + 0.5 * Math.sin(TAU * turn * s + offset)), 1.4);
        i += 1;
        const edge = Math.min(1, s, this.seconds + 1 - s);
        return bp.run(this.noise()) * Math.sin(edge * Math.PI / 2) * (0.6 + 0.4 * Math.sin(TAU * breath * s + offset));
      });
    }
  }

  /** Dark 8-line feedback network, run twice so that the tail wraps into the loop start. */
  reverb({ seconds, damp, level, preDelay = 0.03 }) {
    const lengths = [1433, 1801, 2137, 2473, 2879, 3253, 3643, 4001];
    const lines = lengths.map(n => new Float64Array(n));
    const gains = lengths.map(n => 10 ** (-3 * n / (seconds * SR)));
    const low = new Float64Array(8);
    const out = new Float64Array(8);
    const offset = Math.round(preDelay * SR);
    for (let pass = 0; pass < 2; pass += 1) {
      for (let i = 0; i < this.n; i += 1) {
        const at = pass * this.n + i;
        const src = (i - offset + this.n) % this.n;
        let sum = 0;
        for (let k = 0; k < 8; k += 1) {
          const x = lines[k][at % lengths[k]];
          low[k] = x * (1 - damp) + low[k] * damp;
          out[k] = low[k] * gains[k];
          sum += out[k];
        }
        for (let k = 0; k < 8; k += 1) {
          lines[k][at % lengths[k]] = out[k] - sum * 0.25 + this.wet[k % 2][src] * 0.5;
        }
        if (pass === 1) {
          this.dry[0][i] += (out[0] + out[2] - out[4] + out[6]) * level;
          this.dry[1][i] += (out[1] - out[3] + out[5] + out[7]) * level;
        }
      }
    }
  }

  /** Voice-safe tone shaping, then loudness. Filters are pre-rolled so the loop stays periodic. */
  master({ targetLufs, ceilingDb = -2.5, speechCutDb = -4, subDb = -6, topHz = 4200 }) {
    for (const ch of this.dry) {
      const chain = [
        new Biquad('hp', 32, 0.7),
        // Keep the sub as a pressure, not a boom: most players listen on small speakers.
        new Biquad('peak', 58, 0.5, subDb),
        new Biquad('peak', 1900, 0.7, speechCutDb),
        new Biquad('hs', topHz, 0.7, -8),
      ];
      const src = Float64Array.from(ch);
      for (let i = this.n - SR * 2; i < this.n * 2; i += 1) {
        let x = src[i % this.n];
        for (const f of chain) x = f.run(x);
        if (i >= this.n) ch[i - this.n] = x;
      }
    }
    const ceiling = 10 ** (ceilingDb / 20);
    // The limiter lowers loudness slightly, so converge on the target.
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

// ─── Night: creeping dread. No meter, long gaps, something moving in the dark. ───
const composeNight = () => {
  const s = new Timeline(80, 1301);
  s.drone({ midi: D1, gain: 0.3, partials: [0.8, 1, 0.5, 0.34, 0.16, 0.1], beatHz: 0.07 });
  // The Phrygian second seeps in under the pedal and withdraws again.
  s.drone({ midi: Eb2, gain: 0.14, partials: [1, 0.4, 0.16], beatHz: 0.09, envelope: u => swell((u * 2) % 1) ** 2 });
  s.wind({ gain: 0.42 });

  // Uneven heartbeat: never often enough to become a groove.
  for (const t of [1.2, 9.6, 19.4, 27.1, 37.9, 45.2, 52.0, 63.3, 72.1]) s.heartbeat(t, 0.4, 0.34);

  s.gong({ t: 0.2, gain: 0.4, f: 58 });
  s.gong({ t: 47.5, gain: 0.3, f: 54, pan: 0.3 });
  s.gong({ t: 24, gain: 0.26, f: 65, dur: 7, reverse: true, pan: -0.3 });

  // Distant tremolo clusters, always a semitone or a tritone apart.
  for (const [t, dur, notes, gain] of [
    [5, 14, [Ab3, A3], 0.46],
    [22, 13, [D3, Ab3, Eb4], 0.46],
    [38, 15, [A3, Bb3, E3], 0.5],
    [57, 16, [Ab3, G3, Db3], 0.52],
  ]) notes.forEach((midi, i) => s.strings({ midi, t: t + i * 1.1, dur, gain, pan: (i - 1) * 0.45, send: 0.85, cutoff: 1250, glide: -0.35 }));

  s.glass({ midi: A5, t: 31, dur: 9, gain: 0.044, pan: -0.5 });
  s.glass({ midi: Bb5, t: 33, dur: 9, gain: 0.04, pan: 0.5 });
  s.glass({ midi: Eb5, t: 68, dur: 10, gain: 0.04, pan: 0.2 });

  s.xiao({ midi: D4, t: 14.5, dur: 5.2, gain: 0.32, pan: -0.35, from: -0.8 });
  s.xiao({ midi: Eb4, t: 41.5, dur: 4.2, gain: 0.28, pan: 0.4, from: 0.7 });
  s.xiao({ midi: Ab3, t: 66.5, dur: 6, gain: 0.34, pan: -0.2, from: 1 });

  s.pluck({ midi: D2, t: 2.6, gain: 0.42, pan: -0.25 });
  s.pluck({ midi: Ab2, t: 11.8, gain: 0.34, pan: 0.3, slide: -1, slideAt: 0.9 });
  s.pluck({ midi: Eb3, t: 28.4, gain: 0.26, pan: 0.15, slide: -1, slideAt: 0.7 });
  s.pluck({ midi: D2, t: 44.1, gain: 0.4, pan: -0.3 });
  s.pluck({ midi: Db3, t: 55.2, gain: 0.26, pan: 0.35 });
  s.pluck({ midi: Ab2, t: 74.6, gain: 0.32, pan: -0.1, slide: -1, slideAt: 1 });

  // Footfalls that cross the room, hesitate, then stop.
  [[34.0, -0.8], [34.9, -0.6], [35.9, -0.35], [37.4, 0], [58.9, 0.8], [59.7, 0.6], [61.2, 0.45]].forEach(([t, pan]) => {
    s.thump({ t, gain: 0.17, f0: 130, f1: 74, decay: 0.05, pan, send: 0.5, skin: 0.5 });
  });
  s.rustle({ t: 21.2, gain: 0.4, pan: 0.8, panTo: 0.2 });
  s.rustle({ t: 36.3, gain: 0.44, pan: -0.4, panTo: 0.1, dur: 1.2 });
  s.rustle({ t: 61.9, gain: 0.36, pan: 0.4, panTo: -0.3 });

  s.reverb({ seconds: 5.2, damp: 0.5, level: 0.75 });
  return s.master({ targetLufs: -21, topHz: 3200 });
};

// ─── Day: cold suspicion. A measured pulse, one unanswered question at a time. ───
const composeDay = () => {
  const beat = 1.2; // 50 BPM, 60 beats
  const s = new Timeline(60 * beat, 2207);
  s.drone({ midi: D2, gain: 0.15, partials: [1, 0.5, 0.22, 0.12], beatHz: 0.05 });

  // Restrained interrogation pulse. Skipped beats leave holes that never fall in the same place.
  const skipped = new Set([9, 14, 22, 29, 35, 43, 50, 59]);
  for (let b = 0; b < 60; b += 1) {
    if (skipped.has(b)) continue;
    const accent = b % 5 === 0;
    s.thump({ t: b * beat, gain: accent ? 0.3 : 0.19, f0: 84, f1: 55, decay: accent ? 0.16 : 0.1, skin: 0.06 });
    if (accent) s.pluck({ midi: b % 20 === 15 ? Eb2 : D2, t: b * beat, gain: 0.3, dur: 4, dark: 0.55, send: 0.22 });
  }

  // Cold held strings. One voice moves at a time and the chord never settles.
  [
    [D3, A3], [D3, Ab3], [Db3, A3], [D3, Bb3, E3], [C3, Ab3], [Eb3, A3],
  ].forEach((notes, bar) => notes.forEach((midi, i) => {
    s.strings({ midi, t: bar * 10 * beat - (bar ? 1 : 0) + i * 0.7 + (bar ? 0 : 0.1), dur: 13.5, gain: 0.36, pan: i ? 0.4 : -0.4, tremolo: 0.18, cutoff: 900, send: 0.45, peak: 0.45 });
  }));

  // Two-note questions on low silk strings, rising by a semitone or a tritone.
  for (const [b, first, second, pan] of [
    [6, D3, Eb3, -0.4], [16, Ab2, D3, 0.35], [26, A2, Bb2, -0.3],
    [33, Eb3, D3, 0.4], [41, D3, Ab3, -0.35], [52, Bb2, A2, 0.3],
  ]) {
    s.pluck({ midi: first, t: b * beat + 0.6, gain: 0.46, dur: 3.2, pan, send: 0.35 });
    s.pluck({ midi: second, t: b * beat + 1.5, gain: 0.42, dur: 4.5, pan, slide: -0.4, slideAt: 1, send: 0.4 });
  }

  // A glance across the table.
  s.glass({ midi: D5, t: 17, dur: 7, gain: 0.036, pan: 0.5 });
  s.glass({ midi: Eb5, t: 18.5, dur: 7, gain: 0.032, pan: -0.5 });
  s.glass({ midi: A5, t: 55, dur: 8, gain: 0.03, pan: -0.3 });
  s.xiao({ midi: A3, t: 45.5, dur: 4.5, gain: 0.22, pan: 0.45, from: -0.6 });
  s.gong({ t: 36, gain: 0.2, f: 69, dur: 7, pan: -0.2 });

  s.reverb({ seconds: 2.6, damp: 0.42, level: 0.6 });
  return s.master({ targetLufs: -21, speechCutDb: -5, topHz: 3600 });
};

// ─── Vote: suffocating countdown. Straight pulses that tighten, stop dead, and start again. ───
const composeVote = () => {
  const beat = 0.8; // 75 BPM, 60 beats
  const s = new Timeline(60 * beat, 3301);
  const at = b => b * beat;
  const tight = b => (b >= 16 && b < 30) || (b >= 32 && b < 46);

  s.drone({ midi: D1, gain: 0.22, partials: [0.6, 1, 0.5, 0.3, 0.14], beatHz: 0.16 });

  for (let b = 0; b < 60; b += 1) {
    // Beats 30-31 and 46-49 are the held breaths.
    if (b === 30 || b === 31 || (b >= 46 && b < 50)) continue;
    if (tight(b) || b % 2 === 0) s.heartbeat(at(b), tight(b) ? 0.42 : 0.4, 0.22);
  }

  // Low bowed ostinato grinding between D and its Phrygian second, strictly even.
  for (let b = 16; b < 46; b += 0.5) {
    if (!tight(b)) continue;
    const eighth = (b * 2) % 8;
    const late = b >= 32;
    s.strings({
      midi: eighth === 6 ? Eb2 : eighth === 7 && late ? Ab2 : D2,
      t: at(b), dur: 0.36, players: 3, gain: (late ? 0.95 : 0.7) * (b % 1 === 0 ? 1 : 0.7),
      tremolo: 0, cutoff: late ? 900 : 700, send: 0.2, peak: 0.18,
    });
  }

  for (const b of [0, 8, 16, 20, 24, 28, 32, 34, 36, 38, 40, 42, 44, 45]) {
    s.drum({ t: at(b), gain: b >= 32 ? 0.52 : 0.4, f: b % 8 === 4 ? 49 : 54, pan: b % 4 === 2 ? 0.25 : -0.1 });
  }

  // The vice: a cluster that climbs by semitones and never reaches a chord.
  [[0, 17, [D3, Ab3]], [14, 17, [Eb3, A3]], [32, 8, [Ab3, A3]], [37, 7, [A3, Bb3]], [41, 5.8, [Bb3, B3, C4]]].forEach(([b, beats, notes]) => {
    notes.forEach((midi, i) => s.strings({
      midi, t: at(b), dur: at(beats), gain: b >= 32 ? 0.75 : 0.5, pan: i ? 0.45 : -0.45,
      cutoff: 950 + b * 14, peak: 0.86, glide: b >= 32 ? 0.6 : 0.2, send: 0.45, tremolo: 0.85,
    }));
  });

  // Verdict strike into silence, then the room inhales back to the first beat.
  s.drum({ t: at(46), gain: 0.75, f: 44, send: 0.7 });
  s.gong({ t: at(46), gain: 0.5, f: 55, dur: 7 });
  s.gong({ t: at(30), gain: 0.3, f: 62, dur: 4 });
  s.gong({ t: at(54), gain: 0.4, f: 58, dur: at(6), reverse: true });
  s.gong({ t: 0.02, gain: 0.34, f: 58, dur: 6 });
  s.glass({ midi: Bb5, t: at(44), dur: 6, gain: 0.036, pan: 0.4 });
  s.glass({ midi: A5, t: at(45), dur: 6, gain: 0.036, pan: -0.4 });
  s.pluck({ midi: D2, t: at(0), gain: 0.36 });
  s.pluck({ midi: Ab2, t: at(6), gain: 0.28, pan: 0.3, slide: -1, slideAt: 0.6 });
  s.pluck({ midi: Eb2, t: at(52), gain: 0.34, pan: -0.2 });

  s.reverb({ seconds: 2.2, damp: 0.45, level: 0.55 });
  return s.master({ targetLufs: -19.5, topHz: 3600 });
};

export const GAME_MOVEMENTS = {
  night: { file: 'game-night-raw.wav', seconds: 80, compose: composeNight },
  day: { file: 'game-day-raw.wav', seconds: 72, compose: composeDay },
  vote: { file: 'game-vote-raw.wav', seconds: 48, compose: composeVote },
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
  for (const { file, seconds, compose } of Object.values(GAME_MOVEMENTS)) {
    const body = compose();
    writeFileSync(join(outDir, file), encodeWav(body));
    console.log(`[synth] ${file} (${seconds}s loop, ${integratedLoudness(body).toFixed(1)} LUFS)`);
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
