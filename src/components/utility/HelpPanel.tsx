import React from 'react';
import { ImagePlus, Send, X } from 'lucide-react';
import {
  SCREENSHOT_TYPES, TICKET_CATEGORIES, TICKET_EMAIL, TICKET_LIMITS, TICKET_RETENTION_DAYS, readScreenshot, submitTicket,
  type TicketCategory, type TicketInput, type TicketScreenshot,
} from '../../services/supportTicket';
import type { DisplayLanguage } from '../../i18n';

type DraftField = 'category' | 'title' | 'description' | 'steps' | 'expected' | 'actual' | 'when' | 'email';
export type TicketDraft = Record<DraftField, string>;

const DRAFT_KEY = 'aiwerewolf:help-draft:v1';
const FIELDS: readonly DraftField[] = ['category', 'title', 'description', 'steps', 'expected', 'actual', 'when', 'email'];

const loadDraft = (email: string, owner: string): TicketDraft => {
  let saved: { owner?: unknown; draft?: Partial<Record<DraftField, unknown>> } = {};
  try { saved = JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? '{}') ?? {}; } catch { /* Start with an empty form. */ }
  const stored = saved.owner === owner ? saved.draft : undefined;
  return Object.fromEntries(FIELDS.map(field => {
    const value = stored?.[field];
    return [field, typeof value === 'string' ? value : field === 'email' ? email : ''];
  })) as TicketDraft;
};

/** Problems the player can fix before anything is sent. */
export const validateDraft = (draft: TicketDraft): Partial<Record<DraftField, string>> => {
  const errors: Partial<Record<DraftField, string>> = {};
  if (!TICKET_CATEGORIES.some(category => category.id === draft.category)) errors.category = 'Choose a category.';
  if (draft.title.trim().length < TICKET_LIMITS.titleMin) errors.title = `Use at least ${TICKET_LIMITS.titleMin} characters.`;
  if (draft.description.trim().length < TICKET_LIMITS.descriptionMin) errors.description = `Use at least ${TICKET_LIMITS.descriptionMin} characters.`;
  if (draft.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim())) errors.email = 'Enter a valid email address, or leave this empty.';
  return errors;
};

interface Props {
  isGuest: boolean;
  email: string;
  /** Identifies whose draft this is, so accounts never see each other's text. */
  owner: string;
  lastMatch: string | null;
  language: DisplayLanguage;
  onOpenAbout: () => void;
}

const HelpPanel: React.FC<Props> = ({ isGuest, email, owner, lastMatch, language, onOpenAbout }) => {
  const [draft, setDraft] = React.useState(() => loadDraft(email, owner));
  const [errors, setErrors] = React.useState<Partial<Record<string, string>>>({});
  const [screenshot, setScreenshot] = React.useState<(TicketScreenshot & { name: string }) | null>(null);
  const [screenshotError, setScreenshotError] = React.useState('');
  const [sending, setSending] = React.useState(false);
  const [failure, setFailure] = React.useState('');
  const [receipt, setReceipt] = React.useState<{ reference: string; receivedAt: string } | null>(null);
  const formRef = React.useRef<HTMLFormElement>(null);
  const receiptRef = React.useRef<HTMLHeadingElement>(null);
  const screenshotRequest = React.useRef(0);

  React.useEffect(() => {
    if (receipt) return;
    try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ owner, draft })); } catch { /* The form still holds the text. */ }
  }, [draft, owner, receipt]);
  React.useEffect(() => { if (receipt) receiptRef.current?.focus(); }, [receipt]);

  const set = (field: DraftField) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { value } = event.target;
    setDraft(current => ({ ...current, [field]: value }));
    setErrors(current => ({ ...current, [field]: undefined }));
  };
  const focusField = (field: string) =>
    requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>(`#ticket-${field}`)?.focus());

  const chooseScreenshot = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const request = ++screenshotRequest.current;
    setScreenshotError('');
    try {
      const image = await readScreenshot(file);
      if (request === screenshotRequest.current) setScreenshot({ ...image, name: file.name });
    } catch (error) {
      if (request === screenshotRequest.current) setScreenshotError(error instanceof Error ? error.message : 'The image could not be read.');
    }
  };

  const isProblem = draft.category !== 'suggestion';

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    if (sending) return;
    const found = validateDraft(draft);
    setErrors(found);
    setFailure('');
    const first = FIELDS.find(field => found[field]);
    if (first) { focusField(first); return; }
    const optional = (value: string) => value.trim() || undefined;
    const ticket: TicketInput = {
      category: draft.category as TicketCategory,
      title: draft.title.trim(),
      description: draft.description.trim(),
      ...(isProblem ? {
        steps: optional(draft.steps), expected: optional(draft.expected),
        actual: optional(draft.actual), when: optional(draft.when),
      } : {}),
      email: optional(draft.email),
      ...(screenshot ? { screenshot: { type: screenshot.type, dataBase64: screenshot.dataBase64 } } : {}),
      context: {
        account: isGuest ? 'guest' : 'account', language, page: 'utility/help',
        userAgent: navigator.userAgent.slice(0, 300),
      },
    };
    setSending(true);
    const result = await submitTicket(ticket);
    setSending(false);
    if (result.ok) {
      try { sessionStorage.removeItem(DRAFT_KEY); } catch { /* Nothing to clear. */ }
      setReceipt(result);
      return;
    }
    setFailure(result.message);
    if (result.field) {
      setErrors({ [result.field]: 'This field was not accepted.' });
      focusField(result.field);
    }
  };

  if (receipt) return (
    <section className="utility-card" role="status">
      <h2 ref={receiptRef} tabIndex={-1}>Ticket received</h2>
      <p>Reference: <strong className="ticket-reference">{receipt.reference}</strong></p>
      <p>Received {new Date(receipt.receivedAt).toLocaleString('en')}. Keep the reference: you need it to ask about this ticket or have it deleted before its {TICKET_RETENTION_DAYS} days are up.</p>
      <p>{draft.email.trim()
        ? `If we need more details, we will write to ${draft.email.trim()}.`
        : 'You did not leave an email address, so we cannot reply. We will still read the report.'}</p>
      <button type="button" className="app-secondary-button" onClick={() => {
        try { sessionStorage.removeItem(DRAFT_KEY); } catch { /* Nothing to clear. */ }
        setDraft(loadDraft(email, owner)); setScreenshot(null); setErrors({}); setReceipt(null);
      }}>Send another ticket</button>
    </section>
  );

  const errorFor = (field: string) => errors[field] && <small id={`ticket-${field}-error`} className="ticket-error">{errors[field]}</small>;
  const described = (field: string) => ({
    id: `ticket-${field}`,
    'aria-invalid': Boolean(errors[field]),
    'aria-describedby': errors[field] ? `ticket-${field}-error` : undefined,
  });
  const area = (field: 'steps' | 'expected' | 'actual', label: string, placeholder: string) => (
    <div className="ticket-field">
      <label htmlFor={`ticket-${field}`}>{label} <span>Optional</span></label>
      <textarea {...described(field)} rows={field === 'steps' ? 3 : 2} value={draft[field]} onChange={set(field)} maxLength={TICKET_LIMITS.detail} placeholder={placeholder} />
      {errorFor(field)}
    </div>
  );

  return (
    <>
      <p className="utility-note">
        Wondering why an AI player did something? <button type="button" className="utility-link" onClick={onOpenAbout}>The About Q&amp;A</button> explains how they suspect, speak, and vote.
      </p>
      <form ref={formRef} className="ticket-form utility-card" onSubmit={send} noValidate aria-labelledby="ticket-title-heading">
        <h2 id="ticket-title-heading">Send a ticket</h2>
        <div className="ticket-field">
          <label htmlFor="ticket-category">Category</label>
          <select {...described('category')} value={draft.category} onChange={set('category')} required>
            <option value="">Choose a category</option>
            {TICKET_CATEGORIES.map(category => <option key={category.id} value={category.id}>{category.label}</option>)}
          </select>
          {errorFor('category')}
        </div>
        <div className="ticket-field">
          <label htmlFor="ticket-title">Title</label>
          <input {...described('title')} value={draft.title} onChange={set('title')} maxLength={TICKET_LIMITS.title} required placeholder={isProblem ? 'Vote screen stuck on day 2' : 'Show the vote history during speeches'} />
          {errorFor('title')}
        </div>
        <div className="ticket-field">
          <label htmlFor="ticket-description">{isProblem ? 'What is the problem?' : 'What would you like to see?'}</label>
          <textarea {...described('description')} rows={5} value={draft.description} onChange={set('description')} maxLength={TICKET_LIMITS.description} required />
          {errorFor('description')}
        </div>
        {isProblem && (
          <>
            {area('steps', 'Steps to reproduce', '1. Start a 9-player match  2. …')}
            <div className="ticket-pair">
              {area('expected', 'What you expected', '')}
              {area('actual', 'What happened instead', '')}
            </div>
            <div className="ticket-field">
              <label htmlFor="ticket-when">Time or match <span>Optional</span></label>
              <input {...described('when')} value={draft.when} onChange={set('when')} maxLength={TICKET_LIMITS.when} placeholder="Today around 21:30, 12-player, day 3" />
              {lastMatch && draft.when !== lastMatch && (
                <button type="button" className="utility-link" onClick={() => setDraft(current => ({ ...current, when: lastMatch }))}>Use my last match: {lastMatch}</button>
              )}
              {errorFor('when')}
            </div>
          </>
        )}
        <div className="ticket-field">
          <label htmlFor="ticket-screenshot">Screenshot <span>Optional, PNG, JPEG, or WebP</span></label>
          {screenshot ? (
            <p className="ticket-file"><span>{screenshot.name}</span>
              <button type="button" className="app-secondary-button" onClick={() => { screenshotRequest.current += 1; setScreenshot(null); }}><X aria-hidden="true" />Remove</button>
            </p>
          ) : (
            <span className="ticket-upload"><ImagePlus aria-hidden="true" />
              <input id="ticket-screenshot" type="file" accept={SCREENSHOT_TYPES.join(',')} onChange={event => { void chooseScreenshot(event); }} />
            </span>
          )}
          {screenshotError && <small className="ticket-error" role="alert">{screenshotError}</small>}
          {errorFor('screenshot')}
        </div>
        <div className="ticket-field">
          <label htmlFor="ticket-email">Contact email <span>Optional, needed for a reply</span></label>
          <input {...described('email')} type="email" autoComplete="email" value={draft.email} onChange={set('email')} maxLength={254} />
          {errorFor('email')}
        </div>
        <div className="ticket-privacy utility-note">
          <p>Only the author reads tickets, and only to fix problems and reply. With your text, a ticket sends your browser version, your AI speech language, and whether you are signed in. It does not send your account name.</p>
          <p>Tickets and screenshots are deleted after {TICKET_RETENTION_DAYS} days. To have yours deleted sooner, write to <a className="utility-link" href={`mailto:${TICKET_EMAIL}?subject=${encodeURIComponent('Delete my AI Werewolf ticket')}`}>{TICKET_EMAIL}</a> with its reference. Check that your screenshot shows nothing private.</p>
        </div>
        {failure && <p className="ticket-failure" role="alert">{failure}</p>}
        <button type="submit" className="app-primary-button" disabled={sending}><Send aria-hidden="true" />{sending ? 'Sending…' : 'Send ticket'}</button>
      </form>
    </>
  );
};

export default HelpPanel;
