import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AuthState } from '../hooks/useAuth';
import LoginView, { accountFlowActive, GuestSeal, leaveAccountFlow, PASS_COPY, pressGuest, type PassView } from './LoginView';

const makeAuth = (overrides: Partial<AuthState> = {}) => ({
  authMode: 'LOGIN', loginMethod: 'PASSWORD', authStep: 'EMAIL',
  authEmail: '', authUsername: '', authNickname: '', authCode: '', authPassword: '',
  authError: '', authErrorField: null, isAuthLoading: false,
  isIdentityCompletionPending: false, needsIdentity: false, ...overrides,
} as AuthState);

const render = (overrides: Partial<AuthState> = {}, initialView: PassView = 'account') =>
  renderToStaticMarkup(<LoginView auth={makeAuth(overrides)} onReady={vi.fn()} onGuest={vi.fn()} initialView={initialView} />);

const button = (html: string, name: string) =>
  html.match(new RegExp(`<button[^>]*>(?:(?!</button>).)*?${name}(?:(?!</button>).)*?</button>`))?.[0];

describe('the moonlit Xuan-paper pass', () => {
  it('offers one obvious action: Play as Guest, sealed in cinnabar with no sub-line and never gated by a CAPTCHA', () => {
    const html = render({}, 'pass');
    const guest = button(html, PASS_COPY.guest);
    expect(guest).toContain('ui-button--seal');
    expect(guest).not.toContain('disabled');
    expect(guest).not.toContain('No account needed');
    expect(guest).not.toContain('ui-button__sub');
    expect(html.match(/ui-button--seal/g)).toHaveLength(1);
    expect(html).not.toContain('<form');
    expect(html).not.toContain('turnstile');
  });

  it('carries the brand crest, the motto, the ink rule, outlined account actions and the footnote', () => {
    const html = render({}, 'pass');
    expect(html).toMatch(/<h1[^>]*>.*AI Werewolf.*<\/h1>/);
    expect(html).toContain('Night falls. Every tongue lies.');
    expect(html).not.toContain('Night falls. Close your eyes.');
    expect(html).toContain('class="entry-pass__rule"');
    expect(button(html, PASS_COPY.signIn)).toContain('ui-button--ink');
    expect(html).toContain(PASS_COPY.noAccount);
    expect(button(html, PASS_COPY.signUp)).toContain('ui-button--ink');
    expect(html).toContain('Guest matches are not saved. Create an account to keep your record.');
    expect(html.indexOf(PASS_COPY.guest)).toBeLessThan(html.indexOf(PASS_COPY.signIn));
    expect(html.indexOf(PASS_COPY.signIn)).toBeLessThan(html.indexOf(PASS_COPY.signUp));
  });

  it('drops the Travel pass header and all verbose copy from the front pass', () => {
    const html = render({}, 'pass');
    for (const gone of [
      'Travel pass',
      'entry-pass__head',
      'A werewolf deduction game against AI villagers',
      'No account needed',
      'Guest Trial',
      'Shadows of the Village',
      'Trust your instincts',
      'Explore the full single-player game',
      'Deterministic rules',
      'Explainable AI minds',
      '9 or 12 players',
      'auth-eyebrow',
    ]) {
      expect(html).not.toContain(gone);
    }
  });

  it('calls the guest handler before the stamp is marked, on the first press', () => {
    const calls: string[] = [];
    pressGuest(() => calls.push('guest'), () => calls.push('stamp'));
    expect(calls).toEqual(['guest', 'stamp']);
  });

  it('stamps a round cinnabar 客 seal onto the pass once pressed', () => {
    const before = renderToStaticMarkup(<GuestSeal stamped={false} onPress={vi.fn()} />);
    const after = renderToStaticMarkup(<GuestSeal stamped onPress={vi.fn()} />);
    expect(before).not.toContain('客');
    expect(after).toContain('entry-pass__stamp');
    expect(after).toContain('>客<');
    expect(after).toContain('ui-seal--cinnabar');
    expect(after).toContain('ui-seal--round');
  });

  it('shows a failed guest entry on the pass with a glyph, in an alert', () => {
    const html = render({ authError: 'A Guest ID could not be created in this browser.' }, 'pass');
    expect(html).toMatch(/<p id="auth-error" role="alert" class="entry-error[^"]*">/);
    expect(html).toContain('entry-error__glyph');
    expect(html).toContain('A Guest ID could not be created in this browser.');
  });
});

describe('the account side of the pass', () => {
  it('turns the same framed sheet into the form, with Sign in and Sign up tabs and a Back control', () => {
    const html = render();
    expect(html).toContain('data-view="account"');
    expect(html).toContain('entry-pass__head');
    expect(html).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*>.*?Sign in/);
    expect(html).toMatch(/role="tab"[^>]*aria-selected="false"[^>]*>.*?Sign up/);
    expect(button(html, PASS_COPY.back)).toContain('ui-button--text');
    expect(html).toContain('Welcome back');
    expect(html).not.toContain('entry-account__desc');
    expect(html).not.toContain(PASS_COPY.motto);
  });

  it('switches the concise heading and tab state on Sign up', () => {
    const html = render({ authMode: 'SIGNUP' });
    expect(html).toMatch(/role="tab"[^>]*aria-selected="false"[^>]*>.*?Sign in/);
    expect(html).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*>.*?Sign up/);
    expect(html).toContain('Create your account');
    expect(html).not.toContain('entry-account__desc');
  });

  it('keeps account submission behind the CAPTCHA, inside the form', () => {
    const html = render();
    const submit = html.match(/<button[^>]*type="submit"[^>]*>/)?.[0];
    expect(submit).toContain('disabled');
    expect(html.indexOf('turnstile-slot')).toBeGreaterThan(html.indexOf('<form'));
    const helper = 'New to the village? Create an account or try a game as a guest.';
    expect(html.indexOf(helper)).toBeGreaterThan(-1);
    expect(html.indexOf(helper)).toBeLessThan(html.indexOf('type="submit"'));
    expect(html.match(/New to the village\?/g)).toHaveLength(1);
    expect(html).not.toContain('Account verification may take a few seconds');
    expect(html).not.toContain('Guest Trial does not require verification.');
  });

  it('asks returning password users only for email and password', () => {
    const html = render();
    expect(html).toContain('id="auth-email"');
    expect(html).toContain('id="auth-password"');
    expect(html).toContain('autoComplete="current-password"');
    expect(html).not.toContain('id="auth-username"');
    expect(html).not.toContain('id="auth-nickname"');
    expect(html).toMatch(/role="radio"[^>]*>Password</);
    expect(html).toMatch(/role="radio"[^>]*>Verification code</);
  });

  it('requires a new password and Username at registration', () => {
    const html = render({ authMode: 'SIGNUP' });
    expect(html).toContain('id="auth-username"');
    expect(html).toContain('aria-describedby="auth-username-help"');
    expect(html).toContain('id="auth-nickname"');
    expect(html).toContain('autoComplete="new-password"');
    expect(html).toContain('minLength="8"');
  });

  it('does not ask code users for a password and supports one-time-code autofill', () => {
    const html = render({ loginMethod: 'CODE', authStep: 'VERIFY' });
    expect(html).not.toContain('id="auth-password"');
    expect(html).toContain('autoComplete="one-time-code"');
    expect(html).toContain('pattern="[0-9]{6,10}"');
    expect(html).toContain('aria-describedby="auth-code-help"');
  });

  it('wires field errors to the alert, with a glyph', () => {
    const html = render({ authError: 'Enter your password.', authErrorField: 'password' });
    expect(html).toMatch(/id="auth-password"[^>]*aria-describedby="auth-error"/);
    expect(html).toContain('aria-invalid="true"');
    expect(html).toMatch(/<p id="auth-error" role="alert"/);
    expect(html).toContain('entry-error__glyph');
  });

  it('opens on the account side by itself while a flow is mid-way', () => {
    expect(accountFlowActive(makeAuth({ authStep: 'VERIFY' }))).toBe(true);
    expect(accountFlowActive(makeAuth({ isIdentityCompletionPending: true }))).toBe(true);
    expect(accountFlowActive(makeAuth({ authErrorField: 'email' }))).toBe(true);
    expect(accountFlowActive(makeAuth({ authError: 'A Guest ID could not be created in this browser.' }))).toBe(false);
    expect(render({ authStep: 'VERIFY' }, 'pass')).toContain('id="auth-code"');
  });

  it('lets Back and Esc leave every forced state by resetting the flow', () => {
    for (const forced of [{ authStep: 'VERIFY' }, { isIdentityCompletionPending: true }, { authErrorField: 'password' }] as Partial<AuthState>[]) {
      const setAuthMode = vi.fn();
      leaveAccountFlow(makeAuth({ ...forced, setAuthMode }));
      expect(setAuthMode).toHaveBeenCalledWith('LOGIN');
    }
    const idle = vi.fn();
    leaveAccountFlow(makeAuth({ setAuthMode: idle }));
    expect(idle).not.toHaveBeenCalled();
  });
});
