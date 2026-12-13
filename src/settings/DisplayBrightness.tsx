import React from 'react';
import { brightnessLayerStyle, useDisplaySettings } from './displaySettings';

const DisplayBrightness: React.FC = () => {
  const style = brightnessLayerStyle(useDisplaySettings().brightness);
  return style && (
    <div
      className="display-brightness"
      aria-hidden="true"
      style={{ position: 'fixed', inset: 0, zIndex: 2147483647, pointerEvents: 'none', ...style }}
    />
  );
};

export default DisplayBrightness;
