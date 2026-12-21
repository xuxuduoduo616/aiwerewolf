import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import LobbyBgmPlayer, { BgmTransport } from './LobbyBgmPlayer';
import {
  LOBBY_BGM_TRACKS,
  nextTrackIndex,
  normalizeTrackIndex,
  prevTrackIndex,
} from '../services/lobbyBgmTracks';
import { GAME_BGM_SOURCES, resolveMatchBgmMovement } from '../hooks/useGameBgm';
import { GamePhase } from '../types';
import * as speechAudio from '../services/speechAudio';

describe('LobbyBgmPlayer, HUD music popover & adaptive match soundtrack', () => {
  it('registers Red Dust Inn, Blue and White Porcelain, and Chrysanthemum Terrace and wraps playlist indices cleanly', () => {
    expect(LOBBY_BGM_TRACKS).toEqual([
      {
        id: 'red-dust-inn',
        title: 'Red Dust Inn',
        subtitle: 'Jianghu Instrumental',
        src: '/assets/bgm/hongchen-kezhan.mp3',
      },
      {
        id: 'blue-and-white-porcelain',
        title: 'Blue and White Porcelain',
        subtitle: 'Jianghu Instrumental',
        src: '/assets/bgm/qinghua-ci.mp3',
      },
      {
        id: 'chrysanthemum-terrace',
        title: 'Chrysanthemum Terrace',
        subtitle: 'Jianghu Instrumental',
        src: '/assets/bgm/juhua-tai.mp3',
      },
    ]);

    for (const track of LOBBY_BGM_TRACKS) {
      expect(track.title).not.toMatch(/[\p{Script=Han}]/u);
      expect(track.subtitle).not.toMatch(/[\p{Script=Han}]/u);
    }

    expect(nextTrackIndex(0, 1)).toBe(0);
    expect(prevTrackIndex(0, 1)).toBe(0);
    expect(nextTrackIndex(0)).toBe(1);
    expect(nextTrackIndex(1)).toBe(2);
    expect(nextTrackIndex(2)).toBe(0);
    expect(prevTrackIndex(0)).toBe(2);
    expect(nextTrackIndex(0, 4)).toBe(1);
    expect(nextTrackIndex(3, 4)).toBe(0);
    expect(prevTrackIndex(0, 4)).toBe(3);
    expect(normalizeTrackIndex(-1, 3)).toBe(2);
  });

  it('renders one Music HUD button whose popover names the track and holds the transport', () => {
    const controller = {
      track: LOBBY_BGM_TRACKS[0],
      trackIndex: 0,
      trackCount: 1,
      enabled: true,
      isPlaying: true,
      toggle: vi.fn(),
      next: vi.fn(),
      prev: vi.fn(),
    };
    const closedHtml = renderToStaticMarkup(<LobbyBgmPlayer bgm={controller} />);
    expect(closedHtml).toContain('data-tour-target="bgm-player"');
    expect(closedHtml).toContain('data-bgm-playing="true"');
    const trigger = (html: string) => html.match(/<button[^>]*aria-label="Music"[^>]*>/)?.[0] ?? '';
    expect(trigger(closedHtml)).toContain('aria-expanded="false"');
    const panel = (html: string) => html.match(/<div[^>]*vhud-music__panel[^>]*>/)?.[0] ?? '';
    expect(panel(closedHtml)).toContain('hidden=""');
    expect(closedHtml).not.toMatch(/[\p{Script=Han}]/u);

    const openHtml = renderToStaticMarkup(<LobbyBgmPlayer bgm={controller} defaultOpen />);
    expect(trigger(openHtml)).toContain('aria-expanded="true"');
    expect(panel(openHtml)).not.toContain('hidden');
    expect(openHtml).toContain('Red Dust Inn');
    expect(openHtml).toContain('aria-label="Previous track"');
    expect(openHtml).toContain('aria-label="Pause background music"');
    expect(openHtml).toContain('aria-pressed="true"');
    expect(openHtml).toContain('aria-label="Next track"');

    const pausedHtml = renderToStaticMarkup(<LobbyBgmPlayer bgm={{ ...controller, isPlaying: false }} defaultOpen />);
    expect(pausedHtml).toContain('data-bgm-playing="false"');
    expect(pausedHtml).toContain('aria-label="Play background music"');
    expect(pausedHtml).toContain('aria-pressed="false"');
  });

  it('wires previous, play-pause and next to the controller and keeps the tour target', () => {
    const controller = {
      track: LOBBY_BGM_TRACKS[1],
      trackIndex: 1,
      trackCount: 3,
      enabled: true,
      isPlaying: false,
      toggle: vi.fn(),
      next: vi.fn(),
      prev: vi.fn(),
    };
    const tree = BgmTransport({ bgm: controller, titleId: 'now' }) as React.ReactElement<{ children: React.ReactNode }>;
    const buttons = React.Children.toArray(tree.props.children)
      .flatMap(child => (React.isValidElement<{ children?: React.ReactNode }>(child) ? React.Children.toArray(child.props.children) : []))
      .filter((child): child is React.ReactElement<{ label: string; onClick: () => void }> =>
        React.isValidElement(child) && typeof (child.props as { label?: unknown }).label === 'string');
    expect(buttons.map(button => button.props.label)).toEqual(['Previous track', 'Play background music', 'Next track']);
    buttons.forEach(button => button.props.onClick());
    expect(controller.prev).toHaveBeenCalledOnce();
    expect(controller.toggle).toHaveBeenCalledOnce();
    expect(controller.next).toHaveBeenCalledOnce();

  });

  it('maps game phases to distinct Night, Day, Exile Vote, and Epilogue Jianghu movements', () => {
    expect(resolveMatchBgmMovement(GamePhase.LOBBY)).toBeNull();
    expect(resolveMatchBgmMovement(GamePhase.NIGHT_START)).toBe('night');
    expect(resolveMatchBgmMovement(GamePhase.NIGHT_WEREWOLVES)).toBe('night');
    expect(resolveMatchBgmMovement(GamePhase.NIGHT_SEER)).toBe('night');
    expect(resolveMatchBgmMovement(GamePhase.NIGHT_WITCH)).toBe('night');
    expect(resolveMatchBgmMovement(GamePhase.DAY_ANNOUNCE)).toBe('day');
    expect(resolveMatchBgmMovement(GamePhase.DAY_DISCUSSION)).toBe('day');
    expect(resolveMatchBgmMovement(GamePhase.DAY_VOTING)).toBe('vote');
    expect(resolveMatchBgmMovement(GamePhase.DAY_HUNTER_CHECK)).toBe('vote');
    expect(resolveMatchBgmMovement(GamePhase.DAY_HUNTER_SHOT)).toBe('vote');
    expect(resolveMatchBgmMovement(GamePhase.GAME_OVER)).toBe('epilogue');

    expect(GAME_BGM_SOURCES.night).toBe('/assets/bgm/game-night-bgm.mp3?v=3');
    expect(GAME_BGM_SOURCES['night-clock']).toBe('/assets/bgm/game-night-clock-bgm.mp3?v=3');
    expect(GAME_BGM_SOURCES.day).toBe('/assets/bgm/game-day-bgm.mp3?v=3');
    expect(GAME_BGM_SOURCES.vote).toBe('/assets/bgm/game-vote-bgm.mp3?v=3');
    expect(GAME_BGM_SOURCES.epilogue).toBe('/assets/bgm/hongchen-kezhan.mp3');
  });

  it('broadcasts real-time speech activity events so match BGM ducks and shifts timbre during AI speech', async () => {
    speechAudio.__test.resetAll();
    const events: boolean[] = [];
    const unsubscribe = speechAudio.subscribeSpeechActivity(active => events.push(active));

    let capturedUtterance: speechAudio.UtteranceLike | null = null;
    class FakeUtterance implements speechAudio.UtteranceLike {
      text: string;
      lang = 'en-US';
      volume = 1;
      rate = 1;
      voice: speechAudio.VoiceLike | null = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(text: string) {
        this.text = text;
        capturedUtterance = this;
      }
    }

    speechAudio.__test.inject(
      {
        speak: () => undefined,
        cancel: () => undefined,
        getVoices: () => [{ name: 'Samantha', lang: 'en-US', voiceURI: 'samantha', default: true }],
      },
      FakeUtterance,
    );
    speechAudio.setEnabled(true);

    const pending = speechAudio.enqueue('Player four hesitated before voting.', 'en-US', 2, 'log-duck-1');
    expect(speechAudio.isAudiblySpeaking()).toBe(true);
    expect(events).toEqual([true]);

    capturedUtterance!.onend?.();
    await pending;
    expect(speechAudio.isAudiblySpeaking()).toBe(false);
    expect(events).toEqual([true, false]);

    unsubscribe();
    speechAudio.__test.resetAll();
  });
});
