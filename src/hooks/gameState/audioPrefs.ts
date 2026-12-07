import { useEffect, useState } from 'react';
import * as speechAudio from '../../services/speechAudio';
import type { GamePhase } from '../../types';

/**
 * Audio preferences (card: browser-tts-mvp), persisted with the same
 * try/catch localStorage pattern as the language pill (src/i18n/index.ts).
 * `isMuted` stays session-only exactly as before this card.
 */
export const AUDIO_PREFS_KEY = 'werewolf_audio_prefs';

export interface AudioPrefs {
  volume: number;   // 0–1, master volume
  rate: number;     // 0.5–2, speech rate
  enabled: boolean; // AI-voice toggle (default off — needs a user gesture)
}

export const DEFAULT_AUDIO_PREFS: AudioPrefs = { volume: 1, rate: 1, enabled: true };

export const clampAudioVolume = (volume: number): number => Math.max(0, Math.min(1, volume));
export const clampTtsRate = (rate: number): number => Math.max(0.5, Math.min(2, rate));

export const loadAudioPrefs = (): AudioPrefs => {
  try {
    const stored = localStorage.getItem(AUDIO_PREFS_KEY);
    if (!stored) return DEFAULT_AUDIO_PREFS;
    const parsed = JSON.parse(stored) as Partial<AudioPrefs>;
    return {
      volume: typeof parsed.volume === 'number' ? clampAudioVolume(parsed.volume) : DEFAULT_AUDIO_PREFS.volume,
      rate: typeof parsed.rate === 'number' ? clampTtsRate(parsed.rate) : DEFAULT_AUDIO_PREFS.rate,
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_AUDIO_PREFS.enabled,
    };
  } catch {
    return DEFAULT_AUDIO_PREFS;
  }
};

export const saveAudioPrefs = (prefs: AudioPrefs): void => {
  try {
    localStorage.setItem(AUDIO_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // localStorage unavailable (private mode) — prefs stay in memory.
  }
};

export function useAudioPrefs(phase: GamePhase) {
  const [isMuted, setIsMuted] = useState(false);
  // Audio prefs (browser-tts-mvp): restored from localStorage, synced to the
  // speechAudio service below. ttsEnabled defaults to OFF — flipping the
  // header toggle is the explicit user gesture the autoplay policy requires.
  const [audioVolume, setAudioVolume] = useState<number>(() => loadAudioPrefs().volume);
  const [ttsEnabled, setTtsEnabled] = useState<boolean>(() => loadAudioPrefs().enabled);
  const [ttsRate, setTtsRate] = useState<number>(() => loadAudioPrefs().rate);

  // Audio: mute cancels current speech immediately (speechAudio owns the API).
  useEffect(() => {
    speechAudio.setMuted(isMuted);
  }, [isMuted]);

  // Audio: sync preferences into the service and persist them (same
  // localStorage pattern as the language pill).
  useEffect(() => {
    speechAudio.setVolume(audioVolume);
    speechAudio.setRate(ttsRate);
    speechAudio.setEnabled(ttsEnabled);
    saveAudioPrefs({ volume: audioVolume, rate: ttsRate, enabled: ttsEnabled });
  }, [audioVolume, ttsRate, ttsEnabled]);

  // Audio: any phase change (incl. game over and returning to the lobby)
  // cancels in-flight speech. Presentation-only — never touches game flow.
  useEffect(() => {
    speechAudio.cancel();
  }, [phase]);

  return {
    isMuted,
    setIsMuted,
    audioVolume,
    setAudioVolume,
    ttsEnabled,
    setTtsEnabled,
    ttsRate,
    setTtsRate,
  };
}
