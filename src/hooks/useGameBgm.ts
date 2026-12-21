import { useCallback, useEffect, useRef, useState } from 'react';
import type { GamePhase } from '../types';
import {
  getSharedBgmAudioContext,
  loadBgmAudioBuffer,
  readBgmPrefs,
  subscribeBgmPrefs,
  writeBgmPrefs,
} from '../services/bgmPrefs';
import {
  GameBgmEngine,
  resolveMatchBgmMovement,
  type MatchBgmMovement,
} from '../services/gameBgmEngine';
import { isAudiblySpeaking, subscribeSpeechActivity } from '../services/speechAudio';
import { useAudioSettings } from '../settings/audioSettings';

export { GAME_BGM_SOURCES, resolveMatchBgmMovement, type MatchBgmMovement } from '../services/gameBgmEngine';

export interface GameBgmOptions {
  phase: GamePhase;
  isMuted: boolean;
  volume: number;
  isPaused: boolean;
  overlayActive: boolean;
  urgentVote: boolean;
}

export interface GameBgmState {
  bgmEnabled: boolean;
  movement: MatchBgmMovement | null;
  isDuckedForSpeech: boolean;
  toggleBgm: () => void;
}

const SPEECH_RELEASE_DEBOUNCE_MS = 480;

/**
 * Adaptive match soundtrack: creeping dread (`night`), cold suspicion (`day`), suffocating
 * countdown (`vote`) and the reflective `epilogue`. It ducks and darkens while an AI voice is
 * audible. GameBgmEngine owns the audio nodes; this hook only feeds it match state.
 */
export const useGameBgm = ({
  phase,
  isMuted,
  volume,
  isPaused,
  overlayActive,
  urgentVote,
}: GameBgmOptions): GameBgmState => {
  const [bgmEnabled, setBgmEnabled] = useState<boolean>(() => readBgmPrefs().enabled);
  const [speechDucked, setSpeechDucked] = useState<boolean>(() => isAudiblySpeaking());

  const movement = resolveMatchBgmMovement(phase);
  // The Settings music level scales the match soundtrack live, as it does the lobby's.
  const { musicVolume } = useAudioSettings();

  // Sync with shared BGM preference
  useEffect(() => subscribeBgmPrefs(prefs => setBgmEnabled(prefs.enabled)), []);

  // Track real-time Qwen / browser TTS speech with smooth multi-chunk hold debounce
  useEffect(() => {
    let releaseTimer: number | undefined;
    const apply = (audible: boolean) => {
      if (releaseTimer !== undefined) {
        window.clearTimeout(releaseTimer);
        releaseTimer = undefined;
      }
      if (audible) {
        setSpeechDucked(true);
      } else {
        releaseTimer = window.setTimeout(() => {
          setSpeechDucked(false);
        }, SPEECH_RELEASE_DEBOUNCE_MS);
      }
    };
    apply(isAudiblySpeaking());
    const unsub = subscribeSpeechActivity(apply);
    return () => {
      unsub();
      if (releaseTimer !== undefined) window.clearTimeout(releaseTimer);
    };
  }, []);

  const engineRef = useRef<GameBgmEngine | null>(null);
  const audible = bgmEnabled && !isMuted && volume > 0;

  useEffect(() => {
    const engine = new GameBgmEngine({
      getContext: getSharedBgmAudioContext,
      loadBuffer: loadBgmAudioBuffer,
    });
    engineRef.current = engine;

    // Autoplay rules, calls and tab switches can suspend the context at any time.
    const wake = () => {
      if (document.visibilityState !== 'hidden') engine.sync();
    };
    window.addEventListener('pointerdown', wake, { passive: true });
    window.addEventListener('keydown', wake);
    document.addEventListener('visibilitychange', wake);
    return () => {
      window.removeEventListener('pointerdown', wake);
      window.removeEventListener('keydown', wake);
      document.removeEventListener('visibilitychange', wake);
      engineRef.current = null;
      engine.dispose();
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setMix({ volume, musicVolume, speechDucked, overlayActive, isPaused, urgentVote });
  }, [isPaused, musicVolume, overlayActive, speechDucked, urgentVote, volume]);

  useEffect(() => {
    engineRef.current?.setMovement(audible ? movement : null);
  }, [audible, movement]);

  // Decode the other match tracks once music is wanted, so later phase changes start at once.
  useEffect(() => {
    if (audible) engineRef.current?.prepare(['night', 'day', 'vote']);
  }, [audible]);

  const toggleBgm = useCallback(() => {
    const ctx = getSharedBgmAudioContext();
    if (ctx?.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
    writeBgmPrefs({ enabled: !bgmEnabled });
  }, [bgmEnabled]);

  return {
    bgmEnabled,
    movement,
    isDuckedForSpeech: speechDucked,
    toggleBgm,
  };
};
