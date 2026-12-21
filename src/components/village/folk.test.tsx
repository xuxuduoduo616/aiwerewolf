import React from 'react';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MODE_12_PLAYER, MODE_9_PLAYER } from '../../constants';
import { getRoleShowcaseSpec } from '../../services/roleShowcaseConfig';
import { Role } from '../../types';
import FolkGallery, { HOW_TO_PLAY_LABEL, nextFolkEntry, type FolkGalleryProps } from './FolkGallery';
import VillageFolkView, { VILLAGE_FOLK_ROLES, createFolkControls, initialFolkEntry } from './VillageFolkView';
import {
  FOLK_ENTRIES,
  FOLK_GLYPHS,
  HOW_TO_PLAY,
  HOW_TO_PLAY_CLOSING,
  describeSetup,
  factionLine,
  winLine,
} from './folkContent';
import { createFolkVoice, type VoiceAudio } from './folkVoice';

// No DOM here: capture what each view registers for Esc instead of a window listener.
const escapeHandlers: Array<() => void> = [];
vi.mock('./useEscapeKey', async importOriginal => ({
  ...(await importOriginal<typeof import('./useEscapeKey')>()),
  useEscapeKey: (onEscape: () => void) => { escapeHandlers.push(onEscape); },
}));

beforeEach(() => {
  escapeHandlers.length = 0;
});

type Props = Record<string, unknown> & { children?: React.ReactNode };
const propsOf = (node: React.ReactElement): Props => node.props as Props;
const collect = (node: React.ReactNode, match: (element: React.ReactElement) => boolean): React.ReactElement[] => {
  if (Array.isArray(node)) return node.flatMap(child => collect(child, match));
  if (!React.isValidElement(node)) return [];
  const own = match(node) ? [node] : [];
  return own.concat(React.Children.toArray(propsOf(node).children).flatMap(child => collect(child, match)));
};
const visibleText = (node: React.ReactNode): string => {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(visibleText).join('');
  if (!React.isValidElement(node)) return '';
  if (propsOf(node)['aria-hidden'] === 'true') return '';
  return React.Children.toArray(propsOf(node).children).map(visibleText).join('');
};
const nameOf = (element: React.ReactElement): string => {
  const label = propsOf(element)['aria-label'];
  return typeof label === 'string' ? label : visibleText(element).replace(/\s+/g, ' ').trim();
};
const clickable = (tree: React.ReactNode, name: string) => {
  const matches = collect(tree, el => typeof propsOf(el).onClick === 'function' && nameOf(el) === name);
  expect(matches, `controls named "${name}"`).toHaveLength(1);
  return matches[0];
};

const galleryProps = (overrides: Partial<FolkGalleryProps> = {}): FolkGalleryProps => ({
  selected: Role.SEER,
  language: 'en',
  playing: false,
  onSelect: vi.fn(),
  onHearLine: vi.fn(),
  onBack: vi.fn(),
  ...overrides,
});

const folkCss = readFileSync(new URL('../../styles/village/folk.css', import.meta.url), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '');

const fakeAudio = () => {
  const made: Array<VoiceAudio & { src: string; play: ReturnType<typeof vi.fn>; pause: ReturnType<typeof vi.fn> }> = [];
  const factory = vi.fn((src: string) => {
    const audio = { src, currentTime: 3, onended: null, play: vi.fn(() => Promise.resolve()), pause: vi.fn() };
    made.push(audio);
    return audio;
  });
  return { made, factory };
};

describe('Village Folk gallery', () => {
  it('shows the selected portrait whole: full 3:4 image, no mask, clip or crop', () => {
    const html = renderToStaticMarkup(<FolkGallery {...galleryProps()} />);
    expect(html).toContain('<h1 id="village-folk-title" class="t-h3">Village Folk</h1>');
    const portrait = html.match(/<img[^>]*alt="Seer portrait"[^>]*>/)?.[0] ?? '';
    expect(portrait).toContain(`src="${getRoleShowcaseSpec(Role.SEER).portraitSrc}"`);
    expect(portrait).toContain('class="ui-scroll__image"');
    expect(portrait).not.toContain('style=');
    expect(html).not.toMatch(/mask-|clip-path|style="/i);
    expect(folkCss).not.toMatch(/mask|clip-path|object-fit|aspect-ratio|overflow:\s*hidden/);
    // The scroll is sized by width alone (the atom keeps the 3:4 image whole).
    expect(folkCss).toMatch(/\.folk__mount\s*\{[^}]*--scroll-width:/);
  });

  it('names the role with its seal, faction, power and win line from the engine', () => {
    const html = renderToStaticMarkup(<FolkGallery {...galleryProps({ selected: Role.WEREWOLF })} />);
    expect(html).toContain('<h2 id="folk-role-name" class="t-h2">Werewolf</h2>');
    expect(html).toContain(`>${FOLK_GLYPHS[Role.WEREWOLF]}</span>`);
    expect(html).toContain('ui-seal--cinnabar');
    expect(html).toContain('The pack');
    expect(html).toContain(winLine(Role.WEREWOLF));
    expect(factionLine(Role.SEER)).toBe('The village');
    expect(winLine(Role.HUNTER)).toBe('The village wins when no werewolf is left alive.');
    expect(Object.values(FOLK_GLYPHS)).toEqual(['狼', '卜', '巫', '猎', '痴', '民']);
    expect(renderToStaticMarkup(<FolkGallery {...galleryProps({ language: 'zh' })} />))
      .toContain('<h2 id="folk-role-name" class="t-h2">预言家</h2>');
  });

  it('offers six role scrolls plus How to play as one radio group', () => {
    const tree = FolkGallery(galleryProps());
    const radios = collect(tree, el => propsOf(el).role === 'radio');
    expect(radios.map(nameOf)).toEqual(['Werewolf', 'Seer', 'Witch', 'Hunter', 'Idiot', 'Villager', HOW_TO_PLAY_LABEL]);
    expect(radios.map(radio => propsOf(radio)['aria-checked'])).toEqual([false, true, false, false, false, false, false]);
    expect(radios.map(radio => propsOf(radio).tabIndex)).toEqual([-1, 0, -1, -1, -1, -1, -1]);
    expect(collect(tree, el => propsOf(el).role === 'radiogroup').map(nameOf)).toEqual(['Roles']);
    // Thumbnails are decorative: the radio carries the name.
    const html = renderToStaticMarkup(<FolkGallery {...galleryProps()} />);
    expect(html.match(/<img[^>]*alt=""[^>]*>/g)).toHaveLength(6);
    expect(VILLAGE_FOLK_ROLES).toHaveLength(6);
  });

  it('moves the selection with arrow keys, Home and End', () => {
    expect(nextFolkEntry('ArrowRight', Role.SEER)).toBe(Role.WITCH);
    expect(nextFolkEntry('ArrowDown', Role.SEER)).toBe(Role.WITCH);
    expect(nextFolkEntry('ArrowLeft', Role.WEREWOLF)).toBe(HOW_TO_PLAY);
    expect(nextFolkEntry('ArrowRight', HOW_TO_PLAY)).toBe(Role.WEREWOLF);
    expect(nextFolkEntry('Home', Role.IDIOT)).toBe(Role.WEREWOLF);
    expect(nextFolkEntry('End', Role.IDIOT)).toBe(HOW_TO_PLAY);
    expect(nextFolkEntry('a', Role.IDIOT)).toBeNull();

    const props = galleryProps();
    const group = collect(FolkGallery(props), el => propsOf(el).role === 'radiogroup')[0];
    const focus = vi.fn();
    const event = {
      key: 'ArrowRight',
      preventDefault: vi.fn(),
      currentTarget: { querySelectorAll: () => FOLK_ENTRIES.map(() => ({ focus })) },
    };
    (propsOf(group).onKeyDown as (e: unknown) => void)(event);
    expect(props.onSelect).toHaveBeenCalledWith(Role.WITCH);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(focus).toHaveBeenCalledOnce();

    press(clickable(FolkGallery(props), 'Hunter'));
    expect(props.onSelect).toHaveBeenLastCalledWith(Role.HUNTER);
  });

  it('shows a one-page rules summary on the How to play scroll, counted from the boards', () => {
    expect(describeSetup(MODE_9_PLAYER)).toBe('3 werewolves, Seer, Witch, Hunter, 3 villagers');
    expect(describeSetup(MODE_12_PLAYER)).toBe('4 werewolves, Seer, Witch, Hunter, Idiot, 4 villagers');
    const html = renderToStaticMarkup(<FolkGallery {...galleryProps({ selected: HOW_TO_PLAY })} />);
    expect(html).toContain('<h2 id="folk-rules-title" class="t-h2">How to play</h2>');
    expect(html).toContain('9 players: 3 werewolves, Seer, Witch, Hunter, 3 villagers.');
    expect(html).toContain('12 players: 4 werewolves, Seer, Witch, Hunter, Idiot, 4 villagers.');
    expect(html).toContain('A tied vote exiles no one.');
    expect(html).toContain(HOW_TO_PLAY_CLOSING);
    expect(html).not.toContain('Hear their line');
    expect(html).not.toMatch(/alt="[^"]+ portrait"/);
  });

  it('routes back to the village', () => {
    const props = galleryProps();
    press(clickable(FolkGallery(props), 'Back to the village'));
    expect(props.onBack).toHaveBeenCalledOnce();
  });
});

describe('Village Folk voice line', () => {
  it('creates no audio until played, and stops the old line when a new one starts', () => {
    const { made, factory } = fakeAudio();
    const voice = createFolkVoice(factory);
    expect(factory).not.toHaveBeenCalled();
    voice.stop();

    voice.play('/a.mp3');
    expect(made).toHaveLength(1);
    expect(made[0].play).toHaveBeenCalledOnce();
    expect(voice.isPlaying()).toBe(true);

    voice.play('/b.mp3');
    expect(made[0].pause).toHaveBeenCalledOnce();
    expect(made[0].currentTime).toBe(0);
    voice.stop();
    expect(made[1].pause).toHaveBeenCalledOnce();
    expect(voice.isPlaying()).toBe(false);
  });

  it('ignores a refused play() from a line that is no longer current', async () => {
    let reject: () => void = () => {};
    const first = { currentTime: 0, onended: null, pause: vi.fn(), play: vi.fn(() => new Promise<void>((_, no) => { reject = () => no(new Error('AbortError')); })) };
    const second = { currentTime: 0, onended: null, pause: vi.fn(), play: vi.fn(() => Promise.resolve()) };
    const voice = createFolkVoice(vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second));
    const firstEnd = vi.fn();
    voice.play('/a.mp3', firstEnd);
    voice.play('/b.mp3');
    reject();
    await Promise.resolve();
    await Promise.resolve();
    expect(firstEnd).not.toHaveBeenCalled();
    expect(voice.isPlaying()).toBe(true);
  });

  it('plays only from the button, in the display language, and stops on change, replay and leave', () => {
    const voice = { play: vi.fn(), stop: vi.fn(), isPlaying: vi.fn(() => false) };
    const setSelected = vi.fn();
    const setPlaying = vi.fn();
    const onBack = vi.fn();
    const controls = createFolkControls(voice, 'zh', setSelected, setPlaying, onBack);

    controls.hearLine(Role.WITCH, false);
    expect(voice.play).toHaveBeenCalledWith(getRoleShowcaseSpec(Role.WITCH).voiceSrc.zh, expect.any(Function));
    expect(setPlaying).toHaveBeenLastCalledWith(true);

    controls.select(Role.HUNTER);
    expect(voice.stop).toHaveBeenCalledTimes(1);
    expect(setSelected).toHaveBeenCalledWith(Role.HUNTER);
    expect(setPlaying).toHaveBeenLastCalledWith(false);

    controls.hearLine(Role.HUNTER, true);
    expect(voice.stop).toHaveBeenCalledTimes(2);
    expect(voice.play).toHaveBeenCalledTimes(1);

    controls.hearLine(HOW_TO_PLAY, false);
    expect(voice.play).toHaveBeenCalledTimes(1);

    controls.leave();
    expect(voice.stop).toHaveBeenCalledTimes(4);
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('marks the button pressed while the line plays and calls back on click', () => {
    const props = galleryProps({ playing: true });
    const button = clickable(FolkGallery(props), 'Hear their line');
    expect(propsOf(button)['aria-pressed']).toBe(true);
    press(button);
    expect(props.onHearLine).toHaveBeenCalledOnce();
  });
});

describe('VillageFolkView', () => {
  it('opens on the given role, or the Werewolf, without touching audio', () => {
    expect(initialFolkEntry(Role.IDIOT)).toBe(Role.IDIOT);
    expect(initialFolkEntry()).toBe(Role.WEREWOLF);
    // Audio would throw here (no Audio in node): rendering must not create any.
    const html = renderToStaticMarkup(<VillageFolkView onBack={vi.fn()} initialRole={Role.IDIOT} language="en" />);
    expect(html).toContain('alt="Idiot portrait"');
    expect(html).toContain('Hear their line');
  });

  it('returns to the village on Esc', () => {
    const onBack = vi.fn();
    renderToStaticMarkup(<VillageFolkView onBack={onBack} language="en" />);
    expect(escapeHandlers).toHaveLength(1);
    escapeHandlers[0]();
    expect(onBack).toHaveBeenCalledOnce();
  });
});

function press(element: React.ReactElement) {
  (propsOf(element).onClick as () => void)();
}

describe('Village Folk voice volume', () => {
  it('plays the line at the saved voice volume', () => {
    const { made, factory } = fakeAudio();
    createFolkVoice(factory, () => 0.5).play('/a.mp3');
    expect(made).toHaveLength(1);
    expect(made[0].volume).toBe(0.5);
  });

  it('plays nothing at voice volume 0 and ends the line at once', () => {
    const { factory } = fakeAudio();
    const onEnd = vi.fn();
    const voice = createFolkVoice(factory, () => 0);
    voice.play('/a.mp3', onEnd);
    expect(factory).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledOnce();
    expect(voice.isPlaying()).toBe(false);
  });
});
