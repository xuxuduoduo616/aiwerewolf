import React from 'react';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  Button,
  Drawer,
  IconButton,
  Panel,
  Plaque,
  ScrollMount,
  Seal,
  Segmented,
  Tabs,
} from './index';
import { drawerKeyAction, focusReturnTarget, handleDrawerKey, restoreFocus, restoreFocusOnClose, rovingIndex } from './focus';

const uiCss = readFileSync(new URL('./ui.css', import.meta.url), 'utf8');
const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const uiCode = stripComments(uiCss);
const html = (node: React.ReactElement) => renderToStaticMarkup(node);

/** The declarations of one exact selector in ui.css. */
const ruleBody = (selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = uiCss.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`));
  return match?.[1] ?? '';
};

describe('Button', () => {
  it('renders each variant and size as a type="button" by default', () => {
    for (const variant of ['seal', 'ink', 'text'] as const) {
      const markup = html(<Button variant={variant} size="lg">Start Game</Button>);
      expect(markup).toContain('type="button"');
      expect(markup).toContain(`ui-button--${variant}`);
      expect(markup).toContain('ui-button--lg');
      expect(markup).toContain('>Start Game</span>');
    }
  });

  it('keeps the sub line out of the accessible name and uses it as the description', () => {
    const markup = html(<Button variant="seal" sub="AI Werewolf, 9 or 12 players">Start Game</Button>);
    const id = markup.match(/aria-describedby="([^"]+)"/)?.[1];
    expect(id).toBeTruthy();
    expect(markup).toContain(`id="${id}" class="ui-button__sub" aria-hidden="true"`);
  });

  it('forwards native props', () => {
    const markup = html(<Button type="submit" disabled data-testid="go" aria-describedby="hint">Go</Button>);
    expect(markup).toContain('type="submit"');
    expect(markup).toContain('disabled=""');
    expect(markup).toContain('data-testid="go"');
    expect(markup).toContain('aria-describedby="hint"');
  });

  it('styles the seal press with the press token and a 1px drop', () => {
    expect(ruleBody('.ui-button--seal:active:not(:disabled)')).toContain('var(--action-press)');
    expect(ruleBody('.ui-button:active:not(:disabled)')).toContain('translateY(1px)');
    expect(ruleBody('.ui-button--seal')).toContain('background: var(--action)');
    expect(ruleBody('.ui-button')).toContain('border-radius: var(--radius-cut)');
  });
});

describe('IconButton', () => {
  it('is named by its label, with the icon and tooltip hidden from assistive tech', () => {
    const markup = html(<IconButton label="Open menu"><svg /></IconButton>);
    expect(markup).toContain('aria-label="Open menu"');
    expect(markup).toContain('class="ui-icon-button__icon" aria-hidden="true"');
    expect(markup).toContain('class="ui-icon-button__tip" aria-hidden="true">Open menu</span>');
  });

  it('is at least the 40px touch target and shows the tooltip only for fine pointers', () => {
    expect(ruleBody('.ui-icon-button')).toMatch(/width: var\(--hit-min\)/);
    expect(ruleBody('.ui-icon-button')).toMatch(/height: var\(--hit-min\)/);
    expect(ruleBody('.ui-icon-button__tip')).toContain('display: none');
    expect(uiCss).toMatch(/@media \(hover: hover\) and \(pointer: fine\) \{\s*\.ui-icon-button__tip/);
  });
});

describe('Seal', () => {
  it('is decorative without a label and an image with one', () => {
    expect(html(<Seal glyph="狼" />)).toContain('aria-hidden="true"');
    const named = html(<Seal glyph="狼" label="Werewolf" tone="cinnabar" shape="round" size="lg" />);
    expect(named).toContain('role="img"');
    expect(named).toContain('aria-label="Werewolf"');
    expect(named).toMatch(/ui-seal--round ui-seal--cinnabar ui-seal--lg/);
    expect(named).toContain('lang="zh-Hans">狼</span>');
  });

  it('sets two glyphs as a pair', () => {
    expect(html(<Seal glyph="观星" />)).toContain('ui-seal--pair');
    expect(html(<Seal glyph="星" />)).not.toContain('ui-seal--pair');
  });

  it('has an xs size for inline tags, sized from the space ladder', () => {
    expect(html(<Seal glyph="卜" size="xs" />)).toContain('ui-seal--xs');
    expect(ruleBody('.ui-seal--xs')).toContain('var(--space-4)');
  });
});

describe('Panel', () => {
  it('renders the requested element and tone', () => {
    const markup = html(<Panel as="section" tone="raised" aria-label="Record">Text</Panel>);
    expect(markup).toBe('<section aria-label="Record" class="ui-panel ui-panel--raised">Text</section>');
    expect(ruleBody('.ui-panel')).toContain('border-radius: var(--radius-none)');
  });
});

describe('Plaque', () => {
  it('is a button named by the place, described by its sub line', () => {
    const markup = html(<Plaque glyph="星" name="Star Terrace" sub="Start a match" />);
    expect(markup).toMatch(/^<button type="button" aria-describedby="([^"]+)" class="ui-plaque">/);
    expect(markup).toContain('ui-plaque__name ui-brush">Star Terrace</span>');
    expect(markup).toMatch(/class="ui-seal[^"]*" aria-hidden="true"|aria-hidden="true" class="ui-seal/);
  });
});

describe('ScrollMount', () => {
  it('renders the whole portrait at 3:4 with no mask, clip or crop', () => {
    const markup = html(
      <ScrollMount src="/assets/roles/seer/portrait.webp" alt="The Seer under a full moon" caption="Seer" glyph="卜" />,
    );
    expect(markup).toContain('src="/assets/roles/seer/portrait.webp"');
    expect(markup).toContain('alt="The Seer under a full moon"');
    expect(markup).toContain('width="1440" height="1920"');
    expect(markup).not.toMatch(/mask|clip-path/i);
    expect(markup.match(/class="ui-scroll__ribbon"/g)).toHaveLength(2);

    const image = ruleBody('.ui-scroll__image');
    expect(image).toContain('aspect-ratio: 3 / 4');
    expect(image).toContain('object-fit: contain');
    const scrollRules = stripComments(uiCss.slice(uiCss.indexOf('/* ── ScrollMount'), uiCss.indexOf('/* ── Tabs')));
    expect(scrollRules).not.toMatch(/mask|clip-path|object-fit:\s*cover|border-radius:\s*var\(--radius-round\)/);
  });

  it('mounts a written 3:4 sheet instead of a painting when given no src', () => {
    const markup = html(<ScrollMount><span>规</span></ScrollMount>);
    expect(markup).toContain('<div class="ui-scroll__sheet"><span>规</span></div>');
    expect(markup).not.toContain('<img');
    expect(ruleBody('.ui-scroll__sheet')).toContain('aspect-ratio: 3 / 4');
  });

  it('takes its size from a custom property only', () => {
    expect(html(<ScrollMount src="/a.webp" alt="" width="min(60vh, 100%)" />))
      .toContain('style="--scroll-width:min(60vh, 100%)"');
    expect(ruleBody('.ui-scroll')).toContain('width: var(--scroll-width, 100%)');
  });
});

describe('Tabs', () => {
  const items = [
    { id: 'record', label: 'Record' },
    { id: 'wardrobe', label: 'Wardrobe' },
    { id: 'letters', label: 'Letters' },
  ];

  it('renders a named tablist with one tab stop and a labelled panel', () => {
    const markup = html(
      <Tabs label="Lodging" items={items} value="wardrobe" onChange={vi.fn()} renderPanel={id => `panel ${id}`} />,
    );
    expect(markup).toContain('role="tablist" aria-label="Lodging"');
    expect(markup.match(/role="tab"/g)).toHaveLength(3);
    expect(markup.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(markup.match(/tabindex="0"/g)).toHaveLength(2); // the selected tab and the panel
    expect(markup.match(/tabindex="-1"/g)).toHaveLength(2);
    const selectedTab = markup.match(/<button[^>]*aria-selected="true"[^>]*>/)?.[0] ?? '';
    const tabId = selectedTab.match(/id="([^"]+)"/)?.[1];
    expect(markup).toMatch(new RegExp(`role="tabpanel"[^>]*aria-labelledby="${tabId}"`));
    expect(markup).toContain('panel wardrobe');
  });

  it('moves with ←/→ (wrapping), Home and End; ignores ↑/↓', () => {
    expect(rovingIndex('ArrowRight', 0, 3)).toBe(1);
    expect(rovingIndex('ArrowRight', 2, 3)).toBe(0);
    expect(rovingIndex('ArrowLeft', 0, 3)).toBe(2);
    expect(rovingIndex('Home', 2, 3)).toBe(0);
    expect(rovingIndex('End', 0, 3)).toBe(2);
    expect(rovingIndex('ArrowDown', 0, 3)).toBeNull();
    expect(rovingIndex('Enter', 0, 3)).toBeNull();
    expect(rovingIndex('ArrowRight', 0, 0)).toBeNull();
  });

  it('draws the active underline as a brush stroke with transform', () => {
    expect(uiCss).toMatch(/\.ui-tabs__tab\[aria-selected='true'\] \.ui-brush::after \{\s*transform: scaleX\(1\)/);
  });
});

describe('Segmented', () => {
  const options = [
    { value: 'easy', label: 'Easy' },
    { value: 'normal', label: 'Normal' },
    { value: 'hard', label: 'Hard' },
  ] as const;

  it('renders a named radiogroup with one checked radio and one tab stop', () => {
    const markup = html(<Segmented label="Difficulty" options={options} value="normal" onChange={vi.fn()} />);
    expect(markup).toContain('role="radiogroup" aria-label="Difficulty"');
    expect(markup.match(/role="radio"/g)).toHaveLength(3);
    expect(markup).toMatch(/aria-checked="true" tabindex="0"[^>]*>Normal</);
    expect(markup.match(/tabindex="-1"/g)).toHaveLength(2);
  });

  it('moves with all four arrows', () => {
    expect(rovingIndex('ArrowDown', 1, 3, 'both')).toBe(2);
    expect(rovingIndex('ArrowUp', 0, 3, 'both')).toBe(2);
    expect(rovingIndex('ArrowRight', 2, 3, 'both')).toBe(0);
    expect(rovingIndex('ArrowLeft', 1, 3, 'both')).toBe(0);
  });
});

describe('Drawer', () => {
  it('renders nothing while closed', () => {
    expect(html(<Drawer open={false} onClose={vi.fn()} title="Menu">x</Drawer>)).toBe('');
  });

  it('renders a labelled modal dialog with a close button', () => {
    const markup = html(<Drawer open onClose={vi.fn()} title="Menu" closeLabel="Close menu">Body</Drawer>);
    const titleId = markup.match(/aria-labelledby="([^"]+)"/)?.[1];
    expect(markup).toContain('role="dialog" aria-modal="true"');
    expect(markup).toContain(`id="${titleId}" class="ui-drawer__title">Menu</h2>`);
    expect(markup).toContain('aria-label="Close menu"');
    expect(markup).toContain('Body');
  });

  it('closes on Escape and wraps Tab at both ends', () => {
    const [a, b, c] = ['a', 'b', 'c'];
    expect(drawerKeyAction('Escape', false, [a, b, c], b)).toEqual({ type: 'close' });
    expect(drawerKeyAction('Tab', false, [a, b, c], c)).toEqual({ type: 'focus', target: a });
    expect(drawerKeyAction('Tab', true, [a, b, c], a)).toEqual({ type: 'focus', target: c });
    expect(drawerKeyAction('Tab', false, [a, b, c], a)).toBeNull();
    expect(drawerKeyAction('Enter', false, [a, b, c], a)).toBeNull();
  });

  it('acts on real key events: Escape calls onClose, Tab moves focus', () => {
    const event = (key: string, shiftKey = false) => ({ key, shiftKey, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    const focusable = [{ focus: vi.fn() }, { focus: vi.fn() }];
    const panel = { focus: vi.fn() };
    const onClose = vi.fn();

    const escape = event('Escape');
    expect(handleDrawerKey(escape, focusable, focusable[0], panel, onClose)).toBe(true);
    expect(onClose).toHaveBeenCalledOnce();
    expect(escape.preventDefault).toHaveBeenCalled();
    expect(escape.stopPropagation).toHaveBeenCalled();

    expect(handleDrawerKey(event('Tab'), focusable, focusable[1], panel, onClose)).toBe(true);
    expect(focusable[0].focus).toHaveBeenCalledOnce();

    expect(handleDrawerKey(event('Tab'), [], null, panel, onClose)).toBe(true);
    expect(panel.focus).toHaveBeenCalledOnce();

    expect(handleDrawerKey(event('a'), focusable, focusable[0], panel, onClose)).toBe(false);
  });

  it('returns focus to the trigger on close', () => {
    const trigger = { isConnected: true, focus: vi.fn() };
    const explicit = { isConnected: true, focus: vi.fn() };
    const gone = { isConnected: false, focus: vi.fn() };

    expect(focusReturnTarget(explicit, trigger)).toBe(explicit);
    expect(focusReturnTarget(gone, trigger)).toBe(trigger);
    expect(focusReturnTarget(undefined, gone)).toBeNull();

    expect(restoreFocus(undefined, trigger)).toBe(trigger);
    expect(trigger.focus).toHaveBeenCalledOnce();
    expect(gone.focus).not.toHaveBeenCalled();
  });

  it('leaves focus alone when the close is a navigation', () => {
    const trigger = { isConnected: true, focus: vi.fn() };
    expect(restoreFocusOnClose(false, trigger, null)).toBeNull();
    expect(trigger.focus).not.toHaveBeenCalled();
    expect(restoreFocusOnClose(undefined, trigger, null)).toBe(trigger);
    expect(restoreFocusOnClose(true, trigger, null)).toBe(trigger);
    expect(trigger.focus).toHaveBeenCalledTimes(2);
  });

  it('slides from the right within the panel duration, at the panel layer', () => {
    expect(ruleBody('.ui-drawer')).toContain('z-index: var(--z-panel)');
    expect(ruleBody('.ui-drawer__panel')).toContain('animation: ui-drawer-in var(--dur-panel) var(--ease-ink) both');
    expect(uiCss).toMatch(/@keyframes ui-drawer-in \{\s*from \{ transform: translateX\(var\(--panel-shift\)\); opacity: 0; \}/);
  });
});

describe('ui.css', () => {
  it('holds no raw colours, literal radii, !important or backdrop-filter', () => {
    expect(uiCode).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(uiCode).not.toMatch(/\b(?:rgba?|hsla?)\(/);
    expect(uiCode).not.toContain('!important');
    expect(uiCode).not.toContain('backdrop-filter');
    for (const [, value] of uiCode.matchAll(/border-radius:\s*([^;]+);/g)) expect(value).toMatch(/^var\(--radius-/);
  });
});
