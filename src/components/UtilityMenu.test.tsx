import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import UtilityMenu, {
  GUEST_MAIL_REASON, MENU_GROUPS, UTILITY_DESTINATIONS, isUtilityDestination, menuRowUnavailableReason,
} from './UtilityMenu';

describe('Gear utility menu', () => {
  it('exposes the exact eight destinations in stable order', () => {
    expect(UTILITY_DESTINATIONS.map(item => item.id)).toEqual([
      'settings',
      'announcements',
      'mail',
      'support',
      'help',
      'user-center',
      'redeem-code',
      'about',
    ]);
    expect(UTILITY_DESTINATIONS).toHaveLength(8);
    for (const item of UTILITY_DESTINATIONS) expect(isUtilityDestination(item.id)).toBe(true);
    expect(isUtilityDestination('unknown')).toBe(false);
  });

  it('groups every destination in the drawer as a keyboard-native row', () => {
    const html = renderToStaticMarkup(<UtilityMenu open onSelect={() => undefined} onClose={() => undefined} />);
    expect(MENU_GROUPS.map(group => group.title)).toEqual(['Settings', 'Notices', 'Help & account']);
    expect(MENU_GROUPS.flatMap(group => group.rows.map(row => row.id)).sort()).toEqual(UTILITY_DESTINATIONS.map(item => item.id).sort());
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-label="Utility menu destinations"');
    expect(html).toContain('aria-label="Close utility menu"');
    for (const row of MENU_GROUPS.flatMap(group => group.rows)) {
      expect(html).toContain(`>${row.label}<`);
      expect(html).toContain(`lang="zh-Hans">${row.glyph}<`);
    }
    // Eight rows plus the close button; no gear icon in the header.
    expect(html.match(/<button/g)).toHaveLength(9);
    expect(html.match(/disabled=""/g)).toBeNull();
    expect(html).not.toContain('lucide-settings');
  });

  it('renders nothing while closed', () => {
    expect(renderToStaticMarkup(<UtilityMenu open={false} onSelect={() => undefined} onClose={() => undefined} />)).toBe('');
  });

  it('keeps the row line out of the accessible name', () => {
    const html = renderToStaticMarkup(<UtilityMenu open onSelect={() => undefined} onClose={() => undefined} />);
    expect(html).toContain('aria-describedby="vm-row-line-settings"');
    expect(html).toMatch(/id="vm-row-line-settings" class="vm-row__line" aria-hidden="true">Text size, motion, sound, village time, language</);
  });

  it('disables Mail for guests and says why', () => {
    const html = renderToStaticMarkup(<UtilityMenu open isGuest unreadMail={3} onSelect={() => undefined} onClose={() => undefined} />);
    expect(html.match(/disabled=""/g)).toHaveLength(1);
    expect(html).toMatch(/disabled=""[^>]*>.*?Mail.*?Sign in to receive letters/);
    expect(html).not.toContain('unread');
    expect(menuRowUnavailableReason('mail', true)).toBe(GUEST_MAIL_REASON);
    expect(menuRowUnavailableReason('mail', false)).toBeNull();
  });

  it('shows unread mail as a dot plus the count in words', () => {
    const html = renderToStaticMarkup(<UtilityMenu open unreadMail={2} onSelect={() => undefined} onClose={() => undefined} />);
    expect(html).toMatch(/Mail<span class="vm-row__dot" aria-hidden="true"><\/span> <span class="vm-row__count">2 unread<\/span>/);
  });
});
