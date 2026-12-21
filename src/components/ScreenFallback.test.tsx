import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CURTAIN_MAX_MS, ScreenCurtain } from './ScreenFallback';

describe('ScreenCurtain', () => {
  it('covers the first frame with a decorative ink sheet', () => {
    const html = renderToStaticMarkup(<ScreenCurtain motion />);
    expect(html).toBe('<div class="ink-curtain" aria-hidden="true"></div>');
  });

  it('renders nothing under reduced motion', () => {
    expect(renderToStaticMarkup(<ScreenCurtain motion={false} />)).toBe('');
  });

  it('never outlives a --dur-panel lift by much', () => {
    expect(CURTAIN_MAX_MS).toBeGreaterThanOrEqual(280);
    expect(CURTAIN_MAX_MS).toBeLessThanOrEqual(700);
  });
});
