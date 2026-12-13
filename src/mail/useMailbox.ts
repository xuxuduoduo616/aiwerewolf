import { useCallback, useEffect, useRef, useState } from 'react';
import {
  EMPTY_MAILBOX, MAIL_STORAGE_PREFIX, addUsageNotice, buildInbox, loadMailbox, markMailRead, mergeMailboxes, saveMailbox,
  type MailItem, type MailboxState,
} from './mailbox';
import { syncMailbox } from './mailSync';
import { subscribeToUsageSignals } from './usageSignal';

/** `loading` lasts until the first answer, so mail read elsewhere never flashes as unread. */
export type MailSyncStatus = 'loading' | 'synced' | 'offline';

export interface Mailbox {
  items: MailItem[];
  unreadCount: number;
  status: MailSyncStatus;
  markRead: (id: string) => void;
}

const RECHECK_MS = 60_000;

const same = (a: MailboxState, b: MailboxState): boolean => {
  const key = (state: MailboxState) => JSON.stringify(mergeMailboxes(state, EMPTY_MAILBOX));
  return key(a) === key(b);
};

/** Pass null for guests: they have no inbox and receive no notices. */
export const useMailbox = (userId: string | null, joinedAt: string, accessToken: string | null): Mailbox => {
  const [state, setState] = useState<MailboxState>(EMPTY_MAILBOX);
  const [status, setStatus] = useState<MailSyncStatus>('loading');
  const tokenRef = useRef(accessToken);
  tokenRef.current = accessToken;
  const changeRef = useRef<(change: (current: MailboxState) => MailboxState) => void>(() => undefined);

  useEffect(() => {
    setState(EMPTY_MAILBOX);
    setStatus('loading');
    if (!userId) return undefined;

    let active = true;
    let current = EMPTY_MAILBOX;
    let running = false;
    let lastSync = 0;

    // Another tab may have changed the stored copy, so always merge with it.
    const readStored = () => {
      try { current = mergeMailboxes(current, loadMailbox(window.localStorage, userId)); } catch { /* Storage is blocked. */ }
    };
    const keep = (next: MailboxState) => {
      current = next;
      setState(next);
      try { saveMailbox(window.localStorage, userId, next); } catch { /* Kept in memory for this visit. */ }
    };
    const sync = async () => {
      if (running || !tokenRef.current) return;
      running = true;
      lastSync = Date.now();
      const sent = current;
      const merged = await syncMailbox(sent, tokenRef.current);
      running = false;
      if (!active) return;
      setStatus(merged ? 'synced' : 'offline');
      if (!merged) return;
      const changedMeanwhile = !same(current, sent);
      keep(mergeMailboxes(current, merged));
      if (changedMeanwhile) void sync();
    };

    changeRef.current = (change) => {
      readStored();
      const next = change(current);
      if (next === current) return;
      keep(next);
      void sync();
    };
    readStored();
    setState(current);
    void sync();

    const unsubscribe = subscribeToUsageSignals(signal => changeRef.current(stored => addUsageNotice(stored, signal)));
    const onStorage = (event: StorageEvent) => {
      if (event.key !== MAIL_STORAGE_PREFIX + userId) return;
      readStored();
      setState(current);
    };
    // Coming back to this device picks up mail read on another one.
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastSync > RECHECK_MS) void sync();
    };
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      changeRef.current = () => undefined;
      unsubscribe();
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [userId]);

  const items = userId ? buildInbox(state, joinedAt) : [];
  const markRead = useCallback((id: string) => changeRef.current(current => markMailRead(current, id)), []);
  return { items, unreadCount: status === 'loading' ? 0 : items.filter(item => !item.read).length, status, markRead };
};
