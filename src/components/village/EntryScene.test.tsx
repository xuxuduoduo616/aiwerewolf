import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AuthState } from '../../hooks/useAuth';
import EntryScene, { RESTORING_LINE, resolveEntryStage, type EntryStage } from './EntryScene';

const auth = {
  authMode: 'LOGIN', loginMethod: 'PASSWORD', authStep: 'EMAIL',
  authEmail: '', authUsername: '', authNickname: '', authCode: '', authPassword: '',
  authError: '', authErrorField: null, isAuthLoading: false,
  isIdentityCompletionPending: false, needsIdentity: false,
} as unknown as AuthState;

const render = (stage: EntryStage) => renderToStaticMarkup(
  <EntryScene stage={stage} language="en" auth={auth} onArrive={vi.fn()} onReady={vi.fn()} onGuest={vi.fn()} />,
);

describe('entry scene', () => {
  it('restores first, then arrives once per session, then hands over the pass', () => {
    expect(resolveEntryStage({ isRestoringSession: true, isIntroOpen: true })).toBe('restoring');
    expect(resolveEntryStage({ isRestoringSession: false, isIntroOpen: true })).toBe('arrival');
    expect(resolveEntryStage({ isRestoringSession: false, isIntroOpen: false })).toBe('pass');
  });

  it('renders the standalone intro world on arrival without the sign-in painting', () => {
    const html = render('arrival');
    expect(html).toContain('class="intro"');
    expect(html).toContain('class="intro-world"');
    expect(html).not.toContain('class="ink-world"');
    expect(html).toContain('Enter the Village');
    expect(html).not.toContain('Play as Guest');
  });

  it('keeps restoring and pass on the sign-in painting', () => {
    for (const stage of ['restoring', 'pass'] as const) {
      const html = render(stage);
      expect(html.match(/class="ink-world"/g)).toHaveLength(1);
      expect(html).toContain(`data-stage="${stage}"`);
    }
  });

  it('shows a quiet line on paper while restoring, not a spinner on black', () => {
    const html = render('restoring');
    expect(html).toContain(RESTORING_LINE);
    expect(html).toContain('role="status"');
    expect(html).toContain('ui-panel');
    expect(html).not.toContain('animate-spin');
  });

  it('shows the pass without the arrival on a later visit', () => {
    const html = render('pass');
    expect(html).not.toContain('class="intro');
    expect(html).toContain('Play as Guest');
  });
});
