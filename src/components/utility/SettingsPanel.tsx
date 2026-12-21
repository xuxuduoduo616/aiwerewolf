import React, { useEffect, useId, useState } from 'react';
import type { DisplayLanguage } from '../../i18n';
import { Button, Segmented, type SegmentedOption } from '../../ui';
import { readBgmPrefs, subscribeBgmPrefs, writeBgmPrefs } from '../../services/bgmPrefs';
import {
  BRIGHTNESS_MAX, BRIGHTNESS_MIN, BRIGHTNESS_STEP, DAY_END_HOUR, DAY_START_HOUR, DEFAULT_DISPLAY_SETTINGS,
  updateDisplaySettings, useDisplaySettings,
  type MotionPreference, type TextSize, type VillageTimeMode,
} from '../../settings/displaySettings';
import { updateAudioSettings, useAudioSettings, VOLUME_STEP, volumePercent } from '../../settings/audioSettings';
import '../../styles/village/settings.css';

export const TIME_OPTIONS: readonly SegmentedOption<VillageTimeMode>[] = [
  { value: 'night', label: 'Village Night' },
  { value: 'day', label: 'Village Day' },
  { value: 'auto', label: 'Follow my clock' },
];
export const TEXT_SIZE_OPTIONS: readonly SegmentedOption<TextSize>[] = [
  { value: 'standard', label: 'Standard' },
  { value: 'large', label: 'Large' },
  { value: 'largest', label: 'Largest' },
];
export const MOTION_OPTIONS: readonly SegmentedOption<MotionPreference>[] = [
  { value: 'system', label: 'Follow system' },
  { value: 'full', label: 'Full' },
  { value: 'reduced', label: 'Reduced' },
];
type OnOff = 'on' | 'off';
const ON_OFF: readonly SegmentedOption<OnOff>[] = [
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
];

const hour = (value: number) => `${String(value).padStart(2, '0')}:00`;

/** The AI voice switch and level live in the game's audio preferences (werewolf_audio_prefs). */
export interface VoiceControls {
  enabled: boolean;
  volume: number;
  onEnabledChange: (enabled: boolean) => void;
  onVolumeChange: (volume: number) => void;
}

interface Props {
  displayLanguage: DisplayLanguage;
  onToggleLanguage: () => void;
  voice?: VoiceControls;
}

/** One setting: name and hint on the left, the control on the right (stacked on phones). */
const SettingRow: React.FC<{ title: string; hint?: React.ReactNode; hintId?: string; children: React.ReactNode }> = ({
  title, hint, hintId, children,
}) => (
  <div className="vs-row">
    <div className="vs-row__text">
      <p className="vs-row__title">{title}</p>
      {hint && <p id={hintId} className="vs-row__hint">{hint}</p>}
    </div>
    <div className="vs-row__control">{children}</div>
  </div>
);

const VolumeSlider: React.FC<{ label: string; value: number; onChange: (value: number) => void; describedBy?: string }> = ({
  label, value, onChange, describedBy,
}) => (
  <div className="vs-slider">
    <input
      type="range"
      className="vs-range"
      aria-label={label}
      aria-describedby={describedBy}
      min={0}
      max={1}
      step={VOLUME_STEP}
      value={value}
      aria-valuetext={volumePercent(value)}
      onChange={event => onChange(Number(event.target.value))}
    />
    <output className="vs-slider__value">{volumePercent(value)}</output>
  </div>
);

const useMusicEnabled = (): boolean => {
  const [enabled, setEnabled] = useState(() => readBgmPrefs().enabled);
  useEffect(() => subscribeBgmPrefs(prefs => setEnabled(prefs.enabled)), []);
  return enabled;
};

const SettingsPanel: React.FC<Props> = ({ displayLanguage, onToggleLanguage, voice }) => {
  const { time, timeMode, brightness, textSize, motion } = useDisplaySettings();
  const { musicVolume } = useAudioSettings();
  const musicEnabled = useMusicEnabled();
  const ids = useId().replace(/:/g, '');
  const id = (name: string) => `vs-${ids}-${name}`;

  return (
    <div className="vs-panel">
      <section className="vs-section" aria-labelledby={id('display')}>
        <h2 id={id('display')} className="vs-section__title">Display</h2>
        <SettingRow
          title="Village time"
          hint={timeMode === 'auto'
            ? `Day from ${hour(DAY_START_HOUR)} to ${hour(DAY_END_HOUR)} by your clock. It is ${time === 'day' ? 'day' : 'night'} in the village now.`
            : 'Night phases in a match stay dark either way.'}
        >
          <Segmented label="Village time" options={TIME_OPTIONS} value={timeMode} onChange={value => updateDisplaySettings({ time: value })} />
        </SettingRow>
        <SettingRow title="Brightness" hint="For your screen and room. The painting keeps its colours.">
          <div className="vs-slider">
            <input
              type="range"
              className="vs-range"
              aria-label="Brightness"
              min={BRIGHTNESS_MIN}
              max={BRIGHTNESS_MAX}
              step={BRIGHTNESS_STEP}
              value={brightness}
              aria-valuetext={`${brightness}%`}
              onChange={event => updateDisplaySettings({ brightness: Number(event.target.value) })}
            />
            <output className="vs-slider__value">{brightness}%</output>
            <Button
              variant="text"
              disabled={brightness === DEFAULT_DISPLAY_SETTINGS.brightness}
              onClick={() => updateDisplaySettings({ brightness: DEFAULT_DISPLAY_SETTINGS.brightness })}
            >Reset</Button>
          </div>
        </SettingRow>
        <SettingRow title="Text size" hint="Menus, letters and the match log grow together.">
          <Segmented label="Text size" options={TEXT_SIZE_OPTIONS} value={textSize} onChange={value => updateDisplaySettings({ textSize: value })} />
        </SettingRow>
        <SettingRow title="Motion" hint="Reduced keeps the painting still and opens panels without sliding.">
          <Segmented label="Motion" options={MOTION_OPTIONS} value={motion} onChange={value => updateDisplaySettings({ motion: value })} />
        </SettingRow>
      </section>

      <section className="vs-section" aria-labelledby={id('sound')}>
        <h2 id={id('sound')} className="vs-section__title">Sound</h2>
        <SettingRow title="Music" hint="The village and match soundtrack.">
          <Segmented label="Music" options={ON_OFF} value={musicEnabled ? 'on' : 'off'} onChange={value => writeBgmPrefs({ enabled: value === 'on' })} />
        </SettingRow>
        <SettingRow title="Music volume" hint="How loud the village soundtrack plays." hintId={id('music-hint')}>
          <VolumeSlider label="Music volume" value={musicVolume} describedBy={id('music-hint')} onChange={value => updateAudioSettings({ musicVolume: value })} />
        </SettingRow>
        {voice && (
          <>
            <SettingRow title="AI voice" hint="AI players read their speeches aloud in a match.">
              <Segmented label="AI voice" options={ON_OFF} value={voice.enabled ? 'on' : 'off'} onChange={value => voice.onEnabledChange(value === 'on')} />
            </SettingRow>
            <SettingRow title="Voice volume" hint="AI speech in a match. The match soundtrack follows it." hintId={id('voice-hint')}>
              <VolumeSlider label="Voice volume" value={voice.volume} describedBy={id('voice-hint')} onChange={voice.onVolumeChange} />
            </SettingRow>
          </>
        )}
      </section>

      <section className="vs-section" aria-labelledby={id('language')}>
        <h2 id={id('language')} className="vs-section__title">Language</h2>
        <SettingRow title="AI speech language" hint="AI players speak this language from your next match. Menus stay in English.">
          <Button variant="ink" onClick={onToggleLanguage}>
            AI speech language: {displayLanguage === 'zh' ? 'Chinese' : 'English'}
          </Button>
        </SettingRow>
      </section>
    </div>
  );
};

export default SettingsPanel;
