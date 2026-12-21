import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import PhaseWorkspace, { defaultPlacement } from './PhaseWorkspace';

describe('phase panel default placement', () => {
  it('starts docked beside the seats on every desktop table, so no seat or control sits under it', () => {
    expect(defaultPlacement(true)?.mode).toBe('right');
  });

  it('stacks under the seats on phones', () => {
    expect(defaultPlacement(false)).toBeNull();
  });

  it('renders the centre layout without a browser and keeps Reset off until the player moves it', () => {
    const html = renderToStaticMarkup(
      <PhaseWorkspace seats={[<div key="1" />]} className="center-console">content</PhaseWorkspace>,
    );
    expect(html).toContain('data-phase-layout="center"');
    expect(html).toMatch(/aria-label="Reset phase panel layout"[^>]*disabled/);
  });
});
