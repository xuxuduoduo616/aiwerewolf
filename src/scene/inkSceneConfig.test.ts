import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { LOBBY_IMAGE, LOBBY_MOON, VILLAGE_ANCHOR_POINTS } from '../components/village/villageGeometry';
import { INK_SCENES, resolveInkScene, resolveShellSceneId, type InkSceneId } from './inkSceneConfig';

describe('ink-wash scene registry and routing', () => {
  it('defines distinct WebP artwork and balanced motion parameters for every scene', () => {
    const ids = Object.keys(INK_SCENES) as InkSceneId[];
    expect(ids.sort()).toEqual([
      'game-day',
      'game-night',
      'lobby',
      'match-setup',
      'profile',
      'shop',
      'sign-in',
      'village',
    ]);

    const paths = new Set(ids.map(id => INK_SCENES[id].imageSrc));
    expect(paths.size).toBe(ids.length);
    for (const id of ids) {
      const spec = INK_SCENES[id];
      expect(spec.imageSrc).toMatch(/^\/assets\/scenes\/[a-z-]+\.webp(?:\?v=[a-z0-9]+)?$/);
      expect(spec.scrimOpacity).toBeGreaterThanOrEqual(0.2);
      expect(spec.scrimOpacity).toBeLessThanOrEqual(0.6);
    }
  });

  it('routes every shell surface to a tailored scene rather than repeating one background', () => {
    expect(resolveShellSceneId(null, 'home', 'home')).toBe('lobby');
    expect(resolveShellSceneId(null, 'home', 'folk')).toBe('lobby');
    expect(resolveShellSceneId(null, 'home', 'lodging')).toBe('profile');
    expect(resolveShellSceneId(null, 'home', 'match-setup')).toBe('match-setup');
    expect(resolveShellSceneId(null, 'home', 'online-qualifier')).toBe('match-setup');
    expect(resolveShellSceneId(null, 'home', 'daily-check-in')).toBe('shop');
    expect(resolveShellSceneId(null, 'home', 'economy-history')).toBe('shop');
    expect(resolveShellSceneId(null, 'home', 'activity')).toBe('village');
    expect(resolveShellSceneId(null, 'home', 'faction-support')).toBe('village');
    expect(resolveShellSceneId(null, 'home', 'battle-pass')).toBe('village');
    expect(resolveShellSceneId(null, 'shop', 'home')).toBe('shop');
    expect(resolveShellSceneId(null, 'profile', 'home')).toBe('profile');
    expect(resolveShellSceneId(null, 'wolfvillage', 'home')).toBe('village');
    expect(resolveShellSceneId(null, 'friends', 'home')).toBe('village');
    expect(resolveShellSceneId('menu', 'home', 'home')).toBe('profile');
  });

  it('gives every scene but game-night a Village Day painting, and leaves Village Night alone', () => {
    for (const id of Object.keys(INK_SCENES) as InkSceneId[]) {
      expect(resolveInkScene(id, 'night')).toBe(INK_SCENES[id]);
      const day = resolveInkScene(id, 'day');
      expect(resolveInkScene(id, 'day')).toBe(day);
      if (id === 'game-night') {
        expect(day).toBe(INK_SCENES[id]);
        continue;
      }
      expect(day.imageSrc).toContain('/scenes/day/');
      expect(existsSync(`public${day.imageSrc.split('?')[0]}`)).toBe(true);
    }
  });
});

describe('lobby effects stay on the things they were painted for', () => {
  const { lobby } = INK_SCENES;
  const inside = (x: number, y: number, [cx, cy, rx, ry]: readonly number[]) =>
    ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1;

  it('locks the moonlight to the painted, clickable moon', () => {
    expect([lobby.moon.x, lobby.moon.y]).toEqual([...LOBBY_MOON.center]);
    // LOBBY_MOON.radius is in image widths, the shader's in image heights with the rim at 0.92.
    const painted = LOBBY_MOON.radius * (LOBBY_IMAGE.width / LOBBY_IMAGE.height);
    expect(Math.abs(lobby.moon.radius * 0.92 - painted)).toBeLessThan(0.005);
  });

  it('keeps wind and ripples off the buildings, stilts and steps', () => {
    const still: Array<readonly [number, number]> = [
      ...Object.values(VILLAGE_ANCHOR_POINTS),
      [0.86, 0.49], [0.885, 0.55], // hall ridge and right eave
      [0.94, 0.45], [0.97, 0.53], [0.90, 0.58], [0.95, 0.55], // upper house, Lodging roof
      [0.75, 0.80], [0.775, 0.84], [0.80, 0.84], [0.88, 0.86], [0.85, 0.93], // stilts and steps
      [0.55, 0.83], [0.66, 0.86], [0.53, 0.94], // rocks in the lake
    ];
    for (const [x, y] of still) {
      for (const zone of [...lobby.foliageZones, ...(lobby.water.pools ?? [])]) {
        expect(inside(x, y, zone), `${x}, ${y} moves with ${zone.join(', ')}`).toBe(false);
      }
    }
    expect(lobby.water.pools?.some(pool => inside(0.6, 0.88, pool))).toBe(true);
  });

  it('deepens ink contours in the night lobby only', () => {
    for (const id of Object.keys(INK_SCENES) as InkSceneId[]) {
      expect(resolveInkScene(id, 'day').inkLine).toBeUndefined();
      expect(Boolean(resolveInkScene(id, 'night').inkLine)).toBe(id === 'lobby');
    }
  });
});

describe('sign-in moonlight', () => {
  it('puts the cinnabar rim on the painted moon edge and stays off the ink', () => {
    const { moon } = INK_SCENES['sign-in'];
    // Fitted to sign-in-bg.webp: centre 0.700, 0.240; radius 0.218 image heights.
    expect(Math.hypot(moon.x - 0.7, moon.y - 0.24)).toBeLessThan(0.005);
    expect(Math.abs(moon.radius * 0.92 - 0.218)).toBeLessThan(0.005);
    expect(moon.guardInk).toBe(true);
  });

  it('adds no moonlight in Village Day', () => {
    const { moon } = resolveInkScene('sign-in', 'day');
    expect([moon.crimsonRim, moon.pulse]).toEqual([0, 0]);
  });
});
