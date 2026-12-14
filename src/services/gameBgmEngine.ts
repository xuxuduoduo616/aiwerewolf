import { GamePhase } from '../types';

export type MatchBgmMovement = 'night' | 'day' | 'vote' | 'epilogue';

/**
 * /assets/* is served as immutable for a year, so raise `v` whenever the match tracks are rebuilt.
 * Without it, returning players keep the old audio.
 */
export const GAME_BGM_SOURCES: Record<MatchBgmMovement, string> = {
  night: '/assets/bgm/game-night-bgm.mp3?v=2',
  day: '/assets/bgm/game-day-bgm.mp3?v=2',
  vote: '/assets/bgm/game-vote-bgm.mp3?v=2',
  epilogue: '/assets/bgm/hongchen-kezhan.mp3',
};

/**
 * Loop windows in seconds. The generated tracks are periodic and carry 0.5s of wrapped audio
 * after the body, so any window that is exactly one body long repeats seamlessly, whatever
 * padding the MP3 encoder added. The lengths must match scripts/compose-game-bgm.mjs.
 */
export const GAME_BGM_LOOP: Partial<Record<MatchBgmMovement, { start: number; end: number }>> = {
  night: { start: 0.25, end: 80.25 },
  day: { start: 0.25, end: 72.25 },
  vote: { start: 0.25, end: 48.25 },
};

export const resolveMatchBgmMovement = (phase: GamePhase): MatchBgmMovement | null => {
  switch (phase) {
    case GamePhase.NIGHT_START:
    case GamePhase.NIGHT_WEREWOLVES:
    case GamePhase.NIGHT_SEER:
    case GamePhase.NIGHT_WITCH:
      return 'night';
    case GamePhase.DAY_ANNOUNCE:
    case GamePhase.DAY_DISCUSSION:
      return 'day';
    case GamePhase.DAY_VOTING:
    case GamePhase.DAY_HUNTER_CHECK:
    case GamePhase.DAY_HUNTER_SHOT:
      return 'vote';
    case GamePhase.GAME_OVER:
      return 'epilogue';
    default:
      return null;
  }
};

const MOVEMENT_GAIN: Record<MatchBgmMovement, number> = {
  night: 0.48,
  day: 0.46,
  vote: 0.48,
  epilogue: 0.34,
};

export const CROSSFADE_SEC = 0.9;
export const STOP_FADE_SEC = 0.35;
const SILENCE = 0.0001;
const CURVE_STEPS = 32;

export interface GameBgmMix {
  /** Player volume, 0..1. */
  volume: number;
  speechDucked: boolean;
  overlayActive: boolean;
  isPaused: boolean;
  urgentVote: boolean;
}

export interface GameBgmMixTarget {
  gain: number;
  gainTau: number;
  lowpassHz: number;
  carveDb: number;
}

/** Bus settings for the current match state. Overlay beats speech, and speech beats pause. */
export const resolveGameBgmMix = (mix: GameBgmMix): GameBgmMixTarget => {
  const volume = Math.max(0, Math.min(1, mix.volume));
  const target = (duck: number, gainTau: number, lowpassHz: number, carveDb: number): GameBgmMixTarget => ({
    gain: Math.max(SILENCE, volume * duck), gainTau, lowpassHz, carveDb,
  });
  if (mix.overlayActive) return target(0.12, 0.09, 900, -6);
  if (mix.speechDucked) return target(0.26, 0.09, 980, -5.5);
  if (mix.isPaused) return target(0.45, 0.24, 2400, -2);
  return target(1, 0.24, 18000, 0);
};

interface Bus {
  carve: BiquadFilterNode;
  lowpass: BiquadFilterNode;
  master: GainNode;
}

interface Voice {
  movement: MatchBgmMovement;
  source: AudioBufferSourceNode;
  gain: GainNode;
  level: number;
  /** Context time at which `offset` was heard. */
  startedAt: number;
  offset: number;
  fadeInEnd: number;
}

export interface GameBgmEngineDeps {
  getContext: () => AudioContext | null;
  loadBuffer: (ctx: AudioContext, src: string) => Promise<AudioBuffer>;
}

/**
 * Owns every audio node of the match soundtrack.
 *
 * `setMovement` records what should be heard and may be called at any rate. Only the latest
 * request can start a track, so a slow decode never brings back an outdated phase, and at most
 * one track is live while the previous ones fade out on the audio clock.
 */
export class GameBgmEngine {
  private desired: MatchBgmMovement | null = null;
  private request = 0;
  private pendingMovement: MatchBgmMovement | null = null;
  private voice: Voice | null = null;
  private bus: Bus | null = null;
  private ctx: AudioContext | null = null;
  private offsets: Partial<Record<MatchBgmMovement, number>> = {};
  private mix: GameBgmMix = {
    volume: 1, speechDucked: false, overlayActive: false, isPaused: false, urgentVote: false,
  };

  constructor(private readonly deps: GameBgmEngineDeps) {}

  get activeMovement(): MatchBgmMovement | null {
    return this.voice?.movement ?? null;
  }

  /** Decode ahead of time so that a phase change starts its track at once. */
  prepare(movements: readonly MatchBgmMovement[]): void {
    const ctx = this.deps.getContext();
    if (!ctx) return;
    for (const movement of movements) {
      void this.deps.loadBuffer(ctx, GAME_BGM_SOURCES[movement]).catch(() => undefined);
    }
  }

  setMovement(next: MatchBgmMovement | null): void {
    const previous = this.desired;
    this.desired = next;
    // A new vote always builds up from its first beat. Mute and unmute keep the position.
    if (next && previous && next !== previous && next === 'vote') delete this.offsets.vote;
    if (!next) {
      this.cancelPending();
      this.stopVoice(STOP_FADE_SEC);
      return;
    }
    this.sync();
  }

  /**
   * Bring the sound in line with the requested movement. Call it again after a user gesture or
   * when the tab returns, because browsers suspend the context without telling the page why.
   */
  sync(): void {
    const movement = this.desired;
    if (!movement) return;
    const ctx = this.deps.getContext();
    if (!ctx) return;
    if (ctx.state !== 'running') void ctx.resume().catch(() => undefined);
    if (this.voice?.movement === movement && this.ctx === ctx) {
      this.cancelPending();
      return;
    }
    if (this.pendingMovement === movement) return;

    this.request += 1;
    const request = this.request;
    this.pendingMovement = movement;
    void this.deps.loadBuffer(ctx, GAME_BGM_SOURCES[movement]).then(
      buffer => {
        if (request !== this.request) return;
        this.pendingMovement = null;
        // A suspended context holds its clock, so the fade-in begins when playback is allowed.
        this.startVoice(ctx, movement, buffer);
      },
      () => {
        if (request !== this.request) return;
        this.pendingMovement = null;
        // Silence is better than the wrong phase's music. The next sync retries.
        this.stopVoice(CROSSFADE_SEC);
      },
    );
  }

  setMix(mix: GameBgmMix): void {
    this.mix = mix;
    this.applyMix(false);
  }

  dispose(): void {
    this.desired = null;
    this.cancelPending();
    this.stopVoice(STOP_FADE_SEC);
    const bus = this.bus;
    this.bus = null;
    if (bus) {
      globalThis.setTimeout(() => {
        bus.carve.disconnect();
        bus.lowpass.disconnect();
        bus.master.disconnect();
      }, STOP_FADE_SEC * 1000 + 250);
    }
  }

  private cancelPending(): void {
    this.request += 1;
    this.pendingMovement = null;
  }

  private ensureBus(ctx: AudioContext): Bus {
    if (this.bus && this.ctx === ctx) return this.bus;
    const carve = ctx.createBiquadFilter();
    carve.type = 'peaking';
    carve.frequency.value = 1850;
    carve.Q.value = 0.95;
    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.Q.value = 0.65;
    const master = ctx.createGain();
    carve.connect(lowpass);
    lowpass.connect(master);
    master.connect(ctx.destination);
    this.ctx = ctx;
    this.bus = { carve, lowpass, master };
    // Volume and ducking must hold from the first sample, not from the next settings change.
    this.applyMix(true);
    return this.bus;
  }

  private applyMix(immediate: boolean): void {
    const { bus, ctx } = this;
    if (!bus || !ctx) return;
    const now = ctx.currentTime;
    const target = resolveGameBgmMix(this.mix);
    const move = (param: AudioParam, value: number, tau: number) => {
      param.cancelScheduledValues(now);
      if (immediate) param.setValueAtTime(value, now);
      else param.setTargetAtTime(value, now, tau);
    };
    move(bus.master.gain, target.gain, target.gainTau);
    move(bus.lowpass.frequency, target.lowpassHz, 0.14);
    move(bus.carve.gain, target.carveDb, 0.12);
    this.applyUrgency();
  }

  /** Nudge the vote pulse during the last seconds of the countdown. */
  private applyUrgency(): void {
    const { voice, ctx } = this;
    if (!voice || !ctx || voice.movement !== 'vote') return;
    const rate = this.mix.urgentVote && !this.mix.isPaused ? 1.05 : 1;
    voice.source.playbackRate.cancelScheduledValues(ctx.currentTime);
    voice.source.playbackRate.setTargetAtTime(rate, ctx.currentTime, 0.25);
  }

  private startVoice(ctx: AudioContext, movement: MatchBgmMovement, buffer: AudioBuffer): void {
    const bus = this.ensureBus(ctx);
    this.stopVoice(CROSSFADE_SEC);

    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    source.buffer = buffer;
    source.loop = true;
    const loop = GAME_BGM_LOOP[movement];
    const loops = loop !== undefined && loop.end <= buffer.duration;
    if (loops) {
      source.loopStart = loop.start;
      source.loopEnd = loop.end;
    }
    source.connect(gain);
    gain.connect(bus.carve);

    const now = ctx.currentTime;
    const level = MOVEMENT_GAIN[movement];
    gain.gain.setValueCurveAtTime(fadeCurve(0, level), now, CROSSFADE_SEC);

    const first = loops ? loop.start : 0;
    const length = (loops ? loop.end : buffer.duration) - first;
    const saved = this.offsets[movement] ?? first;
    const offset = length > 0 ? first + (((saved - first) % length) + length) % length : 0;
    source.start(now, offset);
    this.voice = { movement, source, gain, level, startedAt: now, offset, fadeInEnd: now + CROSSFADE_SEC };
    this.applyUrgency();
  }

  private stopVoice(fadeSec: number): void {
    const { voice, ctx } = this;
    if (!voice || !ctx) return;
    this.voice = null;
    const now = ctx.currentTime;
    this.offsets[voice.movement] = voice.offset + Math.max(0, now - voice.startedAt);

    // Continue from the level the fade-in has reached, so a quick phase flip never jumps.
    const progress = Math.max(0, Math.min(1, 1 - (voice.fadeInEnd - now) / CROSSFADE_SEC));
    const from = voice.level * Math.sin(progress * Math.PI / 2);
    const param = voice.gain.gain;
    param.cancelScheduledValues(0);
    param.setValueCurveAtTime(fadeCurve(from, 0), now, fadeSec);
    voice.source.onended = () => {
      voice.source.disconnect();
      voice.gain.disconnect();
    };
    // Scheduled on the audio clock: background tabs throttle timers and would leave it running.
    voice.source.stop(now + fadeSec + 0.02);
  }
}

/** Equal-power ramp, so that the crossfade keeps a steady loudness. */
const fadeCurve = (from: number, to: number): Float32Array<ArrayBuffer> => {
  const curve = new Float32Array(CURVE_STEPS + 1);
  for (let i = 0; i <= CURVE_STEPS; i += 1) {
    const angle = (i / CURVE_STEPS) * Math.PI / 2;
    curve[i] = Math.max(SILENCE, to > from ? to * Math.sin(angle) : from * Math.cos(angle));
  }
  return curve;
};
