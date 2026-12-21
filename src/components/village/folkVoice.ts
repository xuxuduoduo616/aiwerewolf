import { loadAudioPrefs } from '../../hooks/gameState/audioPrefs';

/** The bit of HTMLAudioElement the voice line needs; tests pass a fake. */
export interface VoiceAudio {
  play(): Promise<void> | void;
  volume?: number;
  pause(): void;
  currentTime: number;
  onended: (() => void) | null;
}

export type VoiceAudioFactory = (src: string) => VoiceAudio;

export interface FolkVoice {
  /** Plays one line, stopping any line already playing. */
  play(src: string, onEnd?: () => void): void;
  /** Stops the current line, if any. Safe to call at any time. */
  stop(): void;
  isPlaying(): boolean;
}

// HTMLAudioElement's handler takes an Event; the controller never reads it.
const browserAudio: VoiceAudioFactory = src => new Audio(src) as unknown as VoiceAudio;

/** The AI voice level from Settings (`werewolf_audio_prefs.volume`), 0–1. */
const savedVoiceVolume = (): number => loadAudioPrefs().volume;

/**
 * A role's spoken line. Audio is created only when `play` is called (a click),
 * never on render, and `stop` runs when the role changes or the panel closes.
 * It plays at the voice volume read at that moment; at 0 it plays nothing.
 */
export const createFolkVoice = (
  createAudio: VoiceAudioFactory = browserAudio,
  getVolume: () => number = savedVoiceVolume,
): FolkVoice => {
  let current: VoiceAudio | null = null;

  const stop = () => {
    if (!current) return;
    current.onended = null;
    current.pause();
    current.currentTime = 0;
    current = null;
  };

  return {
    play(src, onEnd) {
      stop();
      const volume = Math.max(0, Math.min(1, getVolume()));
      if (!(volume > 0)) {
        onEnd?.();
        return;
      }
      const audio = createAudio(src);
      audio.volume = volume;
      current = audio;
      audio.onended = () => {
        if (current === audio) current = null;
        onEnd?.();
      };
      try {
        const pending = audio.play();
        // Autoplay refusals and missing files end the line quietly.
        if (pending && typeof pending.catch === 'function') {
          pending.catch(() => {
            // A pause() from a newer line also rejects this play(): only the
            // current line may report its own end.
            if (current !== audio) return;
            current = null;
            onEnd?.();
          });
        }
      } catch {
        current = null;
        onEnd?.();
      }
    },
    stop,
    isPlaying: () => current !== null,
  };
};
