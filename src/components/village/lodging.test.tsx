import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mailbox } from '../../mail/useMailbox';
import { Tabs, rovingIndex } from '../../ui';
import LodgingLetters from './LodgingLetters';
import LodgingView, { LODGING_TAB_ITEMS, type LodgingViewProps } from './LodgingView';
import { GUEST_DISPLAY_NAME, villageDisplayName, villageHandle } from './villageIdentity';
import { LODGING_SECTIONS, isLodgingSection, type LodgingSection } from './lodgingSections';

// No DOM here: capture what each view registers for Esc instead of a window listener.
const escapeHandlers: Array<() => void> = [];
vi.mock('./useEscapeKey', async importOriginal => ({
  ...(await importOriginal<typeof import('./useEscapeKey')>()),
  useEscapeKey: (onEscape: () => void) => { escapeHandlers.push(onEscape); },
}));

beforeEach(() => {
  escapeHandlers.length = 0;
});

type Props = Record<string, unknown> & { children?: React.ReactNode };
const propsOf = (node: React.ReactElement): Props => node.props as Props;
const collect = (node: React.ReactNode, match: (element: React.ReactElement) => boolean): React.ReactElement[] => {
  if (Array.isArray(node)) return node.flatMap(child => collect(child, match));
  if (!React.isValidElement(node)) return [];
  const own = match(node) ? [node] : [];
  return own.concat(React.Children.toArray(propsOf(node).children).flatMap(child => collect(child, match)));
};
const visibleText = (node: React.ReactNode): string => {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(visibleText).join('');
  if (!React.isValidElement(node)) return '';
  if (propsOf(node)['aria-hidden'] === 'true') return '';
  return React.Children.toArray(propsOf(node).children).map(visibleText).join('');
};
const nameOf = (element: React.ReactElement): string => {
  const label = propsOf(element)['aria-label'];
  return typeof label === 'string' ? label : visibleText(element).replace(/\s+/g, ' ').trim();
};
const clickable = (tree: React.ReactNode, name: string) => {
  const matches = collect(tree, el => typeof propsOf(el).onClick === 'function' && nameOf(el) === name);
  expect(matches, `controls named "${name}"`).toHaveLength(1);
  return matches[0];
};
const press = (element: React.ReactElement) => (propsOf(element).onClick as () => void)();

const lodgingProps = (section: LodgingSection, overrides: Partial<LodgingViewProps> = {}): LodgingViewProps => ({
  section,
  onSectionChange: vi.fn(),
  onBack: vi.fn(),
  isGuest: false,
  sections: {
    records: vi.fn(() => <p>records panel</p>),
    wardrobe: vi.fn(() => <p>wardrobe panel</p>),
    daily: vi.fn(() => <p>daily panel</p>),
    letters: vi.fn(() => <p>letters panel</p>),
  },
  ...overrides,
});

const tabsOf = (props: LodgingViewProps) => {
  const [tabs] = collect(LodgingView(props), el => el.type === Tabs);
  expect(tabs).toBeDefined();
  return propsOf(tabs) as unknown as React.ComponentProps<typeof Tabs>;
};

describe('LodgingView', () => {
  it('renders one brush tab per registry entry and only the active section', () => {
    const props = lodgingProps('daily');
    const html = renderToStaticMarkup(<LodgingView {...props} />);
    expect(html).toContain('<h1 id="village-lodging-title" class="t-h2">Your Lodging</h1>');
    expect(html).toContain('daily panel');
    expect(html).not.toContain('records panel');
    expect(props.sections.records).not.toHaveBeenCalled();
    expect(props.sections.letters).not.toHaveBeenCalled();

    const tabs = [...html.matchAll(/<button[^>]*role="tab"[^>]*aria-selected="(true|false)"[^>]*>(.*?)<\/button>/g)];
    // Glyphs are decorative, so each tab is named by its plain label.
    const names = tabs.map(match => match[2].replace(/<span[^>]*aria-hidden="true"[^>]*>.*?<\/span>/g, '').replace(/<[^>]+>/g, ''));
    expect(names).toEqual(['Records', 'Wardrobe', 'Daily seal', 'Letters']);
    expect(tabs.map(match => match[1])).toEqual(['false', 'false', 'true', 'false']);
    expect(html).toContain('aria-label="Lodging sections"');
    expect(LODGING_TAB_ITEMS.map(item => item.id)).toEqual(LODGING_SECTIONS.map(entry => entry.id));
  });

  it('switches sections with arrow keys and clicks through the registry', () => {
    const props = lodgingProps('records');
    const tabs = tabsOf(props);
    expect(tabs.value).toBe('records');
    // The Tabs atom turns a key into rovingIndex's target and calls onChange with it.
    const ids = tabs.items.map(item => item.id);
    tabs.onChange(ids[rovingIndex('ArrowRight', 0, ids.length)!]);
    expect(props.onSectionChange).toHaveBeenLastCalledWith('wardrobe');
    tabs.onChange(ids[rovingIndex('ArrowLeft', 0, ids.length)!]);
    expect(props.onSectionChange).toHaveBeenLastCalledWith('letters');
    tabs.onChange(ids[rovingIndex('End', 0, ids.length)!]);
    expect(props.onSectionChange).toHaveBeenLastCalledWith('letters');
    tabs.onChange('story');
    expect(props.onSectionChange).toHaveBeenCalledTimes(3);

    renderToStaticMarkup(<>{tabs.renderPanel?.('wardrobe')}</>);
    expect(props.sections.wardrobe).toHaveBeenCalledOnce();
  });

  it('returns to the village with Back and with Esc', () => {
    const props = lodgingProps('wardrobe');
    press(clickable(LodgingView(props), 'Back to the village'));
    expect(escapeHandlers).toEqual([props.onBack]);
    escapeHandlers[0]();
    expect(props.onBack).toHaveBeenCalledTimes(2);
  });

  it('shows who lives here when App passes an identity', () => {
    expect(renderToStaticMarkup(<LodgingView {...lodgingProps('records')} />)).not.toContain('lodging__identity');

    const onSignIn = vi.fn();
    const guest = lodgingProps('records', { isGuest: true, identity: { name: 'Lantern Fox', handle: 'guest-1234' }, onSignIn });
    const html = renderToStaticMarkup(<LodgingView {...guest} />);
    expect(html).toContain('Lantern Fox');
    expect(html).toContain('guest-1234');
    expect(html).toContain('alt="Lantern Fox avatar"');
    press(clickable(LodgingView(guest), 'Sign in or create account'));
    expect(onSignIn).toHaveBeenCalledOnce();

    const onSignOut = vi.fn();
    const account = lodgingProps('records', { identity: { name: 'Old Player', handle: '@old' }, onSignIn, onSignOut });
    const accountTree = LodgingView(account);
    expect(collect(accountTree, el => nameOf(el) === 'Sign in or create account' && typeof propsOf(el).onClick === 'function')).toHaveLength(0);
    press(clickable(accountTree, 'Sign out'));
    expect(onSignOut).toHaveBeenCalledOnce();
  });

  it('offers a guest on Letters one sign-in, the one in the note', () => {
    const mailbox = {} as Mailbox;
    const guest = lodgingProps('letters', {
      isGuest: true,
      identity: { name: 'Wandering guest', handle: '', title: 'guest:4858bb17-d25c' },
      onSignIn: vi.fn(),
      sections: {
        ...lodgingProps('letters').sections,
        letters: () => <LodgingLetters mailbox={mailbox} isGuest onSignIn={vi.fn()} onAction={vi.fn()} />,
      },
    });
    const html = renderToStaticMarkup(<LodgingView {...guest} />);
    expect(html.match(/Sign in or create account/g)).toHaveLength(1);
    expect(html).not.toContain('Playing as a guest');
    expect(html).not.toContain('lodging__handle');
    expect(html).toContain('title="guest:4858bb17-d25c"');
    expect(html.replace(/title="[^"]*"/g, '')).not.toContain('guest:4858bb17');
  });

  it('keeps the section registry ordered and extendable by id', () => {
    expect(LODGING_SECTIONS.map(({ id, label, glyph }) => [id, label, glyph])).toEqual([
      ['records', 'Records', '卷'],
      ['wardrobe', 'Wardrobe', '衣'],
      ['daily', 'Daily seal', '印'],
      ['letters', 'Letters', '信'],
    ]);
    expect(isLodgingSection('letters')).toBe(true);
    expect(isLodgingSection('story')).toBe(false);
  });
});

describe('LodgingLetters', () => {
  const mailbox = { status: 'synced', items: [], unreadCount: 0, markRead: vi.fn() } as unknown as Mailbox;

  it('gives guests a short paper note and a way to sign in', () => {
    const onSignIn = vi.fn();
    const html = renderToStaticMarkup(<LodgingLetters mailbox={mailbox} isGuest onSignIn={onSignIn} onAction={vi.fn()} />);
    expect(html).toContain('Letters arrive for signed-in travellers.');
    expect(html).toContain('ui-button--seal');
    expect(html).not.toContain('No mail');
    press(clickable(LodgingLetters({ mailbox, isGuest: true, onSignIn, onAction: vi.fn() }), 'Sign in or create account'));
    expect(onSignIn).toHaveBeenCalledOnce();
  });

  it('shows the account mailbox to signed-in players', () => {
    const html = renderToStaticMarkup(<LodgingLetters mailbox={mailbox} isGuest={false} onSignIn={vi.fn()} onAction={vi.fn()} />);
    expect(html).not.toContain('Letters arrive for signed-in travellers.');
    expect(html).toContain('No mail');
  });
});

describe('village display name', () => {
  it('shows a guest as a wandering guest and keeps account names', () => {
    expect(villageDisplayName(true, 'Guest 48d6ca54')).toBe(GUEST_DISPLAY_NAME);
    expect(GUEST_DISPLAY_NAME).toBe('Wandering guest');
    expect(villageDisplayName(false, 'Old Player')).toBe('Old Player');
    expect(villageHandle(true, 'guest:4858bb17-d25c · This tab only')).toBe('');
    expect(villageHandle(false, '@old')).toBe('@old');
    expect(villageHandle(false, '')).toBe('');
    expect(villageHandle(false, 'c0ffee-uuid')).toBe('');
  });
});
