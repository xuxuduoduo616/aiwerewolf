import React from 'react';
import { TICKET_CATEGORIES } from '../services/supportTicket';
import {
  TicketAdminError, deleteTicket, listTickets, readTicket, sendTestAlert, setTicketStatus, signIn, signOut,
  type TicketDetail, type TicketPage, type TicketStatus, type TicketSummary,
} from './ticketAdmin';
import '../styles/app-integration.css';
import '../styles/utility.css';
import './ticketInbox.css';

const STATUS_LABELS: Record<TicketStatus, string> = { received: 'New', read: 'Read', resolved: 'Resolved' };
const DETAILS = [
  ['description', 'Report'], ['steps', 'Steps'], ['expected', 'Expected'], ['actual', 'What happened'], ['when', 'Time or match'],
] as const;

const categoryLabel = (id: string) => TICKET_CATEGORIES.find(category => category.id === id)?.label ?? id;
const when = (iso: string) => new Date(iso).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' });
const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong. Try again.');
const referenceInHash = () => /^#\/tickets\/(AW-[\w-]+)$/.exec(window.location.hash)?.[1] ?? null;

/** Owner page at /#/tickets. Players reach it only by typing the address, and it shows nothing without the secret. */
const TicketInbox: React.FC = () => {
  const [page, setPage] = React.useState<TicketPage | null>(null);
  const [needsSignIn, setNeedsSignIn] = React.useState(false);
  const [openId, setOpenId] = React.useState(referenceInHash);
  const [ticket, setTicket] = React.useState<TicketDetail | null>(null);
  const [notice, setNotice] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);

  const run = React.useCallback(async (work: () => Promise<void>) => {
    setBusy(true);
    setNotice('');
    try { await work(); } catch (error) {
      if (error instanceof TicketAdminError && error.code === 'UNAUTHORIZED') { setNeedsSignIn(true); setPage(null); setTicket(null); }
      else setNotice(messageOf(error));
    } finally { setBusy(false); }
  }, []);
  const load = React.useCallback(() => run(async () => { setPage(await listTickets()); setNeedsSignIn(false); }), [run]);
  const patch = (reference: string, change: Partial<TicketSummary>) => {
    setPage(current => current && { ...current, tickets: current.tickets.map(item => (item.reference === reference ? { ...item, ...change } : item)) });
    setTicket(current => (current?.reference === reference ? { ...current, ...change } : current));
  };

  React.useEffect(() => { void load(); }, [load]);
  React.useEffect(() => {
    const onHash = () => setOpenId(referenceInHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const ready = page !== null;
  React.useEffect(() => {
    setTicket(null);
    setConfirmDelete(false);
    if (!openId || !ready) return undefined;
    let active = true;
    void run(async () => {
      const detail = await readTicket(openId);
      if (!active) return;
      setTicket(detail);
      if (detail.status === 'received') {
        await setTicketStatus(openId, 'read');
        if (active) patch(openId, { status: 'read' });
      }
    });
    return () => { active = false; };
  }, [openId, ready, run]);

  const submitSecret = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const secret = String(new FormData(event.currentTarget).get('secret') ?? '');
    void run(async () => { await signIn(secret); setPage(await listTickets()); setNeedsSignIn(false); });
  };

  const unread = page?.tickets.filter(item => item.status === 'received').length ?? 0;

  return (
    <main className="ticket-inbox utility-panel">
      <header className="ticket-inbox-header">
        <h1>Tickets</h1>
        {page && (
          <div className="utility-actions">
            <button type="button" className="app-secondary-button" disabled={busy} onClick={() => { void load(); }}>Refresh</button>
            <button type="button" className="app-secondary-button" disabled={busy} onClick={() => { void run(async () => {
              await signOut(); setPage(null); setTicket(null); setNeedsSignIn(true);
            }); }}>Sign out</button>
          </div>
        )}
      </header>
      {notice && <p className="utility-lead" role="alert">{notice}</p>}
      {!page && !needsSignIn && !notice && <p className="utility-lead" role="status">Loading…</p>}

      {needsSignIn && (
        <form className="utility-card ticket-form" onSubmit={submitSecret}>
          <h2>Owner sign-in</h2>
          <input type="text" name="username" autoComplete="username" defaultValue="ticket-inbox" hidden readOnly />
          <div className="ticket-field">
            <label htmlFor="ticket-secret">ADMIN_TELEMETRY_SECRET</label>
            <input id="ticket-secret" name="secret" type="password" autoComplete="current-password" required />
          </div>
          <p className="utility-note">This browser stays signed in for 30 days. The secret itself is not stored by the page.</p>
          <button type="submit" className="app-primary-button" disabled={busy}>Sign in</button>
        </form>
      )}

      {page && openId && (
        <article className="utility-card ticket-detail">
          <a className="utility-link" href="#/tickets">All tickets</a>
          {ticket ? (
            <>
              <h2>{ticket.title}</h2>
              <p className="utility-note">{ticket.reference} · {when(ticket.receivedAt)} · {STATUS_LABELS[ticket.status]} · {categoryLabel(ticket.category)}</p>
              <p>{ticket.email
                ? <>Reply to <a className="utility-link" href={`mailto:${encodeURIComponent(ticket.email)}?subject=${encodeURIComponent(`AI Werewolf ticket ${ticket.reference}`)}`}>{ticket.email}</a></>
                : 'No reply address.'}</p>
              {DETAILS.map(([field, label]) => ticket[field] && (
                <section key={field}><h3>{label}</h3><p className="ticket-text">{ticket[field]}</p></section>
              ))}
              {ticket.screenshot && (
                <section><h3>Screenshot</h3>
                  <img src={`data:${ticket.screenshot.type};base64,${ticket.screenshot.dataBase64}`} alt={`Screenshot sent with ${ticket.reference}`} />
                </section>
              )}
              {ticket.hasScreenshot && !ticket.screenshot && <p>The screenshot is missing from the store.</p>}
              <p className="utility-note">
                {ticket.context?.account === 'account' ? 'Signed in' : 'Guest'} · AI speech: {ticket.context?.language ?? 'unknown'} · {ticket.context?.userAgent ?? 'Unknown browser'}
              </p>
              <div className="utility-actions">
                <button type="button" className="app-secondary-button" disabled={busy} onClick={() => { void run(async () => {
                  const status = ticket.status === 'resolved' ? 'read' : 'resolved';
                  await setTicketStatus(ticket.reference, status);
                  patch(ticket.reference, { status });
                }); }}>{ticket.status === 'resolved' ? 'Reopen' : 'Mark resolved'}</button>
                <button type="button" className="app-secondary-button" disabled={busy} onClick={() => {
                  if (!confirmDelete) { setConfirmDelete(true); return; }
                  void run(async () => {
                    await deleteTicket(ticket.reference);
                    setPage(current => current && {
                      ...current, total: current.total - 1, tickets: current.tickets.filter(item => item.reference !== ticket.reference),
                    });
                    window.location.hash = '#/tickets';
                  });
                }}>{confirmDelete ? 'Delete permanently?' : 'Delete'}</button>
              </div>
            </>
          ) : !notice && <p role="status">Loading…</p>}
        </article>
      )}

      {page && !openId && (
        <>
          <p className="utility-lead" role="status">
            {page.total === 0 ? 'No tickets.' : `${page.total} ${page.total === 1 ? 'ticket' : 'tickets'}, ${unread} new${page.next ? ' in the part shown' : ''}.`}
          </p>
          <ul className="mail-list">
            {page.tickets.map(item => (
              <li key={item.reference} className={`utility-card${item.status === 'received' ? ' is-unread' : ''}`}>
                <a className="mail-heading" href={`#/tickets/${item.reference}`}>
                  <span><strong>{item.title}</strong>
                    <small>{categoryLabel(item.category)} · <time dateTime={item.receivedAt}>{when(item.receivedAt)}</time>
                      {item.wantsReply && ' · wants a reply'}{item.hasScreenshot && ' · screenshot'}</small>
                  </span>
                  <em>{STATUS_LABELS[item.status]}</em>
                </a>
              </li>
            ))}
          </ul>
          {page.next && <button type="button" className="app-secondary-button" disabled={busy} onClick={() => { void run(async () => {
            const more = await listTickets(page.next);
            setPage({ ...more, tickets: [...page.tickets, ...more.tickets] });
          }); }}>Show older tickets</button>}
          <section className="utility-card">
            <h2>Email alerts</h2>
            {page.emailAlerts ? (
              <>
                <p>On. Each new ticket sends an email with its category and a link, up to 30 a day. The player’s text stays here.</p>
                <button type="button" className="app-secondary-button" disabled={busy} onClick={() => { void run(async () => {
                  await sendTestAlert(); setNotice('Test email sent. Check your inbox.');
                }); }}>Send a test email</button>
              </>
            ) : <p>Off. Set RESEND_API_KEY, TICKET_ALERT_TO, and TICKET_ALERT_FROM in Netlify, then redeploy. Until then, check this page for new tickets.</p>}
          </section>
          <p className="utility-note">Tickets and screenshots are deleted after {page.retentionDays} days.</p>
        </>
      )}
    </main>
  );
};

export default TicketInbox;
