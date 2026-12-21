import React, { useEffect, useId, useRef, useState } from 'react';
import { Power, Volume2, VolumeX } from 'lucide-react';
import { IconButton } from '../ui';

export interface GameAudioControlsProps {
  voiceEnabled: boolean;
  volume: number;
  rate: number;
  muted: boolean;
  onVoiceChange: (enabled: boolean) => void;
  onVolumeChange: (volume: number) => void;
  onRateChange: (rate: number) => void;
  onMuteChange: (muted: boolean) => void;
}

/**
 * The four match audio controls: AI voice, volume, speech rate and mute. Same
 * names, values and callbacks as before they moved into the Sound popover; the
 * preferences they drive keep their storage (useGameState owns it).
 */
export function GameSoundControls({
  voiceEnabled, volume, rate, muted, onVoiceChange, onVolumeChange, onRateChange, onMuteChange,
}: GameAudioControlsProps) {
  return (
    <>
      <button type="button" className="game-audio-switch" data-tour-target="game-voice"
        onClick={() => onVoiceChange(!voiceEnabled)} aria-pressed={voiceEnabled}
        title="Toggle AI voice" aria-label="Toggle AI voice">
        <span className="game-audio-label">AI Voice</span>
        <span className={voiceEnabled ? 'game-audio-state game-audio-state--on' : 'game-audio-state'}>
          <Power size={16} aria-hidden="true" />{voiceEnabled ? 'On' : 'Off'}
        </span>
      </button>
      <label className="game-audio-field" data-tour-target="game-volume">
        <span className="game-audio-label">Volume <span className="game-audio-value">{Math.round(volume * 100)}%</span></span>
        <input type="range" min={0} max={1} step={0.05} value={volume}
          onChange={event => onVolumeChange(Number(event.target.value))}
          className="game-audio-slider" title="Volume" aria-label="Volume"
          aria-valuetext={`${Math.round(volume * 100)} percent`} />
      </label>
      <label className="game-audio-field" data-tour-target="game-rate">
        <span className="game-audio-label">Speech rate <span className="game-audio-value">{rate.toFixed(1)}×</span></span>
        <input type="range" min={0.5} max={2} step={0.1} value={rate}
          onChange={event => onRateChange(Number(event.target.value))}
          className="game-audio-slider" title="Speech rate" aria-label="Speech rate"
          aria-valuetext={`${rate.toFixed(1)} times normal speed`} />
      </label>
      <button type="button" className="game-audio-switch" data-tour-target="game-mute"
        onClick={() => onMuteChange(!muted)} aria-pressed={muted}
        title="Mute or unmute" aria-label="Mute or unmute">
        <span className="game-audio-label">Sound</span>
        <span className="game-audio-state">
          {muted ? <VolumeX size={16} aria-hidden="true" /> : <Volume2 size={16} aria-hidden="true" />}
          {muted ? 'Muted' : 'On'}
        </span>
      </button>
    </>
  );
}

type PopoverKeyEvent = Pick<KeyboardEvent, 'key' | 'isComposing'>;

/** Esc inside the Sound popover closes it (and goes no further). */
export const closesSoundPopover = (event: PopoverKeyEvent, open: boolean): boolean =>
  open && event.key === 'Escape' && !event.isComposing;

/**
 * One Sound button in the match header. It opens a paper popover with the four
 * audio controls. Esc or a press outside closes it; Esc returns focus to Sound.
 */
export default function GameAudioControls(props: GameAudioControlsProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverId = `game-sound-${useId().replace(/:/g, '')}`;

  useEffect(() => {
    if (!open) return;
    const closeOnOutsidePress = (event: PointerEvent) => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', closeOnOutsidePress);
    return () => document.removeEventListener('pointerdown', closeOnOutsidePress);
  }, [open]);

  return (
    <div
      ref={rootRef}
      className="game-sound"
      onKeyDown={event => {
        if (!closesSoundPopover(event.nativeEvent, open)) return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }}
    >
      <IconButton
        ref={triggerRef}
        label="Sound"
        className="game-header-button"
        aria-expanded={open}
        aria-controls={popoverId}
        onClick={() => setOpen(current => !current)}
      >
        {props.muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
      </IconButton>
      <div id={popoverId} className="game-sound__popover game-room-audio-controls" role="group" aria-label="Audio settings" hidden={!open}>
        <GameSoundControls {...props} />
      </div>
    </div>
  );
}
