import React from 'react';
import { Languages, Moon, RotateCcw, Sun } from 'lucide-react';
import type { DisplayLanguage } from '../../i18n';
import {
  BRIGHTNESS_MAX, BRIGHTNESS_MIN, BRIGHTNESS_STEP, DEFAULT_DISPLAY_SETTINGS, updateDisplaySettings, useDisplaySettings,
} from '../../settings/displaySettings';

const MODES = [
  { id: 'night', label: 'Village Night', detail: 'Dark ink, mist, and lantern light', Icon: Moon },
  { id: 'day', label: 'Village Day', detail: 'The same village in morning light', Icon: Sun },
] as const;

interface Props {
  displayLanguage: DisplayLanguage;
  onToggleLanguage: () => void;
}

const SettingsPanel: React.FC<Props> = ({ displayLanguage, onToggleLanguage }) => {
  const { time, brightness } = useDisplaySettings();
  return (
    <>
      <fieldset className="utility-card">
        <legend>Time of day</legend>
        <div className="village-time-options">
          {MODES.map(({ id, label, detail, Icon }) => (
            <label key={id} className={time === id ? 'is-selected' : undefined}>
              <input type="radio" name="village-time" value={id} checked={time === id} onChange={() => updateDisplaySettings({ time: id })} />
              <Icon aria-hidden="true" />
              <span><strong>{label}</strong><small>{detail}</small></span>
            </label>
          ))}
        </div>
        <p className="utility-note">Night phases in a match stay dark in both modes.</p>
      </fieldset>
      <section className="utility-card" aria-labelledby="brightness-title">
        <h2 id="brightness-title">Brightness</h2>
        <div className="brightness-control">
          <input
            type="range"
            aria-label="Brightness"
            min={BRIGHTNESS_MIN}
            max={BRIGHTNESS_MAX}
            step={BRIGHTNESS_STEP}
            value={brightness}
            aria-valuetext={`${brightness}%`}
            onChange={event => updateDisplaySettings({ brightness: Number(event.target.value) })}
          />
          <output>{brightness}%</output>
          <button
            type="button"
            className="app-secondary-button"
            disabled={brightness === DEFAULT_DISPLAY_SETTINGS.brightness}
            onClick={() => updateDisplaySettings({ brightness: DEFAULT_DISPLAY_SETTINGS.brightness })}
          ><RotateCcw aria-hidden="true" />Reset</button>
        </div>
      </section>
      <section className="utility-card" aria-labelledby="speech-language-title">
        <h2 id="speech-language-title">AI speech language</h2>
        <button className="app-secondary-button" type="button" onClick={onToggleLanguage}>
          <Languages aria-hidden="true" />
          AI speech language: {displayLanguage === 'zh' ? 'Chinese' : 'English'}
        </button>
        <p>AI players speak this language from your next match. Menus stay in English.</p>
      </section>
      <p className="utility-note">Changes apply at once and are saved in this browser. Music controls are in the lobby, and voice controls are in the game room.</p>
    </>
  );
};

export default SettingsPanel;
