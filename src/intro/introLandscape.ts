/**
 * Paints the intro page's crescent moon, its cloud, and the mountain ranges.
 * Pixels come from a Web Worker (main-thread fallback when workers are
 * unavailable), far range first, each canvas fading in as it arrives.
 * Re-renders at the new size after a resize; old pixels stay up meanwhile.
 */
import {
  renderLandscapePiece,
  type LandscapeRequest,
  type LandscapeResult,
  INTRO_RANGES,
} from './inkLandscape';

export type RangeId = keyof typeof INTRO_RANGES;
const RANGE_ORDER: RangeId[] = ['far', 'mid', 'near', 'front'];
/** CSS px drawn beyond each side so mouse parallax never reveals an edge. */
const PARALLAX_MARGIN = 48;

export interface IntroLandscapeOptions {
  moon: HTMLCanvasElement;
  cloud: HTMLCanvasElement;
  ranges: Record<RangeId, HTMLCanvasElement>;
}

interface Pending { request: LandscapeRequest; resolve: (result: LandscapeResult) => void }
type RequestBody = LandscapeRequest extends infer R ? (R extends unknown ? Omit<R, 'id'> : never) : never;

export const startIntroLandscape = ({ moon, cloud, ranges }: IntroLandscapeOptions): (() => void) => {
  let disposed = false;
  let generation = 0;
  let nextId = 1;
  let resizeTimer = 0;
  let lastSize = '';
  const pending = new Map<number, Pending>();
  let worker: Worker | null = null;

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

  const render = (request: RequestBody): Promise<LandscapeResult> => new Promise(resolve => {
    const id = nextId++;
    const full = { ...request, id } as LandscapeRequest;
    if (worker) {
      pending.set(id, { request: full, resolve });
      worker.postMessage(full);
    } else {
      window.setTimeout(() => resolve(renderLandscapePiece(full)), 16);
    }
  });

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

    const moonCss = moon.getBoundingClientRect().width;
    if (moonCss > 0) {
      const result = await render({ kind: 'moon', size: moonCss * dpr });
      if (disposed || ticket !== generation) return;
      paint(moon, result, dpr, false);
    }
    const cloudBox = cloud.getBoundingClientRect();
    if (cloudBox.width > 0 && cloudBox.height > 0) {
      const result = await render({ kind: 'cloud', width: cloudBox.width * dpr, height: cloudBox.height * dpr });
      if (disposed || ticket !== generation) return;
      paint(cloud, result, dpr, false);
    }
    for (const range of RANGE_ORDER) {
      const result = await render({ kind: 'range', range, layout: { width, height, margin: PARALLAX_MARGIN, dpr } });
      if (disposed || ticket !== generation) return;
      paint(ranges[range], result, dpr, true);
    }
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
    pending.clear();
    worker?.terminate();
    worker = null;
  };
};
