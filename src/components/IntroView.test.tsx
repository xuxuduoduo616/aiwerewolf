import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import IntroView, { advancesArrival, arrivalExitMs, INTRO_COPY } from './IntroView';
import { INTRO_EXIT_MS } from '../intro/introInkEngine';

const render = (language: 'en' | 'zh' = 'en', leaving = false) =>
  renderToStaticMarkup(<IntroView language={language} onEnter={vi.fn()} leaving={leaving} />);

describe('entry beat 1: the arrival', () => {
  it('keeps a real heading for the decorative ink wordmark', () => {
    const html = render();
    expect(html).toContain('<h1 class="intro-title"><span class="intro-title__ai">AI</span><span class="intro-title__name">Werewolf</span></h1>');
    expect(html).toMatch(/<canvas[^>]*class="intro-ink"[^>]*aria-hidden="true"/);
    expect(html).toContain('data-ink="pending"');
  });

  it('says only the name and one way in: no eyebrow, tagline or own landscape', () => {
    const html = render();
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain(INTRO_COPY.en.enter);
    expect(html).not.toContain('Shadows of the Village');
    expect(html).not.toContain('Night falls. Close your eyes.');
    expect(html).not.toContain('intro-moon');
    expect(html).not.toContain('intro-range');
  });

  it('advances on any ordinary key, never on Tab, modifiers, shortcuts or held keys', () => {
    for (const key of ['Enter', ' ', 'Escape', 'a', 'ArrowDown']) expect(advancesArrival({ key })).toBe(true);
    for (const key of ['Tab', 'Shift', 'Control', 'Alt', 'Meta']) expect(advancesArrival({ key })).toBe(false);
    expect(advancesArrival({ key: 'r', metaKey: true })).toBe(false);
    expect(advancesArrival({ key: 'r', ctrlKey: true })).toBe(false);
    expect(advancesArrival({ key: 'Enter', repeat: true })).toBe(false);
    expect(advancesArrival({ key: 'Enter', defaultPrevented: true })).toBe(false);
  });

  it('advances on any click on the scene, the button included', () => {
    const html = render();
    // The click handler sits on the scene root; the button has none of its own.
    expect(html).toMatch(/^<section class="intro"/);
    expect(html).not.toMatch(/<button[^>]*onclick/i);
  });

  it('disperses within the active-path budget, and instantly under reduced motion', () => {
    expect(arrivalExitMs(false)).toBe(INTRO_EXIT_MS);
    expect(INTRO_EXIT_MS).toBeLessThanOrEqual(600);
    expect(arrivalExitMs(true)).toBe(0);
  });

  it('steps aside while leaving: hidden from assistive tech and its button disabled', () => {
    const html = render('en', true);
    expect(html).toContain('class="intro is-leaving"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toMatch(/<button[^>]*disabled/);
  });

  it('follows the display language without renaming the brand', () => {
    const html = render('zh');
    expect(html).toContain('lang="zh-CN"');
    expect(html).toContain(INTRO_COPY.zh.enter);
    expect(html).toContain('>AI</span>');
    expect(html).toContain('>Werewolf</span>');
    expect(html).not.toContain(INTRO_COPY.en.enter);
  });
});
