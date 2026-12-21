import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ABOUT_QA } from '../data/aboutQa';
import { DIFFICULTY_CONFIGS } from '../types';
import { buildInbox, EMPTY_MAILBOX } from '../mail/mailbox';
import { createRequire } from 'node:module';
import { TICKET_CATEGORIES, TICKET_RETENTION_DAYS } from '../services/supportTicket';
import UtilityView, { ABOUT_LATER_LINE, type UtilityPanelId } from './UtilityView';
import SettingsPanel from './utility/SettingsPanel';
import AnnouncementsPanel from './utility/AnnouncementsPanel';
import { validateDraft } from './utility/HelpPanel';

// No DOM here: capture what the sheet registers for Esc instead of a window listener.
const escapeHandlers: Array<() => void> = [];
vi.mock('./village/useEscapeKey', async importOriginal => ({
  ...(await importOriginal<typeof import('./village/useEscapeKey')>()),
  useEscapeKey: (onEscape: () => void) => { escapeHandlers.push(onEscape); },
}));

const PANELS: UtilityPanelId[] = ['settings', 'announcements', 'mail', 'support', 'help', 'redeem-code', 'about'];
const noop = () => undefined;

const render = (destination: UtilityPanelId, isGuest = false, onBack: () => void = noop) => {
  const items = isGuest ? [] : buildInbox(EMPTY_MAILBOX, '2026-07-20T09:00:00.000Z');
  return renderToStaticMarkup(
    <UtilityView
      destination={destination} displayLanguage="en" onToggleLanguage={noop} isGuest={isGuest}
      accountEmail={isGuest ? '' : 'player@example.com'} principalId="p1" lastMatch={null}
      mailbox={{ items, unreadCount: items.length, status: 'synced', markRead: noop }}
      onSignIn={noop} onOpenDailyCheckIn={noop} onOpenPanel={noop} onBack={onBack}
      voice={{ enabled: true, volume: 0.4, onEnabledChange: noop, onVolumeChange: noop }}
    />,
  );
};

describe('utility pages', () => {
  it.each(PANELS)('Esc on the %s sheet goes back to the menu, like ← Menu', panel => {
    escapeHandlers.length = 0;
    const onBack = vi.fn();
    render(panel, false, onBack);
    expect(escapeHandlers).toHaveLength(1);
    escapeHandlers[0]();
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it.each(PANELS.flatMap(panel => [[panel, true], [panel, false]] as const))('renders %s (guest: %s) without preview filler', (panel, isGuest) => {
    const html = render(panel, isGuest);
    expect(html).toContain('aria-label="Return to utility menu"');
    expect(html).not.toMatch(/preview|not connected|placeholder text/i);
  });

  it('offers time, brightness, text size, motion, sound and language in one panel', () => {
    const html = render('settings');
    for (const group of ['Village time', 'Text size', 'Motion', 'Music', 'AI voice']) {
      expect(html).toContain(`role="radiogroup" aria-label="${group}"`);
    }
    for (const option of ['Village Night', 'Village Day', 'Follow my clock', 'Standard', 'Large', 'Largest', 'Follow system', 'Full', 'Reduced']) {
      expect(html).toContain(`>${option}</button>`);
    }
    for (const slider of ['Brightness', 'Music volume', 'Voice volume']) expect(html).toContain(`aria-label="${slider}"`);
    expect(html.match(/type="range"/g)).toHaveLength(3);
    expect(html).toMatch(/AI speech language: (<!-- -->)?English/);
    // Defaults are checked: night, standard text, follow system.
    expect(html).toMatch(/aria-checked="true"[^>]*>Village Night</);
    expect(html).toMatch(/aria-checked="true"[^>]*>Standard</);
    expect(html).toMatch(/aria-checked="true"[^>]*>Follow system</);
  });

  it('shows the voice level the game uses, and hides voice controls without a game', () => {
    const html = render('settings');
    expect(html).toContain('aria-valuetext="40%"');
    const bare = renderToStaticMarkup(<SettingsPanel displayLanguage="en" onToggleLanguage={noop} />);
    expect(bare).not.toContain('Voice volume');
    expect(bare).toContain('Music volume');
  });

  it('puts the panel on paper with a way back to the menu', () => {
    const html = render('about');
    expect(html).toContain('class="ui-panel ui-panel--paper vm-page__sheet"');
    expect(html).toContain(ABOUT_LATER_LINE);
    expect(html).toContain('lang="zh-Hans">记<');
    expect(html).not.toContain('utility-page');
  });

  it('says plainly when there is no announcement, and dates the ones it has', () => {
    expect(render('announcements')).toContain('No announcements');
    const html = renderToStaticMarkup(<AnnouncementsPanel items={[{
      id: 'a', date: '2027-01-31', title: 'T', whatChanged: 'C', whatYouCanDo: 'D',
    }]} />);
    expect(html).toContain('January 31, 2027');
    expect(html).toContain('What you can do now');
  });

  it('sends guests to sign in and shows accounts their welcome mail', () => {
    expect(render('mail', true)).toContain('Sign in or register');
    const html = render('mail');
    expect(html).toContain('Welcome to the village');
    expect(html).toContain('July 20, 2026');
    expect(html).toContain('Unread');
  });

  it('links to the repository, author, and a prefilled email', () => {
    const html = render('support');
    expect(html).toContain('href="https://github.com/xuxuduoduo616/aiwerewolf"');
    expect(html).toContain('href="https://github.com/xuxuduoduo616"');
    expect(html).toContain('mailto:xuxuduoduo616@gmail.com?subject=AI%20Werewolf%20%E2%80%93%20Join%20the%20Team');
  });

  it('prefills the ticket email for accounts only and lists every category', () => {
    expect(render('help')).toContain('value="player@example.com"');
    const guest = render('help', true);
    expect(guest).not.toContain('player@example.com');
    for (const category of TICKET_CATEGORIES) expect(guest).toContain(`value="${category.id}"`);
  });

  it('states the retention period and categories the server really uses', () => {
    const server = createRequire(import.meta.url)('../../netlify/functions/_shared/tickets.cjs');
    expect(TICKET_RETENTION_DAYS).toBe(server.RETENTION_DAYS);
    expect(Object.keys(server.CATEGORY_LABELS)).toEqual(TICKET_CATEGORIES.map(category => category.id));
    expect(render('help')).toContain('deleted after 90 days');
  });

  it('checks a ticket before sending it', () => {
    const draft = { category: '', title: ' a ', description: 'short', steps: '', expected: '', actual: '', when: '', email: 'nope' };
    expect(Object.keys(validateDraft(draft)).sort()).toEqual(['category', 'description', 'email', 'title']);
    expect(validateDraft({ ...draft, category: 'other', title: 'Title', description: 'Long enough text', email: '' })).toEqual({});
  });

  it('shows no redeem input', () => {
    const html = render('redeem-code');
    expect(html).toContain('Not available yet');
    expect(html).not.toContain('<input');
  });

  it('keeps the published vote accuracy in step with the difficulty settings', () => {
    const votes = ABOUT_QA.flatMap(group => group.items).find(item => item.id === 'votes')!;
    expect(votes.table!.rows.map(row => row[1])).toEqual(
      [DIFFICULTY_CONFIGS.easy, DIFFICULTY_CONFIGS.normal, DIFFICULTY_CONFIGS.hard].map(config => `${Math.round(config.actionAccuracy * 100)}%`),
    );
  });
});
