import React from 'react';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import UtilityMenu, { HOW_TO_PLAY_ROW, UTILITY_DESTINATIONS } from './UtilityMenu';
import { parseFolkDeepLink } from './village/villageNavigation';
import { HOW_TO_PLAY } from './village/folkContent';

describe('Menu: How to play', () => {
  it('adds a "How to play" row first in Help & account when the host can open the rules', () => {
    const html = renderToStaticMarkup(
      <UtilityMenu open onSelect={() => undefined} onClose={() => undefined} onOpenHowToPlay={() => undefined} />,
    );
    expect(html).toMatch(/<span class="vm-row__label">How to play<\/span>/);
    expect(html).toContain(`lang="zh-Hans">${HOW_TO_PLAY_ROW.glyph}<`);
    expect(html).toContain('aria-describedby="vm-row-line-how-to-play"');
    expect(html.indexOf('How to play')).toBeLessThan(html.indexOf('>Help<'));
    expect(html.indexOf('How to play')).toBeGreaterThan(html.indexOf('Help &amp; account'));
    expect(html.match(/<button/g)).toHaveLength(10);
  });

  it('is a navigation, not a menu panel, and is absent without a handler', () => {
    expect(UTILITY_DESTINATIONS.map(item => item.id)).not.toContain('how-to-play');
    const html = renderToStaticMarkup(<UtilityMenu open onSelect={() => undefined} onClose={() => undefined} />);
    expect(html).not.toContain('How to play');
  });

  it('opens the Village Folk rules scroll, the same one #/folk/how-to-play opens', () => {
    expect(parseFolkDeepLink('#/folk/how-to-play')).toEqual({ entry: HOW_TO_PLAY });
    const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
    expect(app).toMatch(/setFolkRole\(HOW_TO_PLAY\);\s*navigateEconomy\(\{ page: 'folk' \}\);/);
    expect(app).toContain('onOpenHowToPlay={openHowToPlayFromMenu}');
    expect(app).toContain('onOpenHowToPlay={openHowToPlay}');
  });
});
