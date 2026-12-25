import React from 'react';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import InkWorldBackdrop from './InkWorldBackdrop';
import { INK_SCENES, resolveInkScene, scenePreview, type InkSceneId } from './inkSceneConfig';

/** A first visit with an empty cache must never meet a dark, imageless screen. */
describe('cold-cache scene loading', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('has a small inline preview of every painting, night and day', () => {
    for (const id of Object.keys(INK_SCENES) as InkSceneId[]) {
      for (const time of ['night', 'day'] as const) {
        const preview = scenePreview(resolveInkScene(id, time));
        expect(preview, `${id} ${time}`).toMatch(/^data:image\/webp;base64,/);
        expect(preview!.length).toBeLessThan(2000);
      }
    }
    expect(scenePreview(resolveInkScene('lobby', 'day'))).not.toBe(scenePreview(resolveInkScene('lobby', 'night')));
  });

  it('puts the preview in the first frame and keeps the painting hidden until it has loaded', () => {
    const html = renderToStaticMarkup(<InkWorldBackdrop sceneId="lobby" />);
    const preview = html.indexOf('class="ink-world-preview" src="data:image/webp;base64,');
    const painting = html.indexOf(`class="ink-world-still ink-world-painting" src="${INK_SCENES.lobby.imageSrc}"`);
    expect(preview).toBeGreaterThan(-1);
    expect(painting).toBeGreaterThan(preview);
  });

  it('shares one download per painting, and retries after a failure', async () => {
    const images: { src: string; onload: () => void; onerror: () => void }[] = [];
    vi.stubGlobal('Image', class { constructor() { images.push(this as never); } });
    const { loadSceneImage } = await import('./sceneLoading');

    const first = loadSceneImage('/a.webp');
    expect(loadSceneImage('/a.webp')).toBe(first);
    expect(images.map(image => image.src)).toEqual(['/a.webp']);
    images[0].onload();
    await first;

    const failed = loadSceneImage('/b.webp');
    images[1].onerror();
    await failed;
    void loadSceneImage('/b.webp');
    expect(images.map(image => image.src)).toEqual(['/a.webp', '/b.webp', '/b.webp']);
  });

  it('does not let the web-font host block the first paint', () => {
    const links = readFileSync('index.html', 'utf8').match(/<link\b[^>]*>/g) ?? [];
    expect(links.filter(link => /rel="stylesheet"/.test(link))).toEqual([]);
    expect(links.filter(link => /data-web-fonts/.test(link) && /rel="preload"/.test(link) && /as="style"/.test(link))).toHaveLength(1);
  });
});
