import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { shouldLeaveOnEscape } from './useEscapeKey';

// No DOM here: capture what each view registers for Esc instead of a window listener.
const escapeHandlers: Array<() => void> = [];
vi.mock('./useEscapeKey', async importOriginal => ({
  ...(await importOriginal<typeof import('./useEscapeKey')>()),
  useEscapeKey: (onEscape: () => void) => { escapeHandlers.push(onEscape); },
}));

type Props = Record<string, unknown> & { children?: React.ReactNode };
const propsOf = (node: React.ReactElement): Props => node.props as Props;

/** Native elements in the tree a hook-free component returns (composites stay unexpanded). */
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

/** aria-label wins; otherwise the text outside aria-hidden parts. */
const accessibleName = (element: React.ReactElement): string => {
  const label = propsOf(element)['aria-label'];
  return typeof label === 'string' ? label : visibleText(element).replace(/\s+/g, ' ').trim();
};

const buttonsIn = (tree: React.ReactNode) => collect(tree, element => element.type === 'button');
const buttonNamed = (tree: React.ReactNode, name: string): React.ReactElement => {
  const matches = buttonsIn(tree).filter(button => accessibleName(button) === name);
  expect(matches, `buttons named "${name}"`).toHaveLength(1);
  return matches[0];
};
const press = (element: React.ReactElement) => (propsOf(element).onClick as () => void)();

beforeEach(() => {
  escapeHandlers.length = 0;
});


describe('Esc handling', () => {
  it('leaves only on a plain Esc that no dialog or IME has claimed', () => {
    const base = { key: 'Escape', defaultPrevented: false, isComposing: false };
    expect(shouldLeaveOnEscape(base)).toBe(true);
    expect(shouldLeaveOnEscape({ ...base, key: 'Enter' })).toBe(false);
    expect(shouldLeaveOnEscape({ ...base, defaultPrevented: true })).toBe(false);
    expect(shouldLeaveOnEscape({ ...base, isComposing: true })).toBe(false);
  });
});
