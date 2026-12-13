/** Merges this browser's mailbox with the copy kept for the account. */
import { normalizeMailbox, type MailboxState } from './mailbox';

const ENDPOINT = '/.netlify/functions/mailbox';
const TIMEOUT_MS = 10_000;

/** Returns the merged mailbox, or null when the server could not be used. */
export const syncMailbox = async (state: MailboxState, accessToken: string): Promise<MailboxState | null> => {
  try {
    const response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(state),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    const valid = body && typeof body === 'object' && 'notices' in body && 'readIds' in body;
    return valid ? normalizeMailbox(body) : null;
  } catch {
    return null;
  }
};
