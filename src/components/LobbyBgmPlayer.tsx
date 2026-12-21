import React, { useEffect, useId, useRef, useState } from 'react';
import { Music2, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import type { LobbyBgmController } from '../hooks/useLobbyBgm';
import { LOBBY_BGM_TRACKS } from '../services/lobbyBgmTracks';
import { IconButton, Panel } from '../ui';
import '../styles/village/hud.css';

interface Props {
  bgm?: LobbyBgmController;
  /** Start with the popover open (server-rendered tests). */
  defaultOpen?: boolean;
}

const FALLBACK_CONTROLLER: LobbyBgmController = {
  track: LOBBY_BGM_TRACKS[0],
  trackIndex: 0,
  trackCount: LOBBY_BGM_TRACKS.length,
  enabled: true,
  isPlaying: false,
  toggle: () => undefined,
  next: () => undefined,
  prev: () => undefined,
};

/** Transport controls inside the popover. Hook-free so tests can read its handlers. */
export const BgmTransport: React.FC<{ bgm: LobbyBgmController; titleId: string }> = ({ bgm, titleId }) => (
  <>
    <p className="vhud-music__now" id={titleId}>
      <span className="vhud-music__title">{bgm.track.title}</span>
      <span className="vhud-music__subtitle">{bgm.track.subtitle}</span>
    </p>
    <div className="vhud-music__controls">
      <IconButton label="Previous track" onClick={bgm.prev}>
        <SkipBack />
      </IconButton>
      <IconButton
        label={bgm.isPlaying ? 'Pause background music' : 'Play background music'}
        aria-pressed={bgm.isPlaying}
        onClick={bgm.toggle}
      >
        {bgm.isPlaying ? <Pause /> : <Play />}
      </IconButton>
      <IconButton label="Next track" onClick={bgm.next}>
        <SkipForward />
      </IconButton>
    </div>
  </>
);

/**
 * The village music control: one HUD button that opens a small paper popover
 * with the track name and previous / play-pause / next. Esc or a click
 * elsewhere closes it and focus returns to the button.
 */
const LobbyBgmPlayer: React.FC<Props> = ({ bgm = FALLBACK_CONTROLLER, defaultOpen = false }) => {
  const [open, setOpen] = useState(defaultOpen);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const uid = useId().replace(/:/g, '');
  const panelId = `vhud-music-${uid}`;
  const titleId = `vhud-music-title-${uid}`;

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  return (
    <div
      ref={rootRef}
      className="vhud-music"
      data-tour-target="bgm-player"
      data-bgm-playing={bgm.isPlaying ? 'true' : 'false'}
    >
      <IconButton
        ref={triggerRef}
        label="Music"
        aria-expanded={open}
        aria-controls={panelId}
        className="vhud-music__trigger"
        onClick={() => setOpen(value => !value)}
      >
        <Music2 />
      </IconButton>
      <Panel
        id={panelId}
        role="group"
        aria-labelledby={titleId}
        className="vhud-music__panel"
        hidden={!open}
      >
        <BgmTransport bgm={bgm} titleId={titleId} />
      </Panel>
    </div>
  );
};

export default LobbyBgmPlayer;
