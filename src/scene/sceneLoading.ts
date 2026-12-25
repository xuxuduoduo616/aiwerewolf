const loads = new Map<string, Promise<void>>();

/**
 * Downloads a scene painting ahead of need, once per page. Resolves when it is
 * in the browser cache, and also when it fails (a later call tries again), so
 * callers can queue downloads instead of letting them compete.
 */
export const loadSceneImage = (url: string): Promise<void> => {
  if (typeof Image === 'undefined') return Promise.resolve();
  const existing = loads.get(url);
  if (existing) return existing;
  const load = new Promise<void>(resolve => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve();
    image.onerror = () => { loads.delete(url); resolve(); };
    image.src = url;
  });
  loads.set(url, load);
  return load;
};
