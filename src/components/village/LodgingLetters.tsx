import React from 'react';
import type { MailAction } from '../../mail/mailbox';
import type { Mailbox } from '../../mail/useMailbox';
import { Button } from '../../ui';
import MailPanel from '../utility/MailPanel';

interface Props {
  mailbox: Mailbox;
  isGuest: boolean;
  onSignIn: () => void;
  onAction: (action: MailAction) => void;
}

/** The lodging's Letters section: the account mailbox, or a short note for guests. */
const LodgingLetters: React.FC<Props> = ({ mailbox, isGuest, onSignIn, onAction }) => {
  if (isGuest) {
    return (
      <div className="lodging-note">
        <h2 className="t-h3">Letters</h2>
        <p className="t-body">Letters arrive for signed-in travellers.</p>
        <Button variant="seal" onClick={onSignIn}>Sign in or create account</Button>
      </div>
    );
  }
  return (
    <div className="lodging-letters">
      <h2 className="t-h3">Letters</h2>
      <MailPanel mailbox={mailbox} isGuest={false} onSignIn={onSignIn} onAction={onAction} />
    </div>
  );
};

export default LodgingLetters;
