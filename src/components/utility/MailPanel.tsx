import React from 'react';
import { Mail, MailOpen } from 'lucide-react';
import { formatMailDate, formatMailTime, WELCOME_MAIL_ID, type MailAction } from '../../mail/mailbox';
import type { Mailbox } from '../../mail/useMailbox';

interface Props {
  mailbox: Mailbox;
  isGuest: boolean;
  onSignIn: () => void;
  onAction: (action: MailAction) => void;
}

const MailPanel: React.FC<Props> = ({ mailbox, isGuest, onSignIn, onAction }) => {
  const [openId, setOpenId] = React.useState<string | null>(null);
  if (isGuest) return (
    <section className="utility-card">
      <h2>Mail needs an account</h2>
      <p>You are playing as a guest. After you register or sign in, your welcome mail and notices about the shared AI quotas appear here.</p>
      <button type="button" className="app-primary-button" onClick={onSignIn}>Sign in or register</button>
    </section>
  );
  if (mailbox.status === 'loading') return <p className="utility-lead" role="status">Loading mail…</p>;
  if (mailbox.items.length === 0) return (
    <section className="utility-card"><h2>No mail</h2><p>Your welcome mail could not be loaded. Sign out and sign in again to refresh your account.</p></section>
  );
  return (
    <>
      <p className="utility-lead" role="status">
        {mailbox.unreadCount === 0 ? 'All mail read.' : `${mailbox.unreadCount} unread`}
      </p>
      <ul className="mail-list">
        {mailbox.items.map(item => {
          const open = openId === item.id;
          const bodyId = `mail-body-${item.id.replace(/\W/g, '-')}`;
          return (
            <li key={item.id} className={`utility-card${item.read ? '' : ' is-unread'}`}>
              <button
                type="button"
                className="mail-heading"
                aria-expanded={open}
                aria-controls={bodyId}
                onClick={() => { setOpenId(open ? null : item.id); if (!open) mailbox.markRead(item.id); }}
              >
                {item.read ? <MailOpen aria-hidden="true" /> : <Mail aria-hidden="true" />}
                <span><strong>{item.subject}</strong>
                  <time dateTime={item.receivedAt}>
                    Received {item.id === WELCOME_MAIL_ID ? formatMailDate(item.receivedAt) : formatMailTime(item.receivedAt)}
                  </time>
                </span>
                <em>{item.read ? 'Read' : 'Unread'}</em>
              </button>
              <div id={bodyId} className="mail-body" hidden={!open}>
                {item.paragraphs.map(text => <p key={text}>{text}</p>)}
                {item.action && (
                  <button type="button" className="app-secondary-button" onClick={() => onAction(item.action!.id)}>{item.action.label}</button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="utility-note">
        {mailbox.status === 'synced'
          ? 'Your mail and read marks are the same on every device where you sign in.'
          : 'Your account mail could not be reached. This is the copy saved in this browser. It will catch up the next time the game connects.'}
      </p>
    </>
  );
};

export default MailPanel;
