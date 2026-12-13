import React from 'react';
import { Moon, Sun } from 'lucide-react';
import { updateDisplaySettings, useDisplaySettings } from './displaySettings';

/** Top-bar switch between Village Night (the default) and Village Day. */
const VillageTimeToggle: React.FC = () => {
  const { time } = useDisplaySettings();
  const next = time === 'night' ? 'day' : 'night';
  const label = next === 'day' ? 'Switch to Village Day' : 'Switch to Village Night';
  const Icon = next === 'day' ? Sun : Moon;
  return (
    <button type="button" className="wol-utility-trigger" onClick={() => updateDisplaySettings({ time: next })} aria-label={label} title={label}>
      <Icon aria-hidden="true" />
    </button>
  );
};

export default VillageTimeToggle;
