import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error The composer is a plain Node script without type declarations.
import { GAME_TRACKS, LOOP_PAD_SEC } from '../../scripts/compose-game-bgm.mjs';
import {
  CROSSFADE_SEC,
  GAME_BGM_LOOP,
  GAME_BGM_PLAYLISTS,
  GAME_BGM_SOURCES,
  GameBgmEngine,
  resolveGameBgmMix,
  type GameBgmMix,
  type GameBgmTrack,
  type MatchBgmMovement,
} from './gameBgmEngine';

class FakeParam {
  value = 0;
  curve: { values: Float32Array; at: number; duration: number } | null = null;
  target: number | null = null;
  curves: Float32Array[] = [];
  cancelScheduledValues() { this.curve = null; }
  setValueAtTime(value: number) { this.value = value; this.target = value; }
  setTargetAtTime(value: number) { this.target = value; }
  setValueCurveAtTime(values: Float32Array, at: number, duration: number) {
    this.curve = { values, at, duration };
    this.curves.push(values);
  }
}

class FakeNode {
  gain = new FakeParam();
  frequency = new FakeParam();
  Q = new FakeParam();
  playbackRate = new FakeParam();
  type = '';
  outputs: FakeNode[] = [];
  connect(next: FakeNode) { this.outputs.push(next); }
  disconnect() { this.outputs = []; }
}

class FakeSource extends FakeNode {
  buffer: { duration: number; src: string } | null = null;
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  started: { at: number; offset: number } | null = null;
  stopAt = Infinity;
  onended: (() => void) | null = null;
  start(at: number, offset: number) { this.started = { at, offset }; }
  stop(at: number) { this.stopAt = at; }
  get fadeIn() { return this.outputs[0].gain.curves[0]; }
  get fade() { return this.outputs[0].gain.curve!; }
}

class FakeContext {
  currentTime = 0;
  state = 'running';
  destination = new FakeNode();
  sources: FakeSource[] = [];
  gains: FakeNode[] = [];
  resume = vi.fn(async () => { this.state = 'running'; });
  createBufferSource() { const s = new FakeSource(); this.sources.push(s); return s; }
  createGain() { const g = new FakeNode(); this.gains.push(g); return g; }
  createBiquadFilter() { return new FakeNode(); }
  /** Sources that nothing has told to stop. */
  get live() { return this.sources.filter(s => s.stopAt === Infinity); }
}

const DURATION: Record<string, number> = {
  [GAME_BGM_SOURCES.night]: 96.5,
  [GAME_BGM_SOURCES['night-clock']]: 64.5,
  [GAME_BGM_SOURCES.day]: 48.5,
  [GAME_BGM_SOURCES.vote]: 56.5,
  [GAME_BGM_SOURCES.epilogue]: 260,
};
const MIX: GameBgmMix = { volume: 0.8, speechDucked: false, overlayActive: false, isPaused: false, urgentVote: false };
const flush = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };

/** Starts the night on its first track unless a test asks for another. */
const setup = (random = () => 0) => {
  const ctx = new FakeContext();
  const loads = new Map<string, { resolve: () => void; reject: () => void }>();
  let manual = false;
  const loadBuffer = vi.fn((_: AudioContext, src: string) => {
    const buffer = { duration: DURATION[src], src } as unknown as AudioBuffer;
    if (!manual) return Promise.resolve(buffer);
    return new Promise<AudioBuffer>((resolve, reject) => {
      loads.set(src, { resolve: () => resolve(buffer), reject: () => reject(new Error('decode')) });
    });
  });
  const engine = new GameBgmEngine({ getContext: () => ctx as unknown as AudioContext, loadBuffer, random });
  engine.setMix(MIX);
  return { ctx, engine, loadBuffer, loads, holdLoads: () => { manual = true; } };
};

const playing = (ctx: FakeContext) => ctx.live.map(s => s.buffer!.src);
const loopLength = (track: GameBgmTrack) => GAME_BGM_LOOP[track]!.end - GAME_BGM_LOOP[track]!.start;
/** Moves the audio clock and the timers together to `time`. */
const advanceTo = async (ctx: FakeContext, time: number) => {
  const ms = Math.max(0, time - ctx.currentTime) * 1000;
  ctx.currentTime = time;
  // One spare millisecond absorbs rounding in the timer delays.
  vi.advanceTimersByTime(ms + 1);
  await flush();
};

describe('GameBgmEngine', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('crossfades every phase change with a single live track', async () => {
    const { ctx, engine } = setup();
    for (const movement of ['night', 'day', 'vote', 'night', 'epilogue'] as MatchBgmMovement[]) {
      engine.setMovement(movement);
      await flush();
      expect(playing(ctx)).toEqual([GAME_BGM_SOURCES[movement]]);
      ctx.currentTime += 10;
    }
    const [night, day] = ctx.sources;
    expect(night.stopAt).toBeCloseTo(10 + CROSSFADE_SEC, 1);
    expect(day.started!.at).toBe(10);
    // Equal power: the summed energy stays level through the crossfade.
    const mid = Math.floor(night.fade.values.length / 2);
    const out = night.fade.values[mid] / night.fade.values[0];
    const into = day.fadeIn[mid] / day.fadeIn.at(-1)!;
    expect(out ** 2 + into ** 2).toBeCloseTo(1, 2);
  });

  it('plays only the latest phase when changes outrun decoding', async () => {
    const { ctx, engine, loads, holdLoads } = setup();
    engine.setMovement('night');
    await flush();
    holdLoads();
    engine.setMovement('day');
    engine.setMovement('vote');
    loads.get(GAME_BGM_SOURCES.vote)!.resolve();
    await flush();
    loads.get(GAME_BGM_SOURCES.day)!.resolve();
    await flush();
    expect(playing(ctx)).toEqual([GAME_BGM_SOURCES.vote]);
    expect(ctx.sources).toHaveLength(2);
  });

  it('keeps the current track when a phase flips back before the next one is ready', async () => {
    const { ctx, engine, loads, holdLoads } = setup();
    engine.setMovement('night');
    await flush();
    holdLoads();
    engine.setMovement('day');
    engine.setMovement('night');
    loads.get(GAME_BGM_SOURCES.day)!.resolve();
    await flush();
    expect(playing(ctx)).toEqual([GAME_BGM_SOURCES.night]);
    expect(ctx.sources).toHaveLength(1);
  });

  it('fades out from the level reached so far when a fade-in is interrupted', async () => {
    const { ctx, engine } = setup();
    engine.setMovement('night');
    await flush();
    const level = ctx.sources[0].fade.values.at(-1)!;
    ctx.currentTime = CROSSFADE_SEC / 3;
    engine.setMovement('day');
    await flush();
    expect(ctx.sources[0].fade.values[0]).toBeCloseTo(level * 0.5, 3);
  });

  it('mutes, ignores a load that finishes while muted, and resumes in place', async () => {
    const { ctx, engine, loads, holdLoads } = setup();
    engine.setMovement('night');
    await flush();
    ctx.currentTime = 30;
    engine.setMovement(null);
    expect(ctx.live).toHaveLength(0);
    ctx.currentTime = 50;
    engine.setMovement('night');
    await flush();
    expect(ctx.live[0].started!.offset).toBeCloseTo(30.25, 5);

    holdLoads();
    engine.setMovement('day');
    engine.setMovement(null);
    loads.get(GAME_BGM_SOURCES.day)!.resolve();
    await flush();
    expect(ctx.live).toHaveLength(0);
  });

  it('wraps the saved position inside the loop window and restarts each vote from its first beat', async () => {
    const { ctx, engine } = setup();
    engine.setMovement('night');
    await flush();
    ctx.currentTime = 100;
    engine.setMovement('vote');
    await flush();
    ctx.currentTime = 120;
    engine.setMovement('night');
    await flush();
    // 100 s of night, folded into the loop window.
    const night = GAME_BGM_LOOP.night!;
    expect(ctx.live[0].started!.offset).toBeCloseTo(night.start + (100 % (night.end - night.start)), 5);
    engine.setMovement('vote');
    await flush();
    expect(ctx.live[0].started!.offset).toBeCloseTo(0.25, 5);
  });

  it('recovers from a suspended context and from a failed decode', async () => {
    const { ctx, engine, loads, holdLoads } = setup();
    ctx.state = 'suspended';
    engine.setMovement('night');
    await flush();
    expect(ctx.resume).toHaveBeenCalled();
    expect(playing(ctx)).toEqual([GAME_BGM_SOURCES.night]);

    holdLoads();
    engine.setMovement('day');
    loads.get(GAME_BGM_SOURCES.day)!.reject();
    await flush();
    expect(ctx.live).toHaveLength(0);
    engine.sync();
    loads.get(GAME_BGM_SOURCES.day)!.resolve();
    await flush();
    expect(playing(ctx)).toEqual([GAME_BGM_SOURCES.day]);
  });

  it('applies volume and ducking before the first note and follows later changes', async () => {
    const { ctx, engine } = setup();
    engine.setMix({ ...MIX, volume: 0.5, speechDucked: true });
    engine.setMovement('day');
    await flush();
    const master = ctx.gains.find(g => g.outputs.includes(ctx.destination))!;
    expect(master.gain.value).toBeCloseTo(0.5 * 0.26, 5);
    engine.setMix({ ...MIX, volume: 0.5 });
    expect(master.gain.target).toBeCloseTo(0.5, 5);
  });

  it('only speeds up the vote pulse during the final countdown', async () => {
    const { ctx, engine } = setup();
    engine.setMovement('vote');
    await flush();
    engine.setMix({ ...MIX, urgentVote: true });
    expect(ctx.live[0].playbackRate.target).toBe(1.05);
    engine.setMix({ ...MIX, urgentVote: true, isPaused: true });
    expect(ctx.live[0].playbackRate.target).toBe(1);
  });

  it('leaves nothing connected after dispose', async () => {
    const { ctx, engine } = setup();
    engine.setMovement('night');
    await flush();
    const master = ctx.gains.find(g => g.outputs.includes(ctx.destination))!;
    engine.dispose();
    expect(ctx.live).toHaveLength(0);
    vi.runAllTimers();
    expect(master.outputs).toHaveLength(0);
  });

  it('ranks overlay over speech over pause', () => {
    const all = { ...MIX, volume: 1, overlayActive: true, speechDucked: true, isPaused: true };
    expect(resolveGameBgmMix(all).gain).toBe(0.12);
    expect(resolveGameBgmMix({ ...all, overlayActive: false })).toMatchObject({ gain: 0.26, lowpassHz: 980 });
    expect(resolveGameBgmMix({ ...all, overlayActive: false, speechDucked: false }).gain).toBe(0.45);
  });

  it('scales the bus by the Settings music volume', () => {
    const base = { ...MIX, volume: 0.8, overlayActive: false, speechDucked: false, isPaused: false };
    expect(resolveGameBgmMix(base).gain).toBeCloseTo(0.8);
    expect(resolveGameBgmMix({ ...base, musicVolume: 0.5 }).gain).toBeCloseTo(0.4);
    expect(resolveGameBgmMix({ ...base, musicVolume: 0.5, speechDucked: true }).gain).toBeCloseTo(0.8 * 0.5 * 0.26);
    expect(resolveGameBgmMix({ ...base, musicVolume: 0 }).gain).toBeCloseTo(0.0001);
    expect(resolveGameBgmMix({ ...base, musicVolume: 3 }).gain).toBeCloseTo(0.8);
  });

  it('loops exactly one composed body, inside the rendered padding', () => {
    expect(Object.keys(GAME_TRACKS).sort()).toEqual(['day', 'night', 'night-clock', 'vote']);
    for (const track of Object.keys(GAME_TRACKS) as GameBgmTrack[]) {
      const loop = GAME_BGM_LOOP[track]!;
      expect(loop.end - loop.start).toBe(GAME_TRACKS[track].seconds);
      expect(loop.end).toBeLessThan(GAME_TRACKS[track].seconds + LOOP_PAD_SEC);
    }
  });

  it('starts the night on a random track and alternates at the end of each', async () => {
    const { ctx, engine } = setup(() => 0.99);
    engine.setMovement('night');
    await flush();
    expect(playing(ctx)).toEqual([GAME_BGM_SOURCES['night-clock']]);

    // The crossfade is centred on the end of the track.
    const clockEnds = loopLength('night-clock');
    await advanceTo(ctx, clockEnds - CROSSFADE_SEC / 2 - 1);
    expect(playing(ctx)).toEqual([GAME_BGM_SOURCES['night-clock']]);
    await advanceTo(ctx, clockEnds - CROSSFADE_SEC / 2);
    expect(playing(ctx)).toEqual([GAME_BGM_SOURCES.night]);
    expect(ctx.sources[0].stopAt).toBeCloseTo(clockEnds + CROSSFADE_SEC / 2, 1);
    expect(ctx.sources[1].started).toEqual({ at: clockEnds - CROSSFADE_SEC / 2, offset: GAME_BGM_LOOP.night!.start });

    await advanceTo(ctx, clockEnds + loopLength('night') - CROSSFADE_SEC / 2);
    expect(playing(ctx)).toEqual([GAME_BGM_SOURCES['night-clock']]);
    expect(ctx.sources[2].started!.offset).toBe(GAME_BGM_LOOP['night-clock']!.start);
    expect(GAME_BGM_PLAYLISTS.day).toHaveLength(1);
  });

  it('picks either night track and resumes the same one after the day', async () => {
    expect(GAME_BGM_PLAYLISTS.night).toEqual(['night', 'night-clock']);
    const { ctx, engine } = setup(() => 0);
    engine.setMovement('night');
    await flush();
    await advanceTo(ctx, 30);
    engine.setMovement('day');
    await flush();
    await advanceTo(ctx, 70);
    // The day loops on its own track and never rotates.
    expect(playing(ctx)).toEqual([GAME_BGM_SOURCES.day]);
    engine.setMovement('night');
    await flush();
    expect(playing(ctx)).toEqual([GAME_BGM_SOURCES.night]);
    expect(ctx.live[0].started!.offset).toBeCloseTo(30.25, 5);

    // It still hands over to the other track when it reaches its end.
    const endsAt = 70 + GAME_BGM_LOOP.night!.end - 30.25;
    await advanceTo(ctx, endsAt - CROSSFADE_SEC / 2);
    expect(playing(ctx)).toEqual([GAME_BGM_SOURCES['night-clock']]);
  });

  it('keeps the current night track when the next one fails to load, and retries at its next end', async () => {
    const { ctx, engine, loads, holdLoads } = setup(() => 0);
    engine.setMovement('night');
    await flush();
    holdLoads();
    const first = loopLength('night') - CROSSFADE_SEC / 2;
    await advanceTo(ctx, first);
    loads.get(GAME_BGM_SOURCES['night-clock'])!.reject();
    await flush();
    expect(playing(ctx)).toEqual([GAME_BGM_SOURCES.night]);

    await advanceTo(ctx, first + loopLength('night') - 1);
    expect(playing(ctx)).toEqual([GAME_BGM_SOURCES.night]);
    await advanceTo(ctx, first + loopLength('night'));
    loads.get(GAME_BGM_SOURCES['night-clock'])!.resolve();
    await flush();
    expect(playing(ctx)).toEqual([GAME_BGM_SOURCES['night-clock']]);
  });

  it('waits for the audio clock while the context is suspended', async () => {
    const { ctx, engine } = setup(() => 0);
    ctx.resume.mockImplementation(async () => undefined);
    ctx.state = 'suspended';
    engine.setMovement('night');
    await flush();
    // Timers run but the suspended clock holds, so the track has not reached its end.
    vi.advanceTimersByTime(200_000);
    await flush();
    expect(playing(ctx)).toEqual([GAME_BGM_SOURCES.night]);
    expect(ctx.sources).toHaveLength(1);
  });

  it('stops rotating once muted or disposed', async () => {
    const { ctx, engine } = setup(() => 0);
    engine.setMovement('night');
    await flush();
    engine.setMovement(null);
    await advanceTo(ctx, 200);
    expect(ctx.live).toHaveLength(0);
    expect(ctx.sources).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
