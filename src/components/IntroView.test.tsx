import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import IntroView, { INTRO_COPY } from './IntroView';

const render = (language: 'en' | 'zh' = 'en') =>
  renderToStaticMarkup(<IntroView language={language} onEnter={vi.fn()} />);

describe('intro page', () => {
  it('keeps a real heading for the decorative ink wordmark', () => {
    const html = render();
    expect(html).toContain('<h1 class="intro-title">AI Werewolf</h1>');
    expect(html).toMatch(/<canvas[^>]*class="intro-ink"[^>]*aria-hidden="true"/);
    expect(html).toContain('data-ink="pending"');
  });

  it('says little: an eyebrow, one line, and one way in', () => {
    const html = render();
    expect(html).toContain(INTRO_COPY.en.eyebrow);
    expect(html).toContain('Night falls. Close your eyes.');
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain(INTRO_COPY.en.enter);
    expect(html).not.toContain('<footer');
    expect(html).not.toMatch(/<li[ >]/);
  });

  it('paints the moon, the wolf mountain, the village and the lake into canvases', () => {
    const html = render();
    expect(html).toContain('class="intro-moon-disc"');
    for (const range of ['far', 'mid', 'near', 'front']) expect(html).toContain(`intro-range--${range}`);
    for (const bank of ['high', 'valley', 'low', 'sea']) expect(html).toContain(`intro-mist--${bank}`);
    expect(html).toContain('class="intro-moon-shade"');
    expect(html).toContain('class="intro-night"');
  });

  it('keeps the whole landscape decorative, out of the accessibility tree', () => {
    const html = render();
    const world = html.slice(html.indexOf('class="intro-world"'), html.indexOf('class="intro-vignette"'));
    expect(html).toContain('<div class="intro-world" aria-hidden="true">');
    expect(world.match(/<canvas/g)).toHaveLength(12);
    expect(html).toMatch(/<button[^>]*>.*<span class="intro-enter-label">Enter the Village<\/span><\/button>/);
  });

  it('hangs a two-leaved door with a cloud in every corner, all of it decorative', () => {
    const html = render();
    const door = html.slice(html.indexOf('<button'), html.indexOf('</button>'));
    expect(door.match(/class="intro-enter-leaf [^"]*" aria-hidden="true"/g)).toHaveLength(2);
    expect(door.match(/<svg/g)).toHaveLength(4);
    expect(door.match(/id="intro-cloud-silk"/g)).toHaveLength(1);
  });

  it('follows the display language without renaming the brand', () => {
    const html = render('zh');
    expect(html).toContain('lang="zh-CN"');
    expect(html).toContain(INTRO_COPY.zh.enter);
    expect(html).toContain(INTRO_COPY.zh.tagline);
    expect(html).toContain('>AI Werewolf</h1>');
    expect(html).not.toContain(INTRO_COPY.en.enter);
  });
});
