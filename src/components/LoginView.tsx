import React, { useEffect, useRef, useState } from 'react';
import type { AuthState } from '../hooks/useAuth';
import { prefetchLobbyBgm } from '../hooks/useLobbyBgm';
import { resolveInkScene } from '../scene/inkSceneConfig';
import { loadSceneImage } from '../scene/sceneLoading';
import { useDisplaySettings } from '../settings/displaySettings';
import type { GameRecord } from '../types';
import { Button, Panel, Seal, Segmented, Tabs } from '../ui';
import TurnstileWidget from './TurnstileWidget';

export type PassView = 'pass' | 'account';

interface Props {
  auth: AuthState;
  onReady: (records: GameRecord[]) => void;
  onGuest: () => void;
  /** Which side of the pass to show first (tests, deep links). */
  initialView?: PassView;
  /** Move focus to the pass when it appears (after the arrival beat). */
  focusOnMount?: boolean;
}

export const PASS_COPY = {
  brand: 'AI Werewolf',
  motto: 'Night falls. Every tongue lies.',
  guest: 'Play as Guest',
  signIn: 'Sign in',
  noAccount: 'No account?',
  signUp: 'Sign up',
  back: 'Back',
  footnote: 'Guest matches are not saved. Create an account to keep your record.',
  guestRecovery: 'Allow this site to store data, then try again, or sign in instead.',
} as const;

/** The form must be on the pass whenever the account flow is mid-way or has a field to point at. */
export const accountFlowActive = (auth: Pick<AuthState, 'authStep' | 'isIdentityCompletionPending' | 'authErrorField'>): boolean =>
  auth.authStep === 'VERIFY' || auth.isIdentityCompletionPending || auth.authErrorField != null;

/**
 * Going back to the pass clears any mid-way flow (code step, pending identity,
 * field error) so it cannot hold the form open; setAuthMode runs the hook's resetFlow.
 */
export const leaveAccountFlow = (auth: Pick<AuthState, 'authStep' | 'isIdentityCompletionPending' | 'authErrorField' | 'authMode' | 'setAuthMode'>): void => {
  if (accountFlowActive(auth)) auth.setAuthMode(auth.authMode);
};

/**
 * Pressing the seal: the guest handler runs first, synchronously, then the 客
 * stamp is marked. The animation never delays the handler.
 */
export const pressGuest = (onGuest: () => void, stamp: () => void): void => {
  onGuest();
  stamp();
};

/** The one cinnabar action on the pass, and the 客 (guest) stamp it leaves. */
export const GuestSeal: React.FC<{ stamped: boolean; disabled?: boolean; onPress: () => void }> = ({ stamped, disabled, onPress }) => (
  <div className="entry-pass__seal">
    <Button variant="seal" size="lg" className="entry-pass__guest" disabled={disabled} onClick={onPress}>
      {PASS_COPY.guest}
    </Button>
    {stamped && <Seal glyph="客" shape="round" tone="cinnabar" size="lg" className="entry-pass__stamp" />}
  </div>
);

const ErrorLine: React.FC<{ id?: string; children: React.ReactNode }> = ({ id, children }) => (
  <p id={id} role="alert" className="entry-error t-ui">
    <span className="entry-error__glyph" aria-hidden="true" lang="zh-Hans">誤</span>
    <span>{children}</span>
  </p>
);

/**
 * Beat 2 of the entry scene: a moonlit Xuan-paper sheet (夜行宣笺) in the left
 * liubai column (a bottom sheet on phones). One cinnabar seal, "Play as Guest";
 * sign in and sign up open on the same framed sheet.
 */
const LoginView: React.FC<Props> = ({ auth, onReady, onGuest, initialView = 'pass', focusOnMount = false }) => {
  const { time } = useDisplaySettings();
  const [chosenView, setChosenView] = useState<PassView>(initialView);
  const [stamped, setStamped] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaRevision, setCaptchaRevision] = useState(0);
  const [showPassword, setShowPassword] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const formRef = useRef<HTMLFormElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const signInTriggerRef = useRef<HTMLButtonElement>(null);
  const signUpTriggerRef = useRef<HTMLButtonElement>(null);
  const accountTriggerModeRef = useRef<'LOGIN' | 'SIGNUP'>('LOGIN');
  const accountHeadingRef = useRef<HTMLHeadingElement>(null);
  const returnFocusRef = useRef(false);
  const view: PassView = accountFlowActive(auth) ? 'account' : chosenView;
  const signup = auth.authMode === 'SIGNUP';
  const verifying = auth.authStep === 'VERIFY';
  const needsIdentity = signup || auth.needsIdentity;
  const codeLogin = auth.loginMethod === 'CODE';
  const resendWait = Math.max(0, Math.ceil((resendAt - now) / 1000));

  useEffect(() => {
    // The music is several times larger than the paintings, so it waits for both.
    let cancelled = false;
    void loadSceneImage(resolveInkScene('sign-in', time).imageSrc)
      .then(() => loadSceneImage(resolveInkScene('lobby', time).imageSrc))
      .then(() => { if (!cancelled) prefetchLobbyBgm(); });
    return () => { cancelled = true; };
  }, [time]);
  useEffect(() => {
    if (focusOnMount) titleRef.current?.focus({ preventScroll: true });
  }, [focusOnMount]);
  useEffect(() => {
    if (auth.authErrorField) formRef.current?.querySelector<HTMLInputElement>(`#auth-${auth.authErrorField}`)?.focus();
  }, [auth.authError, auth.authErrorField]);
  useEffect(() => {
    if (!resendAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [resendAt]);

  // Moving between the two sides of the pass: fresh captcha, focus follows.
  const viewRef = useRef(view);
  useEffect(() => {
    if (viewRef.current === view) return;
    viewRef.current = view;
    setCaptchaToken(null);
    if (view === 'account') {
      if (!auth.authErrorField) accountHeadingRef.current?.focus({ preventScroll: true });
    } else if (returnFocusRef.current) {
      returnFocusRef.current = false;
      const trigger = accountTriggerModeRef.current === 'SIGNUP'
        ? signUpTriggerRef.current
        : signInTriggerRef.current;
      (trigger ?? signInTriggerRef.current)?.focus({ preventScroll: true });
    }
  }, [view, auth.authErrorField]);

  const openAccount = (mode: 'LOGIN' | 'SIGNUP') => {
    accountTriggerModeRef.current = mode;
    if (auth.authMode !== mode) auth.setAuthMode(mode);
    setChosenView('account');
  };

  const backToPass = () => {
    if (auth.isAuthLoading) return;
    leaveAccountFlow(auth);
    returnFocusRef.current = true;
    setChosenView('pass');
  };

  useEffect(() => {
    if (view !== 'account') return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      backToPass();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const resetCaptcha = () => { setCaptchaToken(null); setCaptchaRevision(value => value + 1); };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (auth.isAuthLoading || (!verifying && !captchaToken)) return;
    if (verifying) { await auth.handleVerifyOtp(onReady); return; }
    try {
      if (signup) await auth.handleSignUp(onReady, captchaToken!);
      else if (codeLogin) await auth.handleSendOtp(captchaToken!);
      else await auth.handlePasswordLogin(onReady, captchaToken!);
      setResendAt(Date.now() + 60_000); setNow(Date.now());
    } finally { resetCaptcha(); }
  };
  const resend = async () => {
    if (!captchaToken || resendWait || auth.isAuthLoading) return;
    try {
      await auth.handleSendOtp(captchaToken);
      setResendAt(Date.now() + 60_000); setNow(Date.now());
    } finally { resetCaptcha(); }
  };
  const describedBy = (field: string, help?: string) =>
    [help, auth.authErrorField === field ? 'auth-error' : null].filter(Boolean).join(' ') || undefined;

  if (view === 'pass') {
    return (
      <Panel as="section" className="entry-pass" data-view="pass" aria-labelledby="entry-pass-title">
        <div className="entry-pass__inner">
          <div key="pass" className="entry-pass__body">
            <h1 id="entry-pass-title" ref={titleRef} tabIndex={-1} className="entry-pass__mark">
              <Seal glyph="狼" tone="ink" size="sm" />
              <span className="entry-pass__brand">{PASS_COPY.brand}</span>
            </h1>
            <p className="entry-pass__motto">{PASS_COPY.motto}</p>
            <hr className="entry-pass__rule" />
            <GuestSeal
              stamped={stamped && !auth.authError}
              disabled={auth.isAuthLoading}
              onPress={() => pressGuest(onGuest, () => setStamped(true))}
            />
            {auth.authError && (
              <ErrorLine id="auth-error">{auth.authError}{stamped && ` ${PASS_COPY.guestRecovery}`}</ErrorLine>
            )}
            <div className="entry-pass__actions">
              <Button
                ref={signInTriggerRef}
                variant="ink"
                className="entry-pass__signin"
                disabled={auth.isAuthLoading}
                onClick={() => openAccount('LOGIN')}
              >
                {PASS_COPY.signIn}
              </Button>
              <span className="entry-pass__signup-prompt">
                <span className="t-ui">{PASS_COPY.noAccount}</span>
                <Button
                  ref={signUpTriggerRef}
                  variant="ink"
                  className="entry-pass__signup"
                  disabled={auth.isAuthLoading}
                  onClick={() => openAccount('SIGNUP')}
                >
                  {PASS_COPY.signUp}
                </Button>
              </span>
            </div>
          </div>
          <p className="entry-pass__foot t-meta">{PASS_COPY.footnote}</p>
        </div>
      </Panel>
    );
  }

  const form = (
    <>
      <h2 ref={accountHeadingRef} tabIndex={-1} className="entry-account__title t-h3">
        {signup ? 'Create your account' : 'Welcome back'}
      </h2>
      {!signup && !verifying && (
        <Segmented<'PASSWORD' | 'CODE'>
          label="Login method"
          className="entry-account__method"
          value={codeLogin ? 'CODE' : 'PASSWORD'}
          options={[{ value: 'PASSWORD', label: 'Password' }, { value: 'CODE', label: 'Verification code' }]}
          onChange={method => { if (!auth.isAuthLoading) auth.setLoginMethod(method); }}
        />
      )}
      <form ref={formRef} onSubmit={submit} aria-busy={auth.isAuthLoading} className="entry-account__form">
        <fieldset disabled={auth.isAuthLoading} className="entry-fields">
          <div className="entry-field"><label htmlFor="auth-email" className="t-ui">Email</label>
            <input className="entry-input" id="auth-email" type="email" autoComplete="email" required disabled={verifying} value={auth.authEmail} onChange={event => auth.setAuthEmail(event.target.value)} placeholder="you@example.com" aria-invalid={auth.authErrorField === 'email'} aria-describedby={describedBy('email')} /></div>
          {needsIdentity && <>
            <div className="entry-field"><label htmlFor="auth-username" className="t-ui">Username</label>
              <input className="entry-input" id="auth-username" autoComplete="username" required minLength={3} maxLength={40} pattern="[A-Za-z0-9_]+" value={auth.authUsername} onChange={event => auth.setAuthUsername(event.target.value)} placeholder="your_username" aria-invalid={auth.authErrorField === 'username'} aria-describedby={describedBy('username', 'auth-username-help')} />
              <p id="auth-username-help" className="entry-field__help t-meta">3–40 letters, numbers, or underscores. Stored in lowercase.</p></div>
            <div className="entry-field"><label htmlFor="auth-nickname" className="t-ui">Nickname <span className="entry-field__optional">(optional)</span></label>
              <input className="entry-input" id="auth-nickname" autoComplete="nickname" maxLength={80} value={auth.authNickname} onChange={event => auth.setAuthNickname(event.target.value)} placeholder="Defaults to Username" aria-invalid={auth.authErrorField === 'nickname'} aria-describedby={describedBy('nickname')} /></div>
          </>}
          {!verifying && (signup || !codeLogin) && <div className="entry-field">
            <label htmlFor="auth-password" className="t-ui">Password</label>
            <div className="entry-field__row">
              <input className="entry-input" id="auth-password" type={showPassword ? 'text' : 'password'} autoComplete={signup ? 'new-password' : 'current-password'} required minLength={signup ? 8 : undefined} value={auth.authPassword} onChange={event => auth.setAuthPassword(event.target.value)} placeholder={signup ? 'At least 8 characters' : 'Your password'} aria-invalid={auth.authErrorField === 'password'} aria-describedby={describedBy('password')} />
              <Button variant="text" className="entry-field__toggle" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(value => !value)}>{showPassword ? 'Hide' : 'Show'}</Button>
            </div>
          </div>}
          {verifying && <div className="entry-field">
            {auth.isIdentityCompletionPending ? <p className="entry-field__note t-ui">Email verified. Complete your account to enter; no new code is needed.</p> : <>
              <label htmlFor="auth-code" className="t-ui">Verification code</label>
              <input className="entry-input" id="auth-code" inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9]{6,10}" maxLength={10} value={auth.authCode} onChange={event => auth.setAuthCode(event.target.value)} placeholder="Code from your email" aria-invalid={auth.authErrorField === 'code'} aria-describedby={describedBy('code', 'auth-code-help')} />
              <p id="auth-code-help" className="entry-field__help t-meta">Check your inbox and spam folder. Enter the latest code.</p>
            </>}
          </div>}
        </fieldset>
        {auth.authError && <ErrorLine id="auth-error">{auth.authError}</ErrorLine>}
        <div className="entry-account__turnstile">
          <TurnstileWidget
            key={captchaRevision}
            siteKey={import.meta.env.VITE_TURNSTILE_SITE_KEY}
            onVerify={setCaptchaToken}
            onError={() => setCaptchaToken(null)}
            onExpired={() => setCaptchaToken(null)}
          />
        </div>
        {!signup
          ? <p className="entry-account__wait t-meta">New to the village? Create an account or try a game as a guest.</p>
          : !captchaToken && <p className="entry-account__wait t-meta" role="status">Account verification may take a few seconds. Please wait before submitting. Guest Trial does not require verification.</p>}
        <Button variant="seal" size="lg" type="submit" className="entry-account__submit" disabled={auth.isAuthLoading || (!verifying && !captchaToken)}>
          {verifying ? (auth.isIdentityCompletionPending ? 'Save and enter' : 'Verify and sign in') : signup ? 'Create account' : codeLogin ? 'Send verification code' : 'Sign in'}
        </Button>
      </form>
      {verifying ? <div className="entry-account__secondary">
        <Button variant="text" disabled={auth.isAuthLoading} onClick={auth.handleChangeEmail}>Back</Button>
        {!auth.isIdentityCompletionPending && <Button variant="text" disabled={auth.isAuthLoading || !captchaToken || resendWait > 0} onClick={resend}>{resendWait > 0 ? `Resend in ${resendWait}s` : 'Resend code'}</Button>}
      </div> : !signup && <Button variant="text" className="entry-account__code" disabled={auth.isAuthLoading} onClick={() => auth.setLoginMethod('CODE')}>No password or forgot it? Use an email code.</Button>}
      {signup && <p className="entry-account__footer t-meta">Verify your email, then return with your password or an email code.</p>}
    </>
  );

  return (
    <Panel as="section" className="entry-pass entry-pass--account" data-view="account" aria-labelledby="entry-pass-title">
      <div className="entry-pass__inner">
        <header className="entry-pass__head">
          <Button variant="text" className="entry-pass__back" disabled={auth.isAuthLoading} onClick={backToPass}>
            <span aria-hidden="true">←</span> {PASS_COPY.back}
          </Button>
          <p id="entry-pass-title" className="entry-pass__mark entry-pass__mark--small">
            <Seal glyph="狼" tone="ink" size="xs" />
            <span className="entry-pass__brand entry-pass__brand--small">{PASS_COPY.brand}</span>
          </p>
        </header>
        <div key="account" className="entry-pass__body entry-pass__body--account">
          <Tabs
            label="Account access"
            className="entry-account__tabs"
            value={signup ? 'SIGNUP' : 'LOGIN'}
            items={[{ id: 'LOGIN', label: 'Sign in' }, { id: 'SIGNUP', label: 'Sign up' }]}
            onChange={mode => { if (!auth.isAuthLoading) auth.setAuthMode(mode === 'SIGNUP' ? 'SIGNUP' : 'LOGIN'); }}
            renderPanel={() => form}
          />
        </div>
        <p className="entry-pass__foot t-meta">{PASS_COPY.footnote}</p>
      </div>
    </Panel>
  );
};

export default LoginView;
