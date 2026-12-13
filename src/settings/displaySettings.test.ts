import { describe, expect, it } from 'vitest';
import { brightnessLayerStyle, normalizeDisplaySettings } from './displaySettings';

describe('display settings', () => {
  it('defaults to the original night look', () => {
    expect(normalizeDisplaySettings(null)).toEqual({ time: 'night', brightness: 100 });
    expect(brightnessLayerStyle(100)).toBeNull();
  });
  it('keeps the two settings independent and the brightness in its readable range', () => {
    expect(normalizeDisplaySettings({ time: 'day' })).toEqual({ time: 'day', brightness: 100 });
    expect(normalizeDisplaySettings({ brightness: 5 })).toEqual({ time: 'night', brightness: 80 });
    expect(normalizeDisplaySettings({ time: 'dusk', brightness: 900 })).toEqual({ time: 'night', brightness: 120 });
  });
  it('darkens with black and brightens without a white veil', () => {
    expect(brightnessLayerStyle(80)).toEqual({ background: 'rgba(0, 0, 0, 0.200)' });
    expect(brightnessLayerStyle(120)).toMatchObject({ mixBlendMode: 'color-dodge' });
  });
});
