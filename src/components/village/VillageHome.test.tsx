import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Button, IconButton, Plaque } from '../../ui';
import { INK_SCENES } from '../../scene/inkSceneConfig';
import { getDisplaySettings, updateDisplaySettings } from '../../settings/displaySettings';
import GlobalShell, { ShellFrame, toggleVillageTime } from '../GlobalShell';
import VillageHome, { VILLAGE_PLACES, VILLAGE_TITLE, type VillageHomeProps } from './VillageHome';
import VillageHud, { villageTimeLabel } from './VillageHud';
import VillageAnchors from './VillageAnchors';
import { pointerToParallax } from './VillageParallax';
import { FIRST_NIGHT_STORAGE_KEY, motionAllowed, readFirstVisitCue, shouldShowFirstVisitCue } from './villageCue';
import {
  ANCHOR_MIN_WIDTH,
  LOBBY_IMAGE,
  VILLAGE_ANCHOR_POINTS,
  layoutVillageAnchors,
  moonHitArea,
  projectImagePoint,
} from './villageGeometry';

type Props = Record<string, unknown> & { children?: React.ReactNode };
const propsOf = (node: React.ReactElement): Props => node.props as Props;

/** Elements in a hook-free tree (composites stay unexpanded). */
const collect = (node: React.ReactNode, match: (element: React.ReactElement) => boolean): React.ReactElement[] => {
  if (Array.isArray(node)) return node.flatMap(child => collect(child, match));
  if (!React.isValidElement(node)) return [];
  const own = match(node) ? [node] : [];
  return own.concat(React.Children.toArray(propsOf(node).children).flatMap(child => collect(child, match)));
};

const textOf = (node: React.ReactNode): string => {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (!React.isValidElement(node)) return '';
  return React.Children.toArray(propsOf(node).children).map(textOf).join('');
};

/** The name each control would announce: Plaque name, IconButton label, else its text. */
const nameOf = (element: React.ReactElement): string => {
  const props = propsOf(element);
  if (element.type === Plaque) return String(props.name);
  if (element.type === IconButton) return String(props.label);
  return textOf(element).replace(/\s+/g, ' ').trim();
};

const isControl = (element: React.ReactElement) =>
  element.type === 'button' || element.type === Button || element.type === Plaque || element.type === IconButton;

const controlNamed = (tree: React.ReactNode, name: string): React.ReactElement => {
  const matches = collect(tree, isControl).filter(control => nameOf(control) === name);
  expect(matches, `controls named "${name}"`).toHaveLength(1);
  return matches[0];
};
const press = (element: React.ReactElement) => (propsOf(element).onClick as () => void)();

const homeProps = (overrides: Partial<VillageHomeProps> = {}): VillageHomeProps => ({
  onStartGame: vi.fn(),
  onOpenFolk: vi.fn(),
  onOpenLodging: vi.fn(),
  onOpenMenu: vi.fn(),
  identity: { name: 'Lantern Fox', handle: 'guest-1234', isGuest: true },
  onSignIn: vi.fn(),
  villageTime: 'night',
  onToggleVillageTime: vi.fn(),
  ...overrides,
});

const LOBBY_FOCAL = INK_SCENES.lobby.desktopFocal;

describe('VillageHome', () => {
  it('renders the heading, one Start Game seal, the places legend, and the music control', () => {
    const html = renderToStaticMarkup(<VillageHome {...homeProps()} />);
    expect(html).toContain(`<h1 id="village-home-title" class="village-title t-h1">${VILLAGE_TITLE}</h1>`);
    expect(html).not.toContain('On the Star Terrace the old armillary turns to nights not yet lived.');
    expect(html).not.toContain('you wake in your lodging and the stars turn again.');
    expect(html.match(/ui-button--seal/g)).toHaveLength(1);
    expect(html).toMatch(/<button[^>]*data-tour-target="start-game"[^>]*class="ui-button ui-button--seal ui-button--lg village-start"/);
    expect(html).not.toContain('A werewolf match against AI, 9 or 12 seats');
    expect(html).toContain('<nav class="village-places" aria-label="Village places">');
    for (const place of VILLAGE_PLACES) {
      expect(html).toContain(`>${place.name}</span>`);
      expect(html).toContain(place.note);
    }
    expect(html).toContain('Werewolf, Seer, Witch, Hunter, Idiot');
    expect(html).toContain('data-tour-target="bgm-player"');
    expect(html).toContain('aria-label="Music"');
    // The painting layer is pointer-only, so it never doubles the legend's names.
    expect(html).toContain('<div class="village-scene" aria-hidden="true">');
  });

  it('gives Start Game and each place exactly one control with its stable name', () => {
    const tree = VillageHome(homeProps());
    for (const name of ['Start Game', 'Star Terrace', 'Village Folk', 'Your Lodging', 'Lantern Fox']) {
      controlNamed(tree, name);
    }
    expect(propsOf(controlNamed(tree, 'Start Game')).sub).toBeUndefined();
  });

  it('routes Start Game, the three places, the identity and sign-in to their handlers', () => {
    const props = homeProps();
    const tree = VillageHome(props);

    press(controlNamed(tree, 'Start Game'));
    press(controlNamed(tree, 'Star Terrace'));
    expect(props.onStartGame).toHaveBeenCalledTimes(2);

    press(controlNamed(tree, 'Village Folk'));
    expect(props.onOpenFolk).toHaveBeenCalledOnce();
    expect(props.onOpenFolk).toHaveBeenCalledWith();

    press(controlNamed(tree, 'Your Lodging'));
    press(controlNamed(tree, 'Lantern Fox'));
    expect(props.onOpenLodging).toHaveBeenCalledTimes(2);

    press(controlNamed(tree, 'Sign in or create account'));
    expect(props.onSignIn).toHaveBeenCalledOnce();
  });

  it('hands the painting the same place handlers and the moon its day/night toggle', () => {
    const props = homeProps();
    const anchors = collect(VillageHome(props), element => element.type === VillageAnchors)[0];
    expect(anchors).toBeDefined();
    const { onOpenPlace, onToggleVillageTime, places } = propsOf(anchors) as {
      onOpenPlace: (id: string) => void;
      onToggleVillageTime: () => void;
      places: typeof VILLAGE_PLACES;
    };
    expect(places).toBe(VILLAGE_PLACES);
    onOpenPlace('terrace');
    onOpenPlace('folk');
    onOpenPlace('lodging');
    expect(props.onStartGame).toHaveBeenCalledOnce();
    expect(props.onOpenFolk).toHaveBeenCalledOnce();
    expect(props.onOpenLodging).toHaveBeenCalledOnce();
    onToggleVillageTime();
    expect(props.onToggleVillageTime).toHaveBeenCalledOnce();
  });

  it('shows sign-in only to guests and leaves the menu and time to the shell HUD', () => {
    const account = VillageHome(homeProps({ identity: { name: 'Old Player', handle: '@old_player', isGuest: false } }));
    const names = collect(account, isControl).map(nameOf);
    expect(names).not.toContain('Sign in or create account');
    for (const name of names) expect(name).not.toMatch(/^(menu|switch to (day|night)|open utility menu)$/i);
  });
});

describe('village anchors in the painting', () => {
  const at = (width: number, height: number, columnRight = width * (5 / 12)) =>
    layoutVillageAnchors({ view: { width, height }, focal: LOBBY_FOCAL, columnRight });

  it('hangs all three places on the painted buildings at 1440×900 and 1280×720, clear of the column', () => {
    for (const [width, height] of [[1440, 900], [1280, 720]] as const) {
      const anchors = at(width, height);
      expect(anchors.map(anchor => anchor.id)).toEqual(['terrace', 'folk', 'lodging']);
      expect(anchors.every(anchor => anchor.visible), `${width}×${height}`).toBe(true);
      for (const anchor of anchors) expect(anchor.x).toBeGreaterThan(width * (5 / 12));
    }
  });

  it('hides every anchor below 768px', () => {
    expect(ANCHOR_MIN_WIDTH).toBe(768);
    expect(at(767, 1024).some(anchor => anchor.visible)).toBe(false);
    expect(at(390, 844).some(anchor => anchor.visible)).toBe(false);
    expect(at(768, 1024).some(anchor => anchor.visible)).toBe(true);
  });

  it('hides anchors whose building falls off screen or whose label would cover the column', () => {
    // Portrait tablet: the cover crop pushes the front lodging off the right edge.
    const portrait = at(768, 1024);
    expect(portrait.find(anchor => anchor.id === 'lodging')?.visible).toBe(false);
    // A column that reaches deep into the painting pushes the middle houses' label out.
    const wideColumn = at(1440, 900, 900);
    expect(wideColumn.find(anchor => anchor.id === 'folk')?.visible).toBe(false);
    expect(wideColumn.find(anchor => anchor.id === 'terrace')?.visible).toBe(true);
  });

  it('flips a label to end alignment instead of letting it leave the screen', () => {
    const lodging = at(1440, 900).find(anchor => anchor.id === 'lodging');
    expect(lodging?.align).toBe('end');
  });

  it('projects image points with the backdrop cover fit and the WebGL overscan', () => {
    // 16:9 viewport, no crop: only the 1/0.988 zoom about the centre moves points.
    const centre = projectImagePoint([0.5, 0.5], { width: 1600, height: 900 }, LOBBY_FOCAL);
    expect(centre.x).toBeCloseTo(800, 0);
    expect(centre.y).toBeCloseTo(450, 0);
    const flat = projectImagePoint(VILLAGE_ANCHOR_POINTS.terrace, { width: 1600, height: 900 }, LOBBY_FOCAL, LOBBY_IMAGE, 1);
    expect(flat.x).toBeCloseTo(0.82 * 1600, 3);
    // Narrower than 16:9: the painting is cropped around the focal point.
    const cropped = projectImagePoint(LOBBY_FOCAL, { width: 1000, height: 900 }, LOBBY_FOCAL, LOBBY_IMAGE, 1);
    expect(cropped.x).toBeCloseTo(LOBBY_FOCAL[0] * 1000, 3);
    const moon = moonHitArea({ width: 1440, height: 900 }, LOBBY_FOCAL);
    expect(moon.radius).toBeGreaterThan(100);
    expect(moon.x).toBeGreaterThan(1440 / 2);
  });
});

describe('first-visit cue, motion gate and parallax', () => {
  it('breathes the Star Terrace lamp until a first match is finished', () => {
    expect(shouldShowFirstVisitCue(0, null)).toBe(true);
    expect(shouldShowFirstVisitCue(1, null)).toBe(false);
    expect(shouldShowFirstVisitCue(0, 'done')).toBe(false);
  });

  it('hides the cue for an account whose records live on the server', () => {
    const store = new Map<string, string>();
    const localStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
      removeItem: (key: string) => { store.delete(key); },
    };
    vi.stubGlobal('localStorage', localStorage);
    vi.stubGlobal('window', { localStorage });
    try {
      expect(readFirstVisitCue(0)).toBe(true);
      expect(readFirstVisitCue(3)).toBe(false);
      expect(store.get(FIRST_NIGHT_STORAGE_KEY)).toBe('done');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps the HUD Menu trigger announced as opening a dialog', () => {
    const html = renderToStaticMarkup(
      <VillageHud villageTime="night" onHome={vi.fn()} onToggleVillageTime={vi.fn()} onOpenMenu={vi.fn()} />,
    );
    expect(html.match(/<button[^>]*aria-label="Menu"[^>]*>/)?.[0]).toContain('aria-haspopup="dialog"');
  });

  it('lets the player choice on html[data-motion] win over the system setting', () => {
    expect(motionAllowed(null, false)).toBe(true);
    expect(motionAllowed(null, true)).toBe(false);
    expect(motionAllowed('reduced', false)).toBe(false);
    expect(motionAllowed('full', true)).toBe(true);
  });

  it('maps the pointer to −1..1 from the centre', () => {
    expect(pointerToParallax(720, 450, 1440, 900)).toEqual({ x: 0, y: 0 });
    expect(pointerToParallax(0, 900, 1440, 900)).toEqual({ x: -1, y: 1 });
    expect(pointerToParallax(5000, -50, 1440, 900)).toEqual({ x: 1, y: -1 });
  });
});

describe('Village HUD and the shell', () => {
  const hudProps = () => ({
    villageTime: 'night' as const,
    onHome: vi.fn(),
    onToggleVillageTime: vi.fn(),
    onOpenMenu: vi.fn(),
  });

  it('labels every HUD button and names the time toggle by what it does', () => {
    const html = renderToStaticMarkup(<VillageHud {...hudProps()} />);
    expect(html).toContain('aria-label="Switch to day"');
    expect(html).toContain('aria-label="Menu"');
    expect(html).toContain('>AI Werewolf</span>');
    expect(villageTimeLabel('day')).toBe('Switch to night');
    expect(renderToStaticMarkup(<VillageHud {...hudProps()} villageTime="day" />)).toContain('aria-label="Switch to night"');
    const unread = renderToStaticMarkup(<VillageHud {...hudProps()} hasUnreadMail />);
    expect(unread.match(/<button[^>]*aria-label="Menu"[^>]*>/)?.[0]).toContain('aria-describedby="vhud-unread-note"');
  });

  it('routes the brand home, the time toggle and the menu', () => {
    const props = hudProps();
    const tree = VillageHud(props);
    press(controlNamed(tree, 'AI Werewolf'));
    press(controlNamed(tree, 'Switch to day'));
    press(controlNamed(tree, 'Menu'));
    expect(props.onHome).toHaveBeenCalledOnce();
    expect(props.onToggleVillageTime).toHaveBeenCalledOnce();
    expect(props.onOpenMenu).toHaveBeenCalledOnce();
  });

  it('flips displaySettings between night and day', () => {
    updateDisplaySettings({ time: 'night' });
    toggleVillageTime();
    expect(getDisplaySettings().time).toBe('day');
    toggleVillageTime();
    expect(getDisplaySettings().time).toBe('night');
  });

  it('renders no nav rail or bottom nav, and one HUD with one Menu and one time toggle', () => {
    const html = renderToStaticMarkup(
      <GlobalShell activeView="shop" onNavigate={vi.fn()} onOpenUtilityMenu={vi.fn()}>
        <p>Shop</p>
      </GlobalShell>,
    );
    expect(html).toContain('class="wol-shell wol-shell--refined wol-shell--hud"');
    expect(html).not.toContain('wol-bottom-nav');
    expect(html).not.toContain('Main navigation');
    expect(html).not.toContain('wol-top-bar');
    expect(html.match(/aria-label="Menu"/g)).toHaveLength(1);
    expect(html.match(/aria-label="Switch to (day|night)"/g)).toHaveLength(1);
    expect(html).not.toMatch(/>(Friends|Wolf Village)</);
  });

  it('sends the brand home and binds the menu to the focus-return ref', () => {
    const onNavigate = vi.fn();
    const ref = React.createRef<HTMLButtonElement>();
    const onOpenUtilityMenu = vi.fn();
    const frame = ShellFrame({
      activeView: 'shop',
      onNavigate,
      onOpenUtilityMenu,
      utilityTriggerRef: ref,
      villageTime: 'night',
      children: null,
    }) as React.ReactElement;
    const hud = collect(frame, element => element.type === VillageHud)[0];
    const hudProps = propsOf(hud) as { onHome: () => void; menuRef: unknown; onOpenMenu: () => void };
    hudProps.onHome();
    expect(onNavigate).toHaveBeenCalledWith('home');
    expect(hudProps.menuRef).toBe(ref);
    expect(hudProps.onOpenMenu).toBe(onOpenUtilityMenu);
  });
});
