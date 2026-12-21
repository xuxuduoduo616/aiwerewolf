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

describe('the travel pass', () => {
  it('offers one obvious action: Play as Guest, sealed in cinnabar and never gated by a CAPTCHA', () => {
    const html = render({}, 'pass');
    const guest = button(html, PASS_COPY.guest);
    expect(guest).toContain('ui-button--seal');
    expect(guest).not.toContain('disabled');
    expect(guest).toContain(PASS_COPY.guestSub);
    expect(html.match(/ui-button--seal/g)).toHaveLength(1);
    expect(html).not.toContain('<form');
    expect(html).not.toContain('turnstile');
  });

  it('carries the label, the wordmark, one line, the quieter way in and the footnote', () => {
    const html = render({}, 'pass');
    expect(html).toContain(PASS_COPY.label);
    expect(html).toMatch(/<h1[^>]*>.*AI Werewolf.*<\/h1>/);
    expect(html).toContain(PASS_COPY.lead);
    expect(button(html, PASS_COPY.account)).toContain('ui-button--text');
    expect(html).toContain('Guest matches are not saved. Create an account to keep your record.');
    expect(html.indexOf(PASS_COPY.guest)).toBeLessThan(html.indexOf(PASS_COPY.account));
  });

  it('drops the meta strip, the caps eyebrow and the duplicate headline', () => {
    const html = render({}, 'pass');
    for (const gone of ['Deterministic rules', 'Explainable AI minds', '9 or 12 players', 'Trust your instincts', 'Night falls', 'Shadows of the Village']) {
      expect(html).not.toContain(gone);
    }
    expect(html).not.toContain('auth-eyebrow');
  });

  it('calls the guest handler before the stamp is marked, on the first press', () => {
    const calls: string[] = [];
    pressGuest(() => calls.push('guest'), () => calls.push('stamp'));
    expect(calls).toEqual(['guest', 'stamp']);
  });

  it('stamps 客 onto the pass once pressed', () => {
    const before = renderToStaticMarkup(<GuestSeal stamped={false} onPress={vi.fn()} />);
    const after = renderToStaticMarkup(<GuestSeal stamped onPress={vi.fn()} />);
    expect(before).not.toContain('客');
    expect(after).toContain('entry-pass__stamp');
    expect(after).toContain('>客<');
    expect(after).toContain('ui-seal--cinnabar');
  });

  it('shows a failed guest entry on the pass with a glyph, in an alert', () => {
    const html = render({ authError: 'A Guest ID could not be created in this browser.' }, 'pass');
    expect(html).toMatch(/<p id="auth-error" role="alert" class="entry-error[^"]*">/);
    expect(html).toContain('entry-error__glyph');
    expect(html).toContain('A Guest ID could not be created in this browser.');
  });
});

describe('the account side of the pass', () => {
  it('turns the same pass into the form, with Log in and Create account tabs and a way back', () => {
    const html = render();
    expect(html).toContain('data-view="account"');
    expect(html).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*>.*?Log in/);
    expect(html).toMatch(/role="tab"[^>]*aria-selected="false"[^>]*>.*?Create account/);
    expect(button(html, PASS_COPY.back)).toBeDefined();
    expect(html).not.toContain(PASS_COPY.lead);
  });

  it('keeps account submission behind the CAPTCHA, inside the form', () => {
    const html = render();
    const submit = html.match(/<button[^>]*type="submit"[^>]*>/)?.[0];
    expect(submit).toContain('disabled');
    expect(html.indexOf('turnstile-slot')).toBeGreaterThan(html.indexOf('<form'));
    expect(html).toContain('Guest Trial does not require verification.');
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
