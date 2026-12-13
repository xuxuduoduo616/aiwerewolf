import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ABOUT_QA } from '../data/aboutQa';
import { DIFFICULTY_CONFIGS } from '../types';
import { buildInbox, EMPTY_MAILBOX } from '../mail/mailbox';
import { createRequire } from 'node:module';
import { TICKET_CATEGORIES, TICKET_RETENTION_DAYS } from '../services/supportTicket';
import UtilityView, { type UtilityPanelId } from './UtilityView';
import AnnouncementsPanel from './utility/AnnouncementsPanel';
import { validateDraft } from './utility/HelpPanel';

const PANELS: UtilityPanelId[] = ['settings', 'announcements', 'mail', 'support', 'help', 'redeem-code', 'about'];
const noop = () => undefined;

const render = (destination: UtilityPanelId, isGuest = false) => {
  const items = isGuest ? [] : buildInbox(EMPTY_MAILBOX, '2026-07-20T09:00:00.000Z');
  return renderToStaticMarkup(
    <UtilityView
      destination={destination} displayLanguage="en" onToggleLanguage={noop} isGuest={isGuest}
      accountEmail={isGuest ? '' : 'player@example.com'} principalId="p1" lastMatch={null}
      mailbox={{ items, unreadCount: items.length, status: 'synced', markRead: noop }}
      onSignIn={noop} onOpenDailyCheckIn={noop} onOpenPanel={noop} onBack={noop}
    />,
  );
};

describe('utility pages', () => {
  it.each(PANELS.flatMap(panel => [[panel, true], [panel, false]] as const))('renders %s (guest: %s) without preview filler', (panel, isGuest) => {
    const html = render(panel, isGuest);
    expect(html).toContain('aria-label="Return to utility menu"');
    expect(html).not.toMatch(/preview|not connected|placeholder text/i);
  });

  it('offers independent brightness, time of day, and language settings', () => {
    const html = render('settings');
    expect(html).toContain('type="range"');
    expect(html.match(/type="radio"/g)).toHaveLength(2);
    expect(html).toContain('AI speech language: English');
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
