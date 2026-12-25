/**
 * Hangs the intro's night: the moon, the far peaks, the mountain that is a
 * wolf, the village, the lake, and the banks of mist between them. Pixels come
 * from two Web Workers (main-thread fallback when workers are unavailable),
 * the mountain first, each canvas fading in as it arrives. Re-renders at the
 * new size after a resize; old pixels stay up meanwhile.
 */
import { planNight, SEA_TOP } from './nightPlan';
import { renderLandscapePiece, type LandscapeRequest, type LandscapeResult } from './inkLandscape';

export type RangeId = 'far' | 'mid' | 'near' | 'front';
export type MistId = 'high' | 'valley' | 'low';
/** CSS px drawn beyond each side so mouse parallax never reveals an edge. */
const PARALLAX_MARGIN = 48;
/** Mist is soft: painted at a fraction of its size and stretched. */
const MIST_SCALE = 0.42;
const MIST_SEEDS: Record<MistId, number> = { high: 3, valley: 8, low: 12 };
const SEA_SEED = 29;
const SEA_FOOT = 14;
const SHADE_SEED = 5;

export interface IntroLandscapeOptions {
  moon: HTMLCanvasElement;
  cloud: HTMLCanvasElement;
  /** The bank of cloud the moon goes behind. */
  shade: HTMLCanvasElement;
  ranges: Record<RangeId, HTMLCanvasElement>;
  /** The mist that rises over the `mid` range. Placed here, on the waterline. */
  sea: HTMLCanvasElement;
  mists: Record<MistId, HTMLCanvasElement>;
  /** Mountain, village and lake are on the page, for the first time or at a new size. */
  onPainted?: () => void;
}

type RequestBody = LandscapeRequest extends infer R ? (R extends unknown ? Omit<R, 'id'> : never) : never;
interface Painter { render(request: RequestBody): Promise<LandscapeResult>; stop(): void }

const createPainter = (): Painter => {
  const pending = new Map<number, { request: LandscapeRequest; resolve: (result: LandscapeResult) => void }>();
  let worker: Worker | null = null;
  let nextId = 1;
  try {
    worker = new Worker(new URL('./inkLandscape.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<LandscapeResult>) => {
      const job = pending.get(event.data.id);
      pending.delete(event.data.id);
      job?.resolve(event.data);
    };
    worker.onerror = () => {
      // Finish whatever was waiting on the main thread, and keep going there.
      worker?.terminate();
      worker = null;
      const stranded = [...pending.values()];
      pending.clear();
      for (const job of stranded) window.setTimeout(() => job.resolve(renderLandscapePiece(job.request)), 16);
    };
  } catch {
    worker = null;
  }
  return {
    render: request => new Promise(resolve => {
      const full = { ...request, id: nextId++ } as LandscapeRequest;
      if (worker) {
        pending.set(full.id, { request: full, resolve });
        worker.postMessage(full);
      } else {
        window.setTimeout(() => resolve(renderLandscapePiece(full)), 16);
      }
    }),
    stop: () => { pending.clear(); worker?.terminate(); worker = null; },
  };
};

export const startIntroLandscape = (options: IntroLandscapeOptions): (() => void) => {
  const { moon, cloud, shade, ranges, sea, mists, onPainted } = options;
  const painters = [createPainter(), createPainter()];
  let disposed = false;
  let generation = 0;
  let resizeTimer = 0;
  let lastSize = '';

  const paint = (canvas: HTMLCanvasElement, result: LandscapeResult, dpr: number, place: boolean) => {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    canvas.width = result.width;
    canvas.height = result.height;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(result.buffer), result.width, result.height), 0, 0);
    if (place) {
      canvas.style.width = `${result.width / dpr}px`;
      canvas.style.height = `${result.height / dpr}px`;
      canvas.style.top = `${result.top}px`;
      canvas.style.left = `${result.left}px`;
    }
    canvas.classList.add('is-ready');
  };

  const run = async () => {
    const ticket = ++generation;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = window.innerWidth;
    const height = window.innerHeight;
    lastSize = `${width}x${height}`;
    const layout = { width, height, margin: PARALLAX_MARGIN, dpr };

    const hang = async (painter: Painter, canvas: HTMLCanvasElement, request: RequestBody, place = false) => {
      const result = await painter.render(request);
      if (disposed || ticket !== generation) return;
      paint(canvas, result, dpr, place);
    };
    // offsetWidth, not the bounding box: drifting mist must not change its own size.
    const size = (canvas: HTMLCanvasElement, scale: number) => ({ width: canvas.offsetWidth * scale, height: canvas.offsetHeight * scale });
    const bank = (painter: Painter, id: MistId) =>
      hang(painter, mists[id], { kind: 'mist', seed: MIST_SEEDS[id], ...size(mists[id], MIST_SCALE) });

    const [first, second] = painters;
    void hang(second, moon, { kind: 'moon', size: size(moon, dpr).width });
    const stage = Promise.all([
      hang(first, ranges.mid, { kind: 'wolf', layout }, true),
      hang(second, ranges.near, { kind: 'village', layout }, true),
      hang(second, ranges.front, { kind: 'lake', layout }, true),
    ]);
    void bank(second, 'valley');
    void bank(second, 'high');
    void bank(second, 'low');
    void hang(second, ranges.far, { kind: 'far', layout }, true);
    void hang(second, cloud, { kind: 'cloud', ...size(cloud, dpr) });
    const { waterline, unit } = planNight(width, height);
    sea.style.top = `${waterline - SEA_TOP * unit}px`;
    // A little below the waterline too: parallax moves the lake that hides its foot.
    sea.style.height = `${SEA_TOP * unit + SEA_FOOT}px`;
    void hang(first, sea, { kind: 'sea', seed: SEA_SEED, ...size(sea, MIST_SCALE) });
    void hang(second, shade, { kind: 'shade', seed: SHADE_SEED, ...size(shade, 1) });
    await stage;
    if (!disposed && ticket === generation) onPainted?.();
  };

  const onResize = () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      if (!disposed && `${window.innerWidth}x${window.innerHeight}` !== lastSize) void run();
    }, 280);
  };

  void run();
  window.addEventListener('resize', onResize, { passive: true });

  return () => {
    disposed = true;
    window.clearTimeout(resizeTimer);
    window.removeEventListener('resize', onResize);
    painters.forEach(painter => painter.stop());
  };
};
