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
    expect(html).not.toContain('<li');
  });

  it('paints the moon and four mountain ranges into canvases', () => {
    const html = render();
    expect(html).toContain('class="intro-moon-disc"');
    for (const range of ['far', 'mid', 'near', 'front']) expect(html).toContain(`intro-range--${range}`);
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
