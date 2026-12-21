import React from 'react';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import GameAudioControls, { GameSoundControls, closesSoundPopover, type GameAudioControlsProps } from './GameAudioControls';

type AnyElement = React.ReactElement<Record<string, unknown>>;

/** Walk a React element tree (GameSoundControls has no hooks). */
const collect = (node: React.ReactNode, found: AnyElement[] = []): AnyElement[] => {
  if (Array.isArray(node)) {
    node.forEach(child => collect(child, found));
    return found;
  }
  if (!React.isValidElement(node)) return found;
  const element = node as AnyElement;
  found.push(element);
  collect(element.props.children as React.ReactNode, found);
  return found;
};

const props = (overrides: Partial<GameAudioControlsProps> = {}): GameAudioControlsProps => ({
  voiceEnabled: true,
  volume: 0.55,
  rate: 1.4,
  muted: false,
  onVoiceChange: vi.fn(),
  onVolumeChange: vi.fn(),
  onRateChange: vi.fn(),
  onMuteChange: vi.fn(),
  ...overrides,
});

const byLabel = (tree: AnyElement[], label: string) => {
  const element = tree.find(node => node.props['aria-label'] === label);
  if (!element) throw new Error(`no control named ${label}`);
  return element;
};

describe('Sound popover in the match header', () => {
  it('is one Sound button that controls a closed popover with the four audio controls', () => {
    const html = renderToStaticMarkup(<GameAudioControls {...props()} />);
    expect(html).toMatch(/<button[^>]*aria-expanded="false"[^>]*aria-controls="(game-sound-[^"]+)"[^>]*aria-label="Sound"/);
    const controlsId = html.match(/aria-controls="(game-sound-[^"]+)"/)?.[1];
    expect(html).toMatch(new RegExp(`id="${controlsId}"[^>]*role="group"[^>]*aria-label="Audio settings"[^>]*hidden=""`));
    for (const name of ['Toggle AI voice', 'Volume', 'Speech rate', 'Mute or unmute']) {
      expect(html).toContain(`aria-label="${name}"`);
    }
    for (const target of ['game-voice', 'game-volume', 'game-rate', 'game-mute']) {
      expect(html).toContain(`data-tour-target="${target}"`);
    }
    expect(html).toContain('55%');
    expect(html).toContain('1.4×');
  });

  it('keeps each control\'s behaviour', () => {
    const current = props();
    const tree = collect(GameSoundControls(current));
    (byLabel(tree, 'Toggle AI voice').props.onClick as () => void)();
    expect(current.onVoiceChange).toHaveBeenCalledWith(false);
    (byLabel(tree, 'Mute or unmute').props.onClick as () => void)();
    expect(current.onMuteChange).toHaveBeenCalledWith(true);
    (byLabel(tree, 'Volume').props.onChange as (event: unknown) => void)({ target: { value: '0.3' } });
    expect(current.onVolumeChange).toHaveBeenCalledWith(0.3);
    (byLabel(tree, 'Speech rate').props.onChange as (event: unknown) => void)({ target: { value: '0.8' } });
    expect(current.onRateChange).toHaveBeenCalledWith(0.8);
    expect(byLabel(tree, 'Volume').props).toMatchObject({ min: 0, max: 1, step: 0.05 });
    expect(byLabel(tree, 'Speech rate').props).toMatchObject({ min: 0.5, max: 2, step: 0.1 });
  });

  it('closes on Esc only while open, and not mid-composition', () => {
    expect(closesSoundPopover({ key: 'Escape', isComposing: false }, true)).toBe(true);
    expect(closesSoundPopover({ key: 'Escape', isComposing: false }, false)).toBe(false);
    expect(closesSoundPopover({ key: 'Escape', isComposing: true }, true)).toBe(false);
    expect(closesSoundPopover({ key: 'Enter', isComposing: false }, true)).toBe(false);
  });

  it('folds the header audio controls into the popover and keeps BGM, Fullscreen, Log and Exit as labelled icon buttons', () => {
    const screen = readFileSync(new URL('../screens/GameScreen.tsx', import.meta.url), 'utf8');
    const header = screen.slice(screen.indexOf('const gameHeader = ('), screen.indexOf('const gameSidebar = ('));
    expect(header).toContain('<GameAudioControls');
    expect(header).toContain("label={gameBgm.bgmEnabled ? 'Mute background music' : 'Unmute background music'}");
    expect(header).toContain('<MatchFullscreenButton />');
    expect(header).toContain('label="Open game log and records"');
    expect(header).toContain('label="exit the game"');
    expect(header.match(/<IconButton/g)).toHaveLength(3);
    expect(header).not.toMatch(/backdrop-blur|zinc-|text-\[/);
    const fullscreen = readFileSync(new URL('./MatchFullscreenButton.tsx', import.meta.url), 'utf8');
    expect(fullscreen).toContain("label={fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}");
  });
});
